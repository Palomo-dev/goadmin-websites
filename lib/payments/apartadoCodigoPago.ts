/**
 * Un pedido pagado con un CÓDIGO (Efecty de Mercado Pago) dura lo mismo que su código y mantiene los
 * productos apartados esos días (decisión del dueño 2026-11-30, opción B).
 *
 * Sin esto, el pedido vencía a los 30 minutos (`expire_pending_web_orders`) y liberaba el stock
 * aunque el código de Efecty siguiera vivo varios días; si el comprador pagaba después, el webhook
 * revivía el pedido como pagado con el stock ya liberado.
 *
 * La base guarda el apartado en `web_orders.payment_hold_until` con
 * `fn_web_order_apartar_por_codigo` (ERP, migración 20261201020000): la fecha del código + 1 h de
 * margen por si el aviso de Mercado Pago llega tarde. Con la fecha en null (el comprador eligió otro
 * medio y el Efecty se canceló) el pedido vuelve al plazo normal.
 *
 * PURO (sin imports): lo usan el servidor y scripts/verify-apartado-codigo-pago.mjs.
 */

/** Estados de Mercado Pago en que el código sigue esperando el pago. */
const ESTADOS_ESPERANDO = new Set(['pending', 'in_process'])

/** Lo que se lee de un pago de Mercado Pago (respuesta de `/v1/payments`). */
export interface PagoConCodigo {
  status?: string | null
  payment_method_id?: string | null
  date_of_expiration?: string | null
}

/**
 * Vencimiento REAL del código Efecty de un pago que sigue esperando (ISO de Mercado Pago), o null si
 * no es Efecty, ya no espera, no trae fecha o la fecha ya pasó.
 */
export function venceCodigoEfecty(pago: PagoConCodigo | null | undefined, ahora: number): string | null {
  if (!pago || pago.payment_method_id !== 'efecty' || !ESTADOS_ESPERANDO.has(String(pago.status ?? ''))) return null
  const crudo = typeof pago.date_of_expiration === 'string' ? pago.date_of_expiration.trim() : ''
  const t = Date.parse(crudo)
  if (!crudo || !Number.isFinite(t) || t <= ahora) return null
  return crudo
}

/** ¿La base dejó el pedido apartado por el código? (respuesta de `fn_web_order_apartar_por_codigo`). */
export function quedoApartado(respuesta: unknown): boolean {
  if (!respuesta || typeof respuesta !== 'object' || Array.isArray(respuesta)) return false
  const r = respuesta as Record<string, unknown>
  return r.ok === true && r.resultado === 'apartado'
}

/** «Te apartamos tus productos hasta 3 de diciembre de 2026, 9:30 p. m.» (fecha ya en la zona de la tienda). */
export function textoApartado(fechaFormateada: string | null | undefined): string | null {
  const f = typeof fechaFormateada === 'string' ? fechaFormateada.trim() : ''
  if (!f) return null
  // «9:30 p. m.» ya termina en punto: no se repite.
  return `Te apartamos tus productos hasta ${f}${f.endsWith('.') ? '' : '.'}`
}

/**
 * Margen que la base suma a la fecha del código (`fn_web_order_apartar_por_codigo`: + 1 h). Al
 * comprador se le muestra la fecha SIN el margen: el código de Efecty no sirve después de su fecha.
 */
export const MARGEN_APARTADO_MS = 60 * 60 * 1000

/**
 * Hasta cuándo se le dice al comprador que el pedido sigue apartado: el plazo de siempre o, si el
 * código lo aparta más tiempo, `payment_hold_until` menos el margen. El mayor de los dos; null si
 * ninguno sirve. Siempre del lado seguro: nunca promete más de lo que la base aparta.
 */
export function apartadoParaComprador(plazoNormal: string | null | undefined, retenidoHasta: string | null | undefined): string | null {
  const a = plazoNormal ? Date.parse(plazoNormal) : NaN
  const r = retenidoHasta ? Date.parse(retenidoHasta) : NaN
  const b = Number.isFinite(r) ? r - MARGEN_APARTADO_MS : NaN
  if (!Number.isFinite(a) && !Number.isFinite(b)) return null
  if (!Number.isFinite(b)) return new Date(a).toISOString()
  if (!Number.isFinite(a)) return new Date(b).toISOString()
  return new Date(Math.max(a, b)).toISOString()
}
