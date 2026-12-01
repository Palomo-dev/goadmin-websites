/**
 * Servidor: ¿la pasarela cobra DENTRO de la tienda para esta organización? Lee el interruptor «Cobrar
 * dentro de la tienda» del ERP (Finanzas › Métodos de pago › «Tienda web»), guardado en
 * `organization_payment_methods.settings.cobrar_en_tienda` de la fila del método (sin migración).
 *
 * APAGADO por defecto (decisión del dueño, 2026-12-01): sin fila, sin la clave o si la lectura
 * falla, se cobra como antes, redirigiendo. Solo `true` en las filas del método abre la ventana. La organización la pone quien llama (`/api/checkout/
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
    // Sin fila o sin poder leer: como antes (redirige). La ventana solo con el interruptor prendido.
    if (error || !Array.isArray(data) || data.length === 0) return false
    return data.every((fila: { settings?: unknown }) => cobrarEnTiendaPrendido(fila?.settings))
  } catch {
    return false
  }
}
