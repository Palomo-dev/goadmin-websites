/**
 * Servidor: ¿esta organización cobra Mercado Pago DENTRO de la página? Interruptor del ERP prendido
 * (apagado por defecto, mercadoPagoEnTienda.ts) Y credenciales con la llave pública (para el Brick)
 * y el access token (para crear el pago). Si falta cualquiera: null y el checkout redirige a Mercado
 * Pago como hoy. La organización la pone quien llama (la del host o la del pedido ya validada).
 *
 * También el Efecty pendiente de un pedido, para /checkout/resultado (código, valor y vencimiento
 * reales que da Mercado Pago).
 */
import { MP_CONECTOR_ID, credenciales } from '@/lib/payments/consultaPasarelaTienda'
import { datosEfecty, pagoVivo, type DatosEfecty } from '@/lib/payments/mercadoPagoEnTienda'
import { buscarPagosMercadoPago, interruptorMercadoPagoEnTienda } from '@/lib/payments/mercadoPagoEnTiendaServidor'

export interface ConfigMercadoPagoEnTienda {
  publicKey: string
  accessToken: string
}

export async function configMercadoPagoEnTienda(supabase: any, organizationId: number): Promise<ConfigMercadoPagoEnTienda | null> {
  try {
    if (!(await interruptorMercadoPagoEnTienda(supabase, organizationId))) return null
    const creds = await credenciales(supabase, organizationId, MP_CONECTOR_ID)
    const publicKey = typeof creds?.public_key === 'string' ? creds.public_key.trim() : ''
    const accessToken = typeof creds?.access_token === 'string' ? creds.access_token.trim() : ''
    if (!publicKey || !accessToken) return null
    return { publicKey, accessToken }
  } catch {
    return null
  }
}

/** Lo que el checkout necesita para pintar el Brick: SOLO la llave pública (nunca el access token). */
export async function brickMercadoPagoDeOrg(supabase: any, organizationId: number): Promise<{ publicKey: string } | null> {
  const config = await configMercadoPagoEnTienda(supabase, organizationId)
  return config ? { publicKey: config.publicKey } : null
}

/** El Efecty sin pagar de un pedido (el más reciente vivo). null si no hay o no se pudo consultar. */
export async function efectyPendienteDelPedido(
  supabase: any,
  pedido: { organization_id: number; order_number: string },
  ahora: number = Date.now(),
): Promise<DatosEfecty | null> {
  try {
    const creds = await credenciales(supabase, pedido.organization_id, MP_CONECTOR_ID)
    const token = typeof creds?.access_token === 'string' ? creds.access_token : ''
    if (!token) return null
    const pagos = await buscarPagosMercadoPago(token, pedido.order_number)
    const efectys = (pagos ?? []).filter((p) => p.payment_method_id === 'efecty')
    return datosEfecty(pagoVivo(efectys, pedido.order_number, ahora))
  } catch {
    return null
  }
}
