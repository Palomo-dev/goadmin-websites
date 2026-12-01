/**
 * Servidor: ¿la pasarela cobra DENTRO de la tienda para esta organización? Lee el interruptor «Cobrar
 * dentro de la tienda» del ERP (Finanzas › Métodos de pago › «Tienda web»), guardado en
 * `organization_payment_methods.settings.cobrar_en_tienda` de la fila del método (sin migración).
 *
 * Prendido por defecto: sin fila, sin la clave o si la lectura falla, dentro de la tienda (si la
 * ventana no abre, el navegador redirige igual). Solo `false` en alguna de las filas del método lo
 * apaga (se cobra como antes, redirigiendo). La organización la pone quien llama (`/api/checkout/
 * init`: la del pedido, ya validada contra el host); nunca el cuerpo de la petición. Nunca lanza.
 */
import { cobrarEnTiendaPrendido } from './boldVentana'

/** Códigos de cada pasarela en `organization_payment_methods` (los que enlaza el ERP). */
export const CODIGOS_METODO_BOLD = ['bold_link'] as const
export const CODIGOS_METODO_WOMPI = ['wompi', 'wompi_co'] as const
export const CODIGOS_METODO_MERCADOPAGO = ['mp', 'mercadopago', 'mp_checkout'] as const

interface ClienteLectura {
  from: (tabla: string) => any
}

export async function cobrarEnTiendaPasarela(supabase: ClienteLectura, organizationId: number, codigos: readonly string[]): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('organization_payment_methods')
      .select('settings')
      .eq('organization_id', organizationId)
      .in('payment_method_code', [...codigos])
    if (error || !Array.isArray(data) || data.length === 0) return true
    return data.every((fila: { settings?: unknown }) => cobrarEnTiendaPrendido(fila?.settings))
  } catch {
    return true
  }
}
