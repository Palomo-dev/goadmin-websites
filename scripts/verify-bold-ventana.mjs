/**
 * verify-bold-ventana.mjs — Bold en ventana encima de la tienda (Figma «16 Sitio web» 3345:100916,
 * aprobado por el dueño el 2026-11-30).
 *
 *   npm run verify:bold-ventana
 *
 * Sin base ni red: importa los módulos reales (lib/payments/boldVentana.ts, boldVentanaServidor.ts y
 * boldCheckoutCliente.ts) con una base simulada y un `BoldCheckout` falso.
 *
 * Casos:
 *  1. Interruptor del ERP (`settings.cobrar_en_tienda`): prendido por defecto; solo `false` lo apaga.
 *  2. URL de /checkout/bold: `renderMode=embedded` solo prendido; apagado, la URL de antes byte a byte.
 *  3. El servidor lee la fila `bold_link` de la organización que le pasan; sin fila o con error, ventana.
 *  4. El navegador pasa `renderMode` a `BoldCheckout`; recuerda la ventana y la reabre sin enlace nuevo
 *     (misma referencia, menos de 25 min); con redirección no recuerda nada.
 *  5. «Pagar» otra vez: mismos datos → la misma ventana; otra pasarela → el MISMO pedido; efectivo,
 *     datos cambiados o vencido → pedido nuevo. Anticipo igual, por `anticipo_pedido`.
 *  6. /checkout/resultado se sale del marco solo si la ventana de arriba es de la misma tienda.
 *  7. Las rutas usan todo lo anterior (init con su `else`, checkout, consulta del pedido) y no tocan
 *     firma, monto, llaves ni webhooks.
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (r) => readFileSync(join(ROOT, r), 'utf8').replace(/\r\n/g, '\n')

const V = await import('../lib/payments/boldVentana.ts')
const S = await import('../lib/payments/boldVentanaServidor.ts')
const { ventanaDeRespuesta } = await import('../lib/payments/ventanaPasarela.ts')

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

// ── 1. Interruptor ──────────────────────────────────────────────────────────
check(V.cobrarEnTiendaPrendido(undefined) === false, 'sin settings: apagado')
check(V.cobrarEnTiendaPrendido(null) === false, 'settings null: apagado')
check(V.cobrarEnTiendaPrendido({}) === false, 'sin la clave: apagado')
check(V.cobrarEnTiendaPrendido({ gateway: 'Bold', usar_en_pos: true }) === false, 'fila real sin la clave: apagado')
check(V.cobrarEnTiendaPrendido({ cobrar_en_tienda: true }) === true, 'true: prendido')
check(V.cobrarEnTiendaPrendido({ cobrar_en_tienda: false }) === false, 'false: apagado')
check(V.cobrarEnTiendaPrendido({ cobrar_en_tienda: 'true' }) === false, 'solo el booleano true prende')
check(V.cobrarEnTiendaPrendido([]) === false, 'un arreglo no prende')
check(V.CLAVE_COBRAR_EN_TIENDA === 'cobrar_en_tienda', 'clave compartida con el ERP')

// ── 2. URL ──────────────────────────────────────────────────────────────────
const base = '/checkout/bold?apiKey=k&orderId=WO-1&amount=151000&currency=COP&description=Pedido+WO-1&integritySignature=abc&redirectionUrl=https%3A%2F%2Ftienda.test%2Fcheckout%2Fresultado%3Fref%3DWO-1'
const conVentana = V.conVentanaBold(base, true)
check(conVentana === `${base}&renderMode=embedded`, 'prendido: agrega renderMode=embedded al final')
check(V.conVentanaBold(base, false) === base, 'apagado: la URL de antes, byte a byte')
check(V.conVentanaBold(conVentana, true) === conVentana, 'no lo agrega dos veces')
check(V.conVentanaBold('https://checkout.wompi.co/p/?x=1', true) === 'https://checkout.wompi.co/p/?x=1', 'otra pasarela: sin cambios')
check(V.abreEnVentana(conVentana) === true && V.abreEnVentana(base) === false, 'abreEnVentana lee la URL')
check(V.abreEnVentana(null) === false && V.abreEnVentana('nada') === false, 'abreEnVentana sin URL válida: false')
check(V.referenciaBold(conVentana) === 'WO-1', 'referencia = orderId')
{
  const p = new URL(conVentana, 'https://x.test').searchParams
  check(p.get('amount') === '151000' && p.get('integritySignature') === 'abc' && p.get('orderId') === 'WO-1', 'monto, firma y referencia intactos')
  check(p.get('redirectionUrl') === 'https://tienda.test/checkout/resultado?ref=WO-1', 'URL de retorno intacta')
}

// ── 3. Servidor ─────────────────────────────────────────────────────────────
function baseSimulada(filas, { error = null, lanza = false } = {}) {
  const consultas = []
  return {
    consultas,
    from(tabla) {
      if (lanza) throw new Error('caída')
      const filtros = {}
      const q = {
        select() { return q },
        eq(c, v) { filtros[c] = v; return q },
        in(c, lista) {
          filtros[c] = lista
          consultas.push({ tabla, filtros: { ...filtros } })
          const data = filas.filter((f) => Object.entries(filtros).every(([k, v]) => (Array.isArray(v) ? v.includes(f[k]) : f[k] === v)))
          return Promise.resolve(error ? { data: null, error } : { data, error: null })
        },
      }
      return q
    },
  }
}
{
  const filas = [
    { organization_id: 358, payment_method_code: 'bold_link', settings: { gateway: 'Bold' } },
    { organization_id: 333, payment_method_code: 'bold_link', settings: { cobrar_en_tienda: false } },
    { organization_id: 333, payment_method_code: 'cash', settings: {} },
    { organization_id: 777, payment_method_code: 'bold_link', settings: { cobrar_en_tienda: true } },
  ]
  const sb = baseSimulada(filas)
  check(await S.urlBoldSegunTienda(sb, 358, base) === base, 'org sin la clave: redirección (apagado por defecto)')
  check(await S.urlBoldSegunTienda(sb, 333, base) === base, 'org con el interruptor apagado: redirección (URL de antes)')
  check(await S.urlBoldSegunTienda(sb, 999, base) === base, 'org sin fila: redirección (por defecto)')
  check(await S.urlBoldSegunTienda(sb, 777, base) === conVentana, 'org con el interruptor prendido: ventana')
  check(sb.consultas.every((c) => c.tabla === 'organization_payment_methods' && JSON.stringify(c.filtros.payment_method_code) === '["bold_link"]'), 'lee solo la fila bold_link')
  check(sb.consultas.map((c) => c.filtros.organization_id).join(',') === '358,333,999,777', 'filtra por la organización que le pasan')
  check(await S.urlBoldSegunTienda(baseSimulada([], { error: { message: 'x' } }), 1, base) === base, 'error de lectura: redirección')
  check(await S.urlBoldSegunTienda(baseSimulada([], { lanza: true }), 1, base) === base, 'si la base lanza, no lanza (redirección)')
}

// ── 4. Navegador ────────────────────────────────────────────────────────────
const creadas = []
class BoldFalso {
  constructor(config) {
    this.config = config
    this.abiertas = 0
    creadas.push(this)
  }
  open() {
    this.abiertas++
  }
}
globalThis.window = { BoldCheckout: BoldFalso, location: { origin: 'https://tienda.test' } }
const C = await import('../lib/payments/boldCheckoutCliente.ts')
{
  const silencio = console.error
  console.error = () => {}
  check((await C.abrirBoldDesdeUrl(conVentana, '{"email":"a@b.test","documentNumber":"1"}')) === true, 'abre en ventana')
  const b = creadas.at(-1)
  check(b.config.renderMode === 'embedded', 'BoldCheckout recibe renderMode=embedded')
  check(b.config.customerData === '{"email":"a@b.test","documentNumber":"1"}', 'el documento sigue yendo aparte')
  check(b.abiertas === 1, 'una apertura')
  const antes = creadas.length
  check(C.reabrirVentanaBold('WO-1') === true && b.abiertas === 2 && creadas.length === antes, 'reabre la MISMA ventana sin crear otra')
  check(C.reabrirVentanaBold('WO-2') === false, 'otra referencia: no reabre')
  check(C.reabrirVentanaBold(null) === false, 'sin referencia: no reabre')
  check(C.reabrirVentanaBold('WO-1', Date.now() + V.VIGENCIA_PEDIDO_EN_VENTANA_MS + 1000) === false, 'pasados 25 min: no reabre')
  check(C.reabrirVentanaBold('WO-1') === false, 'y la olvida')
  check((await C.abrirBoldDesdeUrl(base)) === true, 'redirección: abre como antes')
  check(creadas.at(-1).config.renderMode === undefined, 'sin renderMode: la página de Bold, como antes')
  check(C.reabrirVentanaBold('WO-1') === false, 'con redirección no recuerda ventana')
  const cfg = C.configBoldDesdeParametros(new URL(conVentana, 'https://x.test').searchParams)
  check(cfg?.renderMode === 'embedded', '/checkout/bold (respaldo) también abre en ventana')
  console.error = silencio
}

// ── 5. «Pagar» otra vez ─────────────────────────────────────────────────────
{
  const ahora = 1_800_000_000_000
  const payload = { organizationId: 358, customer: { email: 'a@b.test', name: 'Ana' }, items: [{ id: 1, quantity: 2, price: 69000 }], subtotal: 138000, shipping: 9000, total: 151000, paymentMethod: 'bold_link', deliveryType: 'delivery' }
  const previo = V.pedidoEnVentana({ ventana: ventanaDeRespuesta('bold_link', { checkoutUrl: conVentana }), payload, orderNumber: 'WO-1', orderId: 'u-1', trackingToken: 'tok', anticipo: false, ahora })
  check(previo && previo.referencia === 'WO-1' && previo.metodo === 'bold_link' && previo.trackingToken === 'tok', 'recuerda el pedido abierto en ventana')
  check(V.pedidoEnVentana({ ventana: ventanaDeRespuesta('bold_link', { checkoutUrl: base }), payload, orderNumber: 'WO-1', anticipo: false, ahora }) === null, 'con redirección no recuerda nada')
  check(V.accionAlPagarOtraVez(null, payload, true, ahora).tipo === 'nuevo', 'sin pedido abierto: pedido nuevo (lo de siempre)')
  const mismo = V.accionAlPagarOtraVez(previo, { ...payload, items: [{ price: 69000, quantity: 2, id: 1 }] }, true, ahora + 60_000)
  check(mismo.tipo === 'reabrir' && mismo.referencia === 'WO-1', 'mismos datos (otro orden de claves): la misma ventana')
  check(mismo.cuerpo.orderNumber === 'WO-1' && mismo.cuerpo.gateway === 'bold_link', 'respaldo: el MISMO pedido por init')
  const otra = V.accionAlPagarOtraVez(previo, { ...payload, paymentMethod: 'mp' }, true, ahora + 60_000)
  check(otra.tipo === 'cobrar' && otra.cuerpo.orderNumber === 'WO-1' && otra.cuerpo.gateway === 'mp', 'otra pasarela: el MISMO pedido')
  check(V.accionAlPagarOtraVez(previo, { ...payload, paymentMethod: 'transfer' }, false, ahora).tipo === 'nuevo', 'transferencia: pedido nuevo')
  check(V.accionAlPagarOtraVez(previo, { ...payload, items: [{ id: 1, quantity: 3, price: 69000 }] }, true, ahora).tipo === 'nuevo', 'carrito cambiado: pedido nuevo')
  check(V.accionAlPagarOtraVez(previo, { ...payload, customer: { email: 'otro@b.test', name: 'Ana' } }, true, ahora).tipo === 'nuevo', 'datos cambiados: pedido nuevo')
  check(V.accionAlPagarOtraVez(previo, payload, true, ahora + V.VIGENCIA_PEDIDO_EN_VENTANA_MS + 1).tipo === 'nuevo', 'pasados 25 min: pedido nuevo')
  check(V.accionAlPagarOtraVez(previo, payload, true, ahora - 1).tipo === 'nuevo', 'reloj hacia atrás: pedido nuevo')

  const pa = { ...payload, paymentMethod: 'cash', anticipoPasarela: 'bold_link' }
  const ant = V.pedidoEnVentana({ ventana: ventanaDeRespuesta('bold', { checkoutUrl: conVentana }), payload: pa, orderNumber: 'WO-2', orderId: 'uuid-2', anticipo: true, ahora })
  check(ant.anticipo === true && ant.anticipoPasarela === 'bold_link' && ant.metodo === 'cash', 'anticipo: recuerda la pasarela del anticipo')
  const a1 = V.accionAlPagarOtraVez(ant, pa, false, ahora)
  check(a1.tipo === 'reabrir' && a1.cuerpo.source === 'anticipo_pedido' && a1.cuerpo.sourceId === 'uuid-2', 'anticipo igual: la misma ventana (respaldo anticipo_pedido)')
  const a2 = V.accionAlPagarOtraVez(ant, { ...pa, anticipoPasarela: 'wompi_co' }, false, ahora)
  check(a2.tipo === 'cobrar' && a2.cuerpo.gateway === 'wompi_co' && a2.cuerpo.sourceId === 'uuid-2', 'anticipo con otra pasarela: el MISMO pedido')
  check(V.accionAlPagarOtraVez(ant, { ...pa, paymentMethod: 'bold_link', anticipoPasarela: undefined }, true, ahora).tipo === 'nuevo', 'de contraentrega a pago completo: pedido nuevo')
  check(V.accionAlPagarOtraVez({ ...ant, orderId: null }, pa, false, ahora).tipo === 'nuevo', 'anticipo sin id: pedido nuevo')
}

// ── 6. Salir del marco ──────────────────────────────────────────────────────
function correrScript({ enMarco, mismoOrigen, accesoLanza = false }) {
  const reemplazos = []
  const self = { location: { origin: 'https://tienda.test', href: 'https://tienda.test/checkout/resultado?ref=WO-1&bold-tx-status=approved' } }
  const top = enMarco
    ? {
        get location() {
          if (accesoLanza) throw new Error('SecurityError')
          return { origin: mismoOrigen ? 'https://tienda.test' : 'https://erp.test', replace: (u) => reemplazos.push(u) }
        },
      }
    : self
  self.top = top
  self.self = self
  vm.runInNewContext(V.SCRIPT_SALIR_DEL_MARCO, { window: self })
  return reemplazos
}
check(correrScript({ enMarco: false }).length === 0, 'fuera de un marco: nada')
{
  const r = correrScript({ enMarco: true, mismoOrigen: true })
  check(r.length === 1 && r[0].includes('bold-tx-status=approved'), 'dentro de la ventana de Bold: abre el resultado en la pestaña de la tienda')
}
check(correrScript({ enMarco: true, mismoOrigen: false }).length === 0, 'dentro de otro sitio (vista previa del ERP): nada')
check(correrScript({ enMarco: true, mismoOrigen: true, accesoLanza: true }).length === 0, 'si el navegador no deja leer la ventana de arriba: nada (no lanza)')

// ── 7. Las rutas ────────────────────────────────────────────────────────────
{
  const init = leer('app/api/checkout/init/route.ts')
  check(/if \(resolvedGateway === 'bold_link'\) \{\n\s+checkoutUrl = await urlBoldSegunTienda\(supabase, Number\(order\.organization_id\), checkoutUrl\)\n\s+\} else \{\n\s+\/\/ Otra pasarela: la URL de siempre\.\n\s+\}/.test(init), 'init: ventana solo para Bold, con su else')
  check(init.indexOf('urlBoldSegunTienda(supabase') > init.indexOf("case 'bold_link':") && init.indexOf('urlBoldSegunTienda(supabase') < init.indexOf('customerDataBoldConDocumento('), 'init: después de armar la URL y antes del documento')
  check((init.match(/urlBoldSegunTienda/g) || []).length === 2, 'init: un import y un uso')
  check(/const signatureString = `\$\{reference\}\$\{amount\}\$\{currency\}\$\{secretKey\}`/.test(init), 'init: la firma de integridad de Bold no cambia')

  const cli = leer('lib/payments/boldCheckoutCliente.ts')
  check(/'billingAddress', 'renderMode'\] as const/.test(cli), 'cliente: renderMode pasa a BoldCheckout')

  const w = leer('components/site/CheckoutWizard.tsx')
  const iAccion = w.indexOf('const accionVentana = accionAlPagarOtraVez(pedidoVentanaRef.current, orderPayload')
  check(iAccion > 0 && iAccion < w.indexOf("const orderRes = await fetch('/api/orders'"), 'checkout: decide ANTES de crear el pedido')
  check(/if \(accionVentana\.tipo !== 'nuevo' && pedidoVentanaRef\.current\) \{\n\s+await cobrarPedidoEnVentana\(accionVentana, pedidoVentanaRef\.current\)\n\s+return\n\s+\} else \{\n\s+pedidoVentanaRef\.current = null\n\s+\}/.test(w), 'checkout: mismo pedido o el de siempre (con su else)')
  check((w.match(/pedidoVentanaRef\.current = pedidoEnVentana\(\{ ventana: ventanaDeRespuesta\(/g) || []).length === 2, 'checkout: recuerda el pedido en el pago completo y en el anticipo')
  check(/if \(accion\.tipo === 'reabrir' && \(reabrirVentanaBold\(accion\.referencia\) \|\| reabrirVentanaWompi\(accion\.referencia\)\)\) return/.test(w), 'checkout: primero la misma ventana')
  check(w.includes("body: JSON.stringify({ ...accion.cuerpo, returnUrl: `${window.location.origin}/checkout/resultado`"), 'checkout: el mismo pedido por /api/checkout/init con la URL de retorno de siempre')
  check(!/cobrarPedidoEnVentana[\s\S]{0,200}\/api\/orders/.test(w.slice(w.indexOf('const cobrarPedidoEnVentana'))), 'checkout: cobrar otra vez no crea pedido')

  const t = leer('app/pedido/[id]/OrderTracker.tsx')
  check(/if \(CODIGOS_BOLD\.has\(gateway\) && reabrirVentanaBold\(referenciaPasarela\)\) return/.test(t), 'consulta del pedido: la misma ventana antes de pedir enlace')

  check(existsSync(join(ROOT, 'app/checkout/resultado/layout.tsx')) && leer('app/checkout/resultado/layout.tsx').includes('SCRIPT_SALIR_DEL_MARCO'), 'resultado: se sale del marco')

  for (const r of ['app/api/webhooks/bold/route.ts', 'lib/payments/firmanteBold.ts', 'lib/payments/pagoPedidoWeb.ts']) {
    check(!/boldVentana|renderMode/.test(leer(r)), `${r}: no se toca`)
  }
}

if (problemas.length > 0) {
  console.error(`✗ verify-bold-ventana: ${problemas.length} de ${casos} fallan`)
  for (const p of problemas) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`✓ verify-bold-ventana: ${casos} casos`)
