/**
 * Paso visible del checkout → página que se registra en `website_visits` (analítica del ERP,
 * Figma «16 Sitio web» › 3336:98648, aprobado 2026-11-30).
 *
 * El checkout no cambia de ruta entre pasos (el paso va en `?paso=`), así que sin esto la analítica
 * no sabía quién estaba llenando datos o pagando. Se registran como páginas, por la MISMA vía que
 * las demás (VisitTracker → /api/track-visit), sin tabla ni columna nuevas:
 *
 *   - /checkout/datos   «Datos y entrega» (paso 1). En el de 1 paso, mientras faltan datos.
 *   - /checkout/pago    «Pago» y «Revisar y confirmar» (pasos 2 y 3). En el de 1 paso, con los
 *                       datos completos (lo que queda es elegir cómo pagar y pagar).
 *   - /checkout/entrega queda reservada para cuando la entrega sea un paso aparte; el ERP ya la
 *                       cuenta como «llenando datos».
 *
 * Solo registra la vista: no toca el pago, las pasarelas ni la creación del pedido. Puro (sin
 * imports) para probarlo con node en scripts/verify-visita-checkout.mjs.
 */

export type PasoVisitaCheckout = 'datos' | 'entrega' | 'pago'

export function pasoVisitaCheckout(opciones: { unaPagina: boolean; pasoVisible: 1 | 2 | 3; datosCompletos: boolean }): PasoVisitaCheckout {
  if (opciones.unaPagina) return opciones.datosCompletos ? 'pago' : 'datos'
  return opciones.pasoVisible === 1 ? 'datos' : 'pago'
}

/** Ruta que se registra (sin prefijo de sede; el checkout le pone el suyo con `conPrefijo`). */
export function rutaVisitaCheckout(paso: PasoVisitaCheckout): string {
  return `/checkout/${paso}`
}

/** Espera antes de registrar un paso: lo que dura en pantalla un paso «de paso» al cargar. */
export const ESPERA_VISITA_PASO_MS = 1200
