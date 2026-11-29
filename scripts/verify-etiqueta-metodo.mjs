/**
 * verify-etiqueta-metodo.mjs — etiqueta «−30%» del método de pago en el checkout.
 *
 *   npm run verify:etiqueta-metodo
 *
 * Sin base de datos. Importa el motor REAL de la tienda (lib/promotions.ts) y el texto de la
 * tarjeta (components/site/checkout/etiquetaMetodoPago.ts). La pista sale del mismo
 * `calculatePromotions` que cobra: solo aparece cuando el carrito ya cumple la promoción con ese
 * método, y cambia o desaparece sola si la promoción se edita, se apaga, se vence o se borra.
 */
import {
  calculatePromotions,
  evaluateCartPromotions,
  etiquetaPromoMetodo,
  pistasMetodoPago,
  PREFIJO_ETIQUETA,
} from '../lib/promotions.ts'
import { readFileSync } from 'node:fs'
import { CLASES_COLOR_ETIQUETA, textoDeEtiqueta } from '../components/site/checkout/etiquetaMetodoPago.ts'

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

// Lunes 30-nov-2026 15:00 en Bogotá (20:00 UTC): fecha fija para que el horario no dependa del reloj.
const AHORA = new Date('2026-11-30T20:00:00Z')
const OPTS = { date: AHORA, timeZone: 'America/Bogota', branchId: 1 }

function promo(extra) {
  return {
    id: 'p30',
    name: '30%',
    description: null,
    promotion_type: 'percentage',
    discount_value: 30,
    buy_quantity: null,
    get_quantity: null,
    min_purchase_amount: 100000,
    min_purchase_scope: null,
    min_quantity: null,
    max_discount_amount: null,
    applies_to: 'all',
    start_date: '2026-01-01T00:00:00Z',
    end_date: null,
    is_active: true,
    usage_limit: null,
    usage_count: 0,
    is_combinable: true,
    priority: 0,
    branches: null,
    applies_to_web: true,
    payment_method_codes: ['mp'],
    applicable_days: null,
    promotion_rules: [],
    ...extra,
  }
}

function item(price, quantity = 1, extra = {}) {
  return { id: String(extra.id ?? '1'), product_id: Number(extra.product_id ?? 1), parent_product_id: null, category_id: null, name: 'producto', price, quantity, ...extra }
}

const pistas = (promos, items, opts = OPTS) => pistasMetodoPago(promos, items, opts)
const labelMp = (promos, items, opts) => pistas(promos, items, opts).mp?.map((p) => p.label) ?? []

// 1. La «30%» de 358: mínimo 100.000, todo el carrito, solo con `mp`.
const p30 = promo()
check(!pistas([p30], [item(99999)]).mp, '1a: $99.999 no tiene pista para mp')
check(labelMp([p30], [item(100000)]).join() === '−30%', '1b: $100.000 da «−30%» en mp')
check(pistas([p30], [item(100000)]).mp?.[0]?.discount === 30000, '1b: la pista trae el descuento real (30.000)')
check(
  !pistas([p30], [item(60000, 1, { id: 'a' }), item(50000, 1, { id: 'b', product_id: 2, promo_excluded: true })]).mp,
  '1c: líneas promo_excluded que bajan el subtotal de 100.000 → sin pista',
)

// 2. Métodos sin promoción.
for (const monto of [1000, 100000, 5000000]) {
  const r = pistas([p30], [item(monto)])
  check(!r.cash && !r.bold_link, `2: cash y bold_link sin pista con $${monto}`)
}

