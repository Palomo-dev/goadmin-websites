/**
 * Servidor: ¿Bold se abre en la ventana encima de la tienda para esta organización? Lee el
 * interruptor «Cobrar dentro de la tienda» del ERP (cobroEnTiendaServidor.ts, fila `bold_link`) y
 * arma la URL de `/checkout/bold` con o sin `renderMode=embedded` (boldVentana.ts).
 *
 * Prendido por defecto: sin fila, sin la clave o si la lectura falla, ventana. Solo `false` la apaga
 * (redirección a Bold, como antes). La organización la pone quien llama (`/api/checkout/init`, la
 * del pedido ya validada contra el host); nunca el cuerpo de la petición. Nunca lanza.
 */
import { conVentanaBold } from './boldVentana'
import { CODIGOS_METODO_BOLD, cobrarEnTiendaPasarela } from './cobroEnTiendaServidor'

/** Código del método de Bold en `organization_payment_methods` (el que enlaza el ERP). */
export const CODIGO_METODO_BOLD = CODIGOS_METODO_BOLD[0]

interface ClienteLectura {
  from: (tabla: string) => any
}

export function cobrarBoldEnTienda(supabase: ClienteLectura, organizationId: number): Promise<boolean> {
  return cobrarEnTiendaPasarela(supabase, organizationId, CODIGOS_METODO_BOLD)
}

/** La URL de `/checkout/bold` según el interruptor de la organización. */
export async function urlBoldSegunTienda(supabase: ClienteLectura, organizationId: number, url: string): Promise<string> {
  return conVentanaBold(url, await cobrarBoldEnTienda(supabase, organizationId))
}
