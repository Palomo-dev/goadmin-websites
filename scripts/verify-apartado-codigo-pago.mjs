/**
 * verify-apartado-codigo-pago.mjs — un pedido pagado con Efecty dura lo mismo que su código y mantiene
 * los productos apartados (decisión del dueño 2026-11-30, opción B; ERP migración 20261201020000).
 *
 *   npm run verify:apartado-codigo-pago
 *
 * Sin base ni red: módulos reales con una base simulada, más revisión del código.
 *
 * Casos:
 *  1. Vencimiento del código: solo Efecty que sigue esperando, con fecha futura.
 *  2. Respuesta de la base y texto «Te apartamos tus productos hasta …».
 *  3. Lo que se le dice al comprador: el mayor entre el plazo normal y el apartado SIN el margen.
 *  4. El servidor llama a `fn_web_order_apartar_por_codigo` con la organización y el pedido, y nunca lanza.
 *  5. El código: la ruta del pago aparta (Efecty) y devuelve al plazo normal (Efecty cancelado); el
 *     webhook aparta con pagos pendientes sin tocar cómo se marca pagado; la página de resultado solo
 *     promete la fecha si la base la confirmó; la consulta del pedido y el recordatorio la respetan.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (r) => readFileSync(join(ROOT, r), 'utf8').replace(/\r\n/g, '\n')

const A = await import('../lib/payments/apartadoCodigoPago.ts')
const S = await import('../lib/payments/apartadoCodigoPagoServidor.ts')

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

const ahora = Date.parse('2026-11-30T20:00:00.000Z')
const hora = 60 * 60 * 1000
const en = (ms) => new Date(ahora + ms).toISOString()

// ── 1. Vencimiento del código ───────────────────────────────────────────────
const efecty = { status: 'pending', payment_method_id: 'efecty', date_of_expiration: '2026-12-03T23:59:59.000-04:00' }
check(A.venceCodigoEfecty(efecty, ahora) === '2026-12-03T23:59:59.000-04:00', 'Efecty pendiente: la fecha REAL de Mercado Pago, tal cual')
check(A.venceCodigoEfecty({ ...efecty, status: 'in_process' }, ahora) !== null, 'Efecty en proceso: también')
for (const s of ['approved', 'rejected', 'cancelled', 'refunded', '', null]) {
  check(A.venceCodigoEfecty({ ...efecty, status: s }, ahora) === null, `Efecty ${s}: no aparta`)
}
for (const m of ['pse', 'boton_bancolombia', 'visa', '', null]) {
  check(A.venceCodigoEfecty({ ...efecty, payment_method_id: m }, ahora) === null, `${m}: no es un código`)
}
check(A.venceCodigoEfecty({ ...efecty, date_of_expiration: null }, ahora) === null, 'sin fecha: no aparta')
check(A.venceCodigoEfecty({ ...efecty, date_of_expiration: 'mañana' }, ahora) === null, 'fecha ilegible: no aparta')
check(A.venceCodigoEfecty({ ...efecty, date_of_expiration: en(-1000) }, ahora) === null, 'código ya vencido: no aparta')
check(A.venceCodigoEfecty(null, ahora) === null && A.venceCodigoEfecty(undefined, ahora) === null, 'sin pago: no aparta')

// ── 2. Respuesta de la base y texto ─────────────────────────────────────────
check(A.quedoApartado({ ok: true, resultado: 'apartado', apartado_hasta: en(3 * 24 * hora) }) === true, 'base: apartado')
check(A.quedoApartado({ ok: true, resultado: 'normal' }) === false, 'base: plazo normal no es apartado')
check(A.quedoApartado({ ok: false, resultado: 'no_aplica' }) === false, 'base: pedido vencido o pagado, no')
check(A.quedoApartado({ ok: false, resultado: 'fecha_fuera_de_rango' }) === false, 'base: fecha fuera de rango, no')
check(A.quedoApartado(null) === false && A.quedoApartado([]) === false && A.quedoApartado('apartado') === false, 'base: respuesta rara, no')
check(A.textoApartado('3 de diciembre de 2026, 9:59 p. m.') === 'Te apartamos tus productos hasta 3 de diciembre de 2026, 9:59 p. m.', 'texto: sin punto doble')
check(A.textoApartado('3 de diciembre de 2026, 21:59') === 'Te apartamos tus productos hasta 3 de diciembre de 2026, 21:59.', 'texto: con punto final')
check(A.textoApartado(null) === null && A.textoApartado('  ') === null, 'sin fecha: no se promete nada')

// ── 3. Lo que se le dice al comprador ───────────────────────────────────────
const normal = en(10 * 60 * 1000)
const retenido = en(3 * 24 * hora + hora) // código a 3 días + 1 h de margen
check(A.MARGEN_APARTADO_MS === hora, 'margen: 1 h, el mismo de la base')
check(A.apartadoParaComprador(normal, retenido) === en(3 * 24 * hora), 'con código: la fecha del código, sin el margen')
check(A.apartadoParaComprador(normal, null) === normal, 'sin código: el plazo de siempre')
check(A.apartadoParaComprador(null, retenido) === en(3 * 24 * hora), 'sin plazo normal: el del código')
check(A.apartadoParaComprador(normal, en(30 * 60 * 1000)) === normal, 'apartado corto (otro medio): nunca promete más de lo que la base aparta')
check(A.apartadoParaComprador(null, null) === null && A.apartadoParaComprador('x', 'y') === null, 'sin datos: null')

// ── 4. Servidor ─────────────────────────────────────────────────────────────
function base(respuesta, { lanza = false } = {}) {
  const llamadas = []
  return {
    llamadas,
    rpc: async (fn, args) => {
      llamadas.push([fn, args])
      if (lanza) throw new Error('sin red')
      return respuesta
    },
  }
}
{
  const b = base({ data: { ok: true, resultado: 'apartado' }, error: null })
  const r = await S.apartarPedidoPorCodigo(b, { id: 'abc', organization_id: '7' }, '2026-12-03T23:59:59.000-04:00')
  check(r === true, 'servidor: apartado → true')
  check(b.llamadas.length === 1 && b.llamadas[0][0] === 'fn_web_order_apartar_por_codigo', 'servidor: una llamada a la función de la base')
  const args = b.llamadas[0][1]
  check(args.p_organization_id === 7 && args.p_order_id === 'abc' && args.p_vence === '2026-12-03T23:59:59.000-04:00', 'servidor: organización del pedido, pedido y fecha del código')
}
{
  const b = base({ data: { ok: true, resultado: 'normal' }, error: null })
  check((await S.apartarPedidoPorCodigo(b, { id: 'abc', organization_id: 7 }, null)) === false && b.llamadas[0][1].p_vence === null, 'servidor: null = plazo normal')
}
{
  const b = base({ data: null, error: { message: 'permission denied' } })
  check((await S.apartarPedidoPorCodigo(b, { id: 'abc', organization_id: 7 }, en(hora))) === false, 'servidor: error de la base → false, sin lanzar')
}
{
  const b = base(null, { lanza: true })
  check((await S.apartarPedidoPorCodigo(b, { id: 'abc', organization_id: 7 }, en(hora))) === false, 'servidor: excepción → false, sin lanzar')
}

// ── 5. El código ────────────────────────────────────────────────────────────
{
  const ruta = leer('app/api/checkout/mercadopago/pago/route.ts')
  const iCancelar = ruta.indexOf('cancelarPagoMercadoPago(config.accessToken')
  const iNormal = ruta.indexOf('await apartarPedidoPorCodigo(supabase, order, null)')
  check(iCancelar > 0 && iNormal > iCancelar, 'ruta: Efecty cancelado por otro medio → plazo normal, después de cancelarlo')
  check(/if \(!cancelado\) \{[\s\S]*?return NextResponse\.json[\s\S]*?\}\s*\/\/ El Efecty se canceló[^\n]*\n\s*await apartarPedidoPorCodigo\(supabase, order, null\)/.test(ruta), 'ruta: sin cancelar el Efecty no se toca el plazo')
  check(ruta.includes('const venceCodigo = venceCodigoEfecty(pago, Date.now())') && ruta.includes('if (venceCodigo) await apartarPedidoPorCodigo(supabase, order, venceCodigo)'), 'ruta: Efecty pendiente → apartado hasta su código')
  check(ruta.indexOf('if (venceCodigo) await apartarPedidoPorCodigo') < ruta.indexOf('const desenlace = desenlacePago(pago)'), 'ruta: se aparta antes de responder al navegador')
  check(!/payment_status: 'paid'/.test(ruta), 'ruta: sigue sin marcar pagado')

  const webhook = leer('app/api/webhooks/mercadopago/route.ts')
  check(webhook.includes("const venceCodigo = paymentStatus === 'pending' ? venceCodigoEfecty(paymentData, Date.now()) : null"), 'webhook: solo pagos pendientes')
  check(webhook.indexOf('if (venceCodigo) await apartarPedidoPorCodigo(supabase, webOrder, venceCodigo)') > webhook.indexOf('const { desenlace } = await aplicarPagoPedidoWeb('), 'webhook: después de aplicar el pago de siempre (no cambia cómo se marca pagado)')
  check(!webhook.includes('mercadoPagoEnTienda'), 'webhook: sigue sin depender del cobro en la página')
  for (const r of ['app/api/webhooks/bold/route.ts', 'app/api/webhooks/wompi_co/route.ts']) {
    check(!leer(r).includes('apartarPedidoPorCodigo'), `${r}: sin cambios (Bold y Wompi no se tocan)`)
  }
  check(!leer('lib/payments/pagoPedidoWeb.ts').includes('payment_hold_until'), 'pagoPedidoWeb: cómo se marca pagado, intacto')

  const resultado = leer('app/checkout/resultado/page.tsx')
  check(/const apartadoEfecty = efecty\?\.venceEn && venceEfecty\s*\?\s*await apartarPedidoPorCodigo\(/.test(resultado), 'resultado: confirma el apartado en la base')
  check(resultado.includes('apartadoHasta={apartadoEfecty ? venceEfecty : null}'), 'resultado: solo promete la fecha si la base la confirmó, en la zona de la tienda')
  const pantalla = leer('components/site/checkout/InstruccionesEfecty.tsx')
  check(pantalla.includes('textoApartado(apartadoHasta)') && pantalla.includes('data-apartado-hasta'), 'pantalla Efecty: «Te apartamos tus productos hasta …»')
  check(!pantalla.includes('Tu pedido queda apartado hasta que pagues'), 'pantalla Efecty: sin la promesa sin fecha')

  const tracking = leer('app/api/orders/[id]/tracking/route.ts')
  check(tracking.includes('payment_hold_until,') && tracking.includes('apartadoParaComprador('), 'consulta del pedido: el apartado por código')

  const recordatorio = leer('lib/orders/recordatorioPago.ts')
  check(recordatorio.includes("if (codigoVigente(pedido.retenidoHasta, ahora.getTime())) return 'codigo_vigente'"), 'recordatorio: con código vigente no se manda «Termina tu pago»')
  check(leer('lib/orders/procesarRecordatoriosPago.ts').includes('retenidoHasta: fila.payment_hold_until ?? null'), 'recordatorio: lee payment_hold_until')
  check(leer('lib/orders/correoRecordatorioPago.ts').includes('!codigoVigente(pedido.payment_hold_until, Date.now())'), 'recordatorio: vuelve a mirar el código antes de enviar')
}

if (problemas.length > 0) {
  console.error(`verify-apartado-codigo-pago: ${problemas.length} de ${casos} casos fallan`)
  for (const p of problemas) console.error(`  - ${p}`)
  process.exit(1)
} else {
  console.log(`verify-apartado-codigo-pago: ${casos} casos OK`)
}