// 3. Promoción sin condición de método: nunca en paymentMethodHints, pero sigue en promotions.
for (const codes of [null, [], undefined]) {
  const sin = promo({ id: 'p10', name: '10%', discount_value: 10, min_purchase_amount: 0, payment_method_codes: codes })
  if (codes === undefined) delete sin.payment_method_codes
  const r = pistas([sin], [item(100000)])
  check(Object.keys(r).length === 0, `3: promo con payment_method_codes=${JSON.stringify(codes)} no genera pistas`)
  const cobro = calculatePromotions([sin], [item(100000)], { ...OPTS, paymentMethod: 'cash' })
  check(cobro.promotions.some((p) => p.id === 'p10'), `3: promo con payment_method_codes=${JSON.stringify(codes)} sigue en promotions`)
}
// Con las dos (la de 358 y una sin método), solo la de método cuelga de mp.
{
  const sin = promo({ id: 'p10', name: '10%', discount_value: 10, min_purchase_amount: 0, payment_method_codes: null })
  const r = pistas([p30, sin], [item(100000)])
  check(r.mp?.length === 1 && r.mp[0].promotionId === 'p30', '3: la promo sin método no se cuelga de mp')
}

// 4. Apagada, vencida, fuera de horario, no web, otra sede, segmento sin sesión → sin pista.
const noAplican = {
  apagada: promo({ is_active: false }),
  vencida: promo({ end_date: '2026-11-01T00:00:00Z' }),
  'fuera de horario': promo({ start_time: '08:00', end_time: '10:00' }),
  'otro día': promo({ applicable_days: ['sunday'] }),
  'no web': promo({ applies_to_web: false }),
  'otra sede': promo({ branches: [99] }),
  'segmento sin sesión': promo({ customer_segment_id: 'seg-vip' }),
}
for (const [caso, p] of Object.entries(noAplican)) {
  check(!pistas([p], [item(150000)]).mp, `4: ${caso} → sin pista`)
}
check(labelMp([promo({ start_time: '14:00', end_time: '16:00' })], [item(150000)]).join() === '−30%', '4: dentro de horario sí hay pista')
check(labelMp([promo({ branches: [1] })], [item(150000)]).join() === '−30%', '4: en su sede sí hay pista')
check(
  labelMp([promo({ customer_segment_id: 'seg-vip' })], [item(150000)], { ...OPTS, cliente: { id: 'c1', segmentos: ['seg-vip'], usos: {} } }).join() === '−30%',
  '4: con sesión del segmento sí hay pista',
)

// 5. Promo editada en el ERP: la etiqueta cambia sola.
check(labelMp([promo({ discount_value: 25 })], [item(150000)]).join() === '−25%', '5: 30→25 da «−25%»')
check(labelMp([promo({ discount_value: '12.50' })], [item(150000)]).join() === '−12,5%', '5: decimales con coma («−12,5%»)')
check(!pistas([promo({ min_purchase_amount: 200000 })], [item(150000)]).mp, '5: mínimo 200.000 con carrito de 150.000 → sin pista')
check(Object.keys(pistas([], [item(150000)])).length === 0, '5: promo borrada → sin pistas')

// 6. Dos promociones del mismo método; exclusividad igual que el cobro.
{
  const fija = promo({ id: 'p5k', name: 'Cinco mil', promotion_type: 'fixed_amount', discount_value: 5000, min_purchase_amount: 0 })
  const r = pistas([p30, fija], [item(100000)])
  check(r.mp?.length === 2, '6: porcentaje + monto fijo combinables → dos pistas')
  check(textoDeEtiqueta(r.mp) === '−30% · −$ 5.000', `6: dos pistas «−30% · −$ 5.000» (salió ${textoDeEtiqueta(r.mp)})`)

  const exclusivaMejor = promo({ id: 'p40', name: '40% todo', discount_value: 40, min_purchase_amount: 0, payment_method_codes: null, is_combinable: false })
  const r2 = pistas([p30, exclusivaMejor], [item(100000)])
  check(!r2.mp, '6: la promo de mp pierde frente a una exclusiva mejor → sin pista (igual que el cobro)')
  const cobro2 = calculatePromotions([p30, exclusivaMejor], [item(100000)], { ...OPTS, paymentMethod: 'mp' })
  check(cobro2.promotions.length === 1 && cobro2.promotions[0].id === 'p40', '6: el cobro con mp también aplica solo la exclusiva')

  const noCombinable = promo({ id: 'p30x', is_combinable: false })
  const exclusivaPeor = promo({ id: 'p5', name: '5%', discount_value: 5, min_purchase_amount: 0, payment_method_codes: null, is_combinable: false })
  const r3 = pistas([noCombinable, exclusivaPeor], [item(100000)])
  check(r3.mp?.length === 1 && r3.mp[0].promotionId === 'p30x', '6: la de mp exclusiva que gana sí sale')

  // Envío gratis por método: el motor web no lo descuenta (ni el cobro), así que no se promete en la tarjeta.
  const envio = promo({ id: 'pEnv', name: 'Envío', promotion_type: 'free_shipping', discount_value: 0, min_purchase_amount: 0 })
  const r4 = pistas([p30, envio], [item(100000)])
  check(r4.mp?.length === 1 && r4.mp[0].promotionId === 'p30', '6: envío gratis por método no genera pista (el cobro web no lo aplica)')
}

