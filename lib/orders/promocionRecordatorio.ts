/**
 * ¿Algún producto del recordatorio tiene una promoción o un precio con fecha de fin REAL y futura?
 * (Figma 3336:98648, «Cuenta regresiva SOLO si es real»). Solo servidor, service role, con la
 * organización del pedido o del carrito.
 *
 * - Promociones: las mismas que la tienda pinta con etiqueta (`prepararEtiquetasPromo`: web,
 *   activas, empezadas, vigentes ahora en la sede, sin las de un grupo de clientes ni las de compra
 *   mínima) y con `end_date`. Las que tienen franja horaria (`start_time`, `end_time` o
 *   `schedule_windows`) no cuentan: su fin real depende de la franja y no se promete.
 * - Precios: la fila vigente de `product_prices` con `effective_to` futura y `compare_price` mayor
 *   que el precio (un precio rebajado con fecha de fin).
 *
 * Sin nada de eso → lista vacía y el correo sale en su versión neutra (C2). Si una lectura falla,
 * también: nunca se inventa una fecha.
 */

import { formatoPesos } from '@/lib/email/plantillaComprador'
import { TIPOS_PROMO_ETIQUETA, prepararEtiquetasPromo, promoParaProducto, separarPublicas, textoEtiquetaPromo } from '@/lib/promociones/etiquetasPromocion'
import { SELECT_PROMOS_ETIQUETA } from '@/lib/promociones/etiquetasPromocion.server'
import type { PromotionRow } from '@/lib/promotions'

export interface CandidataPromocion {
  productId: number
  etiqueta: string
  producto: string
  fin: string
}

function conFranja(p: PromotionRow): boolean {
  const ventanas = (p as { schedule_windows?: unknown }).schedule_windows
  return !!(p.start_time || p.end_time || (Array.isArray(ventanas) && ventanas.length > 0))
}

function pct(v: number): string {
  const r = Math.round(v)
  return `−${r} %`
}

export async function promocionesConFin(
  sb: any,
  organizationId: number,
  productos: readonly { productId: number; nombre: string }[],
  sede: number | null,
  zona: string,
  ahora: Date = new Date(),
): Promise<CandidataPromocion[]> {
  const ids = Array.from(new Set(productos.map((p) => p.productId).filter((id) => Number.isInteger(id) && id > 0)))
  if (ids.length === 0) return []
  const nombre = new Map(productos.map((p) => [p.productId, p.nombre]))
  const salida: CandidataPromocion[] = []
  const ahoraIso = ahora.toISOString()

  const [promos, fichas, precios] = await Promise.all([
    sb
      .from('promotions')
      .select(SELECT_PROMOS_ETIQUETA)
      .eq('organization_id', organizationId)
      .in('promotion_type', TIPOS_PROMO_ETIQUETA as unknown as string[])
      .eq('is_active', true)
      .eq('applies_to_web', true)
      .lte('start_date', ahoraIso)
      .gt('end_date', ahoraIso),
    sb.from('products').select('id, parent_product_id, category_id, brand').eq('organization_id', organizationId).in('id', ids),
    sb
      .from('product_prices')
      .select('product_id, price, compare_price, effective_from, effective_to')
      .in('product_id', ids)
      .lte('effective_from', ahoraIso)
      .gt('effective_to', ahoraIso),
  ])

  if (promos.error || fichas.error) {
    if (promos.error) console.error('[recordatorio] No se pudieron leer las promociones', { organizationId, error: promos.error.message })
  } else {
    const filas = ((promos.data ?? []) as PromotionRow[]).filter((p) => p.end_date && !conFranja(p))
    const { publicas } = separarPublicas(prepararEtiquetasPromo(filas, { branchId: sede, date: ahora, timeZone: zona }))
    for (const f of (fichas.data ?? []) as any[]) {
      const id = Number(f.id)
      const p = promoParaProducto(publicas, { id, parent_product_id: f.parent_product_id ?? null, category_id: f.category_id ?? null, brand: f.brand ?? null })
      if (!p?.fin) continue
      salida.push({ productId: id, etiqueta: textoEtiquetaPromo(p, formatoPesos), producto: nombre.get(id) ?? '', fin: p.fin })
    }
  }

  if (precios.error) {
    console.error('[recordatorio] No se pudieron leer los precios con fin', { organizationId, error: precios.error.message })
  } else {
    for (const r of (precios.data ?? []) as any[]) {
      const id = Number(r.product_id)
      const precio = Number(r.price)
      const antes = Number(r.compare_price)
      if (!Number.isFinite(precio) || !Number.isFinite(antes) || !(antes > precio) || precio <= 0) continue
      if (salida.some((c) => c.productId === id)) continue
      salida.push({ productId: id, etiqueta: pct(((antes - precio) / antes) * 100), producto: nombre.get(id) ?? '', fin: String(r.effective_to) })
    }
  }
  return salida
}
