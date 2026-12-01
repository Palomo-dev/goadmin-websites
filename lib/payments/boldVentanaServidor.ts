/**
 * Servidor: ¿Bold se abre en la ventana encima de la tienda para esta organización? Lee el
 * interruptor «Cobrar dentro de la tienda» del ERP (`organization_payment_methods.settings
 * .cobrar_en_tienda`, fila `bold_link`) y arma la URL de `/checkout/bold` con o sin
 * `renderMode=embedded` (boldVentana.ts).
 *
 * Prendido por defecto: sin fila, sin la clave o si la lectura falla, ventana. Solo `false` la apaga
 * (redirección a Bold, como antes). La organización la pone quien llama (`/api/checkout/init`, la
 * del pedido ya validada contra el host); nunca el cuerpo de la petición. Nunca lanza.
 */
import { cobrarEnTiendaPrendido, conVentanaBold } from './boldVentana'

/** Código del método de Bold en `organization_payment_methods` (el que enlaza el ERP). */
export const CODIGO_METODO_BOLD = 'bold_link'

interface ClienteLectura {
  from: (tabla: string) => any
}

export async function cobrarBoldEnTienda(supabase: ClienteLectura, organizationId: number): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('organization_payment_methods')
      .select('settings')
      .eq('organization_id', organizationId)
      .eq('payment_method_code', CODIGO_METODO_BOLD)
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return true
    return cobrarEnTiendaPrendido(data[0]?.settings)
  } catch {
    return true
  }
}

/** La URL de `/checkout/bold` según el interruptor de la organización. */
export async function urlBoldSegunTienda(supabase: ClienteLectura, organizationId: number, url: string): Promise<string> {
  return conVentanaBold(url, await cobrarBoldEnTienda(supabase, organizationId))
}