// 7. Textos por tipo (etiquetaPromoMetodo, desde la config).
check(etiquetaPromoMetodo(promo({ promotion_type: 'fixed_amount', discount_value: 5000 })) === '−$ 5.000', '7: monto fijo «−$ 5.000»')
check(etiquetaPromoMetodo(promo({ promotion_type: 'free_shipping', discount_value: 0 })) === 'Envío gratis', '7: «Envío gratis»')
check(etiquetaPromoMetodo(promo({ promotion_type: 'buy_x_get_y', buy_quantity: 3, get_quantity: 2 })) === '3×2', '7: compra 3 lleva 2 «3×2»')
check(etiquetaPromoMetodo(promo({ promotion_type: 'buy_x_get_y', buy_quantity: 1, get_quantity: 1 })) === '2×1', '7: compra 1 lleva 1 «2×1»')
check(etiquetaPromoMetodo(promo({ promotion_type: 'bundle', discount_value: 15, bundle_price: null })) === '−15%', '7: paquete con porcentaje «−15%»')
check(etiquetaPromoMetodo(promo({ promotion_type: 'volume_tiers', name: 'Precio por mayor de temporada' })).length <= 14, '7: otro tipo → nombre recortado a ~14')
check(PREFIJO_ETIQUETA === '−', '7: el prefijo es «−» (no «+», que se lee como recargo)')
{
  const fija = promo({ id: 'pf', promotion_type: 'fixed_amount', discount_value: 5000, min_purchase_amount: 0 })
  check(labelMp([fija], [item(20000)]).join() === '−$ 5.000', '7: pista de monto fijo «−$ 5.000»')
  const lleva = promo({ id: 'pl', promotion_type: 'buy_x_get_y', buy_quantity: 3, get_quantity: 2, discount_value: 0, min_purchase_amount: 0 })
  check(labelMp([lleva], [item(10000, 3)]).join() === '3×2', '7: pista de compra X lleva Y «3×2»')
}

// 8. Igualdad con el cobro.
{
  const promos = [
    p30,
    promo({ id: 'pb', name: 'Bold 10', discount_value: 10, min_purchase_amount: 0, payment_method_codes: ['bold_link', 'mp'] }),
    promo({ id: 'pw', name: 'Wompi 5k', promotion_type: 'fixed_amount', discount_value: 5000, min_purchase_amount: 50000, payment_method_codes: ['wompi'] }),
  ]
  const items = [item(80000, 1, { id: 'a' }), item(40000, 1, { id: 'b', product_id: 2 })]
  const r = pistas(promos, items)
  check(Object.keys(r).sort().join() === 'bold_link,mp,wompi', `8: pistas para bold_link, mp y wompi (salió ${Object.keys(r)})`)
  for (const [codigo, lista] of Object.entries(r)) {
    const cobro = calculatePromotions(promos, items, { ...OPTS, paymentMethod: codigo }).promotions
    for (const h of lista) {
      const igual = cobro.find((p) => p.id === h.promotionId)
      check(!!igual && igual.discount === h.discount, `8: ${codigo}/${h.promotionId} coincide con el cobro (${igual?.discount} vs ${h.discount})`)
    }
  }
}

