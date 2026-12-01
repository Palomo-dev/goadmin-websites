/**
 * ¿La respuesta de /api/checkout/init abre la pasarela en una ventana encima de la tienda? Bold
 * (`renderMode=embedded` en la URL de /checkout/bold, boldVentana.ts) o Wompi (`ventanaWompi: true`
 * y una URL de Web Checkout válida, wompiVentana.ts). Devuelve la referencia que cobra la pasarela
 * (para reabrir la MISMA ventana) o null si redirige, como antes. Puro.
 */
import { abreEnVentana, referenciaBold } from './boldVentana'
import { configWompiDesdeUrl } from './wompiVentana'

const CODIGOS_BOLD = new Set(['bold', 'bold_link'])

export function ventanaDeRespuesta(gateway: string, datos: { checkoutUrl?: unknown; ventanaWompi?: unknown } | null | undefined): { referencia: string | null } | null {
  if (!datos) return null
  if (CODIGOS_BOLD.has(gateway)) {
    return abreEnVentana(datos.checkoutUrl) ? { referencia: referenciaBold(datos.checkoutUrl) } : null
  } else if (datos.ventanaWompi === true) {
    const config = configWompiDesdeUrl(datos.checkoutUrl)
    return config ? { referencia: config.reference } : null
  } else {
    return null
  }
}