// Texto de la tarjeta: 1, 2 y 3+ pistas; sin pistas → null.
{
  const h = (label, discount, promotion_type = 'percentage') => ({ promotionId: label, promotionName: label, promotion_type, label, discount })
  check(textoDeEtiqueta(undefined) === null && textoDeEtiqueta([]) === null, 'tarjeta: sin pistas no hay etiqueta')
  check(textoDeEtiqueta([h('−30%', 30000)]) === '−30%', 'tarjeta: una pista')
  check(textoDeEtiqueta([h('−10%', 1000), h('−30%', 30000), h('3×2', 5000)]) === '−30% +2', 'tarjeta: tres → la mayor + « +2»')
  check(textoDeEtiqueta([h('−$ 5.000', 5000, 'fixed_amount')], (n) => `US$ ${n / 4000}`) === '−US$ 1.25', 'tarjeta: monto fijo con la moneda del cliente')
  check(CLASES_COLOR_ETIQUETA === 'bg-green-50 text-green-800', 'tarjeta: la pastilla usa el verde del aviso de envío listo (bg-green-50 text-green-800)')
  const tarjeta = readFileSync(new URL('../components/site/checkout/TarjetaMetodoPago.tsx', import.meta.url), 'utf8')
  const pastilla = tarjeta.slice(tarjeta.indexOf('data-etiqueta-promo-metodo'), tarjeta.indexOf('</span>', tarjeta.indexOf('data-etiqueta-promo-metodo')))
  check(pastilla.includes('CLASES_COLOR_ETIQUETA') && !pastilla.includes('style='), 'tarjeta: la pastilla no usa el color de acento (ni elegida ni sin elegir)')
  check(/rounded-full px-1\.5 py-0\.5 text-\[11px\] font-semibold leading-none/.test(pastilla), 'tarjeta: misma forma de pastilla')
  const entrega = readFileSync(new URL('../components/site/checkout/OpcionesEntrega.tsx', import.meta.url), 'utf8')
  check(entrega.includes('bg-green-50') && entrega.includes('text-green-800'), 'tarjeta: el aviso de envío listo sigue en bg-green-50 text-green-800')
}

// evaluateCartPromotions: solo con incluirPistasMetodo, y sin consultas extra.
{
  let consultas = 0
  const tabla = (filas) => {
    const q = { select: () => q, eq: () => q, lte: () => q, in: () => q, then: (ok) => ok({ data: filas, error: null }) }
    return q
  }
  const supabase = {
    from(t) {
      consultas++
      if (t === 'promotions') return tabla([p30])
      if (t === 'products') return tabla([{ id: 1, category_id: null, parent_product_id: null, brand: null }])
      return tabla([])
    },
  }
  const input = { organizationId: 358, branchId: 1, items: [{ id: 1, name: 'x', price: 100000, quantity: 1 }], date: AHORA, timeZone: 'America/Bogota' }
  const sinPistas = await evaluateCartPromotions(supabase, input)
  const c1 = consultas
  consultas = 0
  const conPistas = await evaluateCartPromotions(supabase, { ...input, incluirPistasMetodo: true })
  check(!('paymentMethodHints' in sinPistas), 'evaluate: por defecto (como /api/orders) no trae paymentMethodHints')
  check(conPistas.paymentMethodHints?.mp?.[0]?.label === '−30%', 'evaluate: con incluirPistasMetodo trae «−30%» en mp')
  check(consultas === c1, `evaluate: las pistas no hacen consultas extra (${c1} vs ${consultas})`)
  check(conPistas.totalDiscount === sinPistas.totalDiscount && conPistas.promotions.length === sinPistas.promotions.length, 'evaluate: el descuento cobrado no cambia')
}

if (problemas.length) {
  console.error(problemas.join('\n'))
  process.exit(1)
}
console.log(`verify-etiqueta-metodo: ${casos} casos en verde`)
