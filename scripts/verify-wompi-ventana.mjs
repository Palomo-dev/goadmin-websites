/**
 * verify-wompi-ventana.mjs — Wompi en su Widget encima de la tienda (ampliación aprobada por el dueño
 * el 2026-11-30, mismo patrón que Bold en ventana).
 *
 *   npm run verify:wompi-ventana
 *
 * Sin base ni red: módulos reales con una base simulada y un `WidgetCheckout` falso.
 *
 * Casos:
 *  1. La URL del Web Checkout (la de siempre, `buildWompiCheckoutUrl`) se traduce al Widget sin perder
 *     firma, referencia, monto, moneda, URL de retorno ni datos del comprador documentados.
 *  2. URLs que no son de checkout.wompi.co o incompletas: null (se redirige, como antes).
 *  3. Al terminar, la URL de retorno de siempre con el `id` de la transacción.
 *  4. Navegador: solo abre con `ventanaWompi: true`; recuerda y reabre la MISMA configuración sin
 *     enlace nuevo; pasados 25 min no reabre.
 *  5. Servidor: interruptor del ERP en las filas `wompi`/`wompi_co` de la organización; por defecto, ventana.
 *  6. Las rutas: init solo agrega la marca (URL, firma y monto sin cambios), checkout y consulta del
 *     pedido abren el Widget o redirigen; webhooks y la confirmación no se tocan.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (r) => readFileSync(join(ROOT, r), 'utf8').replace(/\r\n/g, '\n')

const W = await import('../lib/payments/wompiVentana.ts')
const { ventanaDeRespuesta } = await import('../lib/payments/ventanaPasarela.ts')
const { cobrarEnTiendaPasarela, CODIGOS_METODO_WOMPI } = await import('../lib/payments/cobroEnTiendaServidor.ts')

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

// URL con el mismo formato que arma buildWompiCheckoutUrl (app/api/checkout/init/route.ts).
const params = new URLSearchParams({
  'public-key': 'pub_test_abc',
  currency: 'COP',
  'amount-in-cents': '15100000',
  reference: 'WO-000123',
  'redirect-url': 'https://tienda.test/checkout/resultado?ref=WO-000123',
})
const cliente = [
  `customer-data:email=${encodeURIComponent('ana+1@correo.test')}`,
  `customer-data:full-name=${encodeURIComponent('Ana Gómez')}`,
  'customer-data:phone-number=3001234567',
  `customer-data:phone-number-prefix=${encodeURIComponent('+57')}`,
  `customer-data:city=${encodeURIComponent('Bogotá')}`,
  `customer-data:street=${encodeURIComponent('Cra 7 #45-12')}`,
  'customer-data:legal-id=1020304050',
  'customer-data:legal-id-type=CC',
]
const url = `https://checkout.wompi.co/p/?${params.toString()}&${cliente.join('&')}&signature:integrity=f00dfeed`

// ── 1. Traducción ───────────────────────────────────────────────────────────
const c = W.configWompiDesdeUrl(url)
check(c !== null, 'traduce la URL de siempre')
check(c.publicKey === 'pub_test_abc' && c.currency === 'COP' && c.reference === 'WO-000123', 'llave pública, moneda y referencia')
check(c.amountInCents === 15100000 && typeof c.amountInCents === 'number', 'monto en centavos, como número')
check(c.signature.integrity === 'f00dfeed', 'la MISMA firma de integridad del servidor')
check(c.redirectUrl === 'https://tienda.test/checkout/resultado?ref=WO-000123', 'la URL de retorno de siempre')
check(c.customerData.email === 'ana+1@correo.test' && c.customerData.fullName === 'Ana Gómez', 'correo y nombre decodificados')
check(c.customerData.phoneNumber === '3001234567' && c.customerData.phoneNumberPrefix === '+57', 'teléfono y prefijo')
check(c.customerData.legalId === '1020304050' && c.customerData.legalIdType === 'CC', 'documento del pagador por los campos oficiales')
check(!('city' in c.customerData) && !('street' in c.customerData), 'solo los campos que el Widget documenta')
check(W.referenciaWompi(url) === 'WO-000123', 'referencia')
{
  const sinCliente = W.configWompiDesdeUrl(`https://checkout.wompi.co/p/?${params.toString()}&signature:integrity=x`)
  check(sinCliente && sinCliente.customerData === undefined, 'sin datos del comprador: no manda customerData vacío')
}

// ── 2. URLs que no sirven ───────────────────────────────────────────────────
check(W.configWompiDesdeUrl('/checkout/bold?orderId=1') === null, 'Bold: null')
check(W.configWompiDesdeUrl('https://evil.test/p/?' + params.toString() + '&signature:integrity=x') === null, 'otro dominio: null')
check(W.configWompiDesdeUrl(`https://checkout.wompi.co/p/?${params.toString()}`) === null, 'sin firma: null')
check(W.configWompiDesdeUrl(url.replace('amount-in-cents=15100000', 'amount-in-cents=15.1')) === null, 'monto raro: null')
check(W.configWompiDesdeUrl(null) === null && W.configWompiDesdeUrl('nada') === null, 'sin URL: null')

// ── 3. Resultado ────────────────────────────────────────────────────────────
check(W.urlResultadoWompi(c, '1234-5678') === 'https://tienda.test/checkout/resultado?ref=WO-000123&id=1234-5678', 'retorno con el id de la transacción')
check(W.urlResultadoWompi(c, undefined) === 'https://tienda.test/checkout/resultado?ref=WO-000123', 'sin id: el retorno de siempre')
check(W.urlResultadoWompi({ ...c, redirectUrl: undefined }, 'x') === null, 'sin URL de retorno: no navega')

// ── 4. Navegador ────────────────────────────────────────────────────────────
const creados = []
let callback = null
class WidgetFalso {
  constructor(config) {
    this.config = config
    this.abiertas = 0
    creados.push(this)
  }
  open(cb) {
    this.abiertas++
    callback = cb
  }
}
const navegaciones = []
globalThis.window = { WidgetCheckout: WidgetFalso, location: { origin: 'https://tienda.test', assign: (u) => navegaciones.push(u) } }
const C = await import('../lib/payments/wompiVentanaCliente.ts')
{
  const silencio = console.error
  console.error = () => {}
  check((await C.abrirWompiEnVentana({ checkoutUrl: url })) === false, 'sin la marca del servidor: no abre (redirige, como antes)')
  check((await C.abrirWompiEnVentana({ checkoutUrl: url, ventanaWompi: 'true' })) === false, 'solo el booleano true')
  check(creados.length === 0, 'y no crea Widget')
  check((await C.abrirWompiEnVentana({ checkoutUrl: url, ventanaWompi: true })) === true, 'con la marca: abre el Widget')
  check(creados.length === 1 && creados[0].config.signature.integrity === 'f00dfeed' && creados[0].abiertas === 1, 'Widget con la firma del servidor, abierto una vez')
  callback({ transaction: { id: 'tx-1', status: 'APPROVED' } })
  check(navegaciones.at(-1) === 'https://tienda.test/checkout/resultado?ref=WO-000123&id=tx-1', 'al terminar va al resultado de siempre con el id')
  check(C.reabrirVentanaWompi('WO-000123') === true, 'reabre la misma referencia')
  check(creados.length === 2 && JSON.stringify(creados[1].config) === JSON.stringify(creados[0].config), 'misma configuración (sin enlace nuevo)')
  check(C.reabrirVentanaWompi('WO-999') === false, 'otra referencia: no')
  check(C.reabrirVentanaWompi('WO-000123', Date.now() + 26 * 60 * 1000) === false, 'pasados 25 min: no')
  check(C.reabrirVentanaWompi('WO-000123') === false, 'y la olvida')
  check((await C.abrirWompiEnVentana({ checkoutUrl: 'https://otra.test/x', ventanaWompi: true })) === false, 'URL rara: no abre (redirige)')
  console.error = silencio
}
check(JSON.stringify(ventanaDeRespuesta('wompi', { checkoutUrl: url, ventanaWompi: true })) === '{"referencia":"WO-000123"}', 'el checkout recuerda la referencia de Wompi')
check(ventanaDeRespuesta('wompi', { checkoutUrl: url }) === null, 'sin la marca: nada que recordar')
check(ventanaDeRespuesta('mp', { checkoutUrl: url, ventanaWompi: true }) !== null, 'la marca la decide el servidor (sea cual sea el código del método)')
check(ventanaDeRespuesta('wompi', null) === null, 'sin respuesta: null')

// ── 5. Servidor ─────────────────────────────────────────────────────────────
function baseSimulada(filas, { error = null } = {}) {
  const consultas = []
  return {
    consultas,
    from(tabla) {
      const filtros = {}
      const q = {
        select() { return q },
        eq(k, v) { filtros[k] = v; return q },
        in(k, lista) {
          filtros[k] = lista
          consultas.push({ tabla, filtros: { ...filtros } })
          const data = filas.filter((f) => Object.entries(filtros).every(([kk, v]) => (Array.isArray(v) ? v.includes(f[kk]) : f[kk] === v)))
          return Promise.resolve(error ? { data: null, error } : { data, error: null })
        },
      }
      return q
    },
  }
}
{
  const filas = [
    { organization_id: 10, payment_method_code: 'wompi', settings: { gateway: 'Wompi' } },
    { organization_id: 11, payment_method_code: 'wompi', settings: { cobrar_en_tienda: false } },
    { organization_id: 11, payment_method_code: 'bold_link', settings: {} },
    { organization_id: 12, payment_method_code: 'bold_link', settings: { cobrar_en_tienda: true } },
    { organization_id: 13, payment_method_code: 'wompi', settings: { cobrar_en_tienda: true } },
  ]
  const sb = baseSimulada(filas)
  check(await cobrarEnTiendaPasarela(sb, 10, CODIGOS_METODO_WOMPI) === false, 'Wompi sin la clave: redirige (apagado por defecto)')
  check(await cobrarEnTiendaPasarela(sb, 11, CODIGOS_METODO_WOMPI) === false, 'Wompi apagado: redirige')
  check(await cobrarEnTiendaPasarela(sb, 12, CODIGOS_METODO_WOMPI) === false, 'el interruptor de Bold no prende Wompi')
  check(await cobrarEnTiendaPasarela(sb, 13, CODIGOS_METODO_WOMPI) === true, 'Wompi prendido: ventana')
  check(await cobrarEnTiendaPasarela(sb, 99, CODIGOS_METODO_WOMPI) === false, 'sin fila: redirige')
  check(sb.consultas.every((q) => JSON.stringify(q.filtros.payment_method_code) === '["wompi","wompi_co"]'), 'lee solo las filas de Wompi')
  check(await cobrarEnTiendaPasarela(baseSimulada([], { error: { message: 'x' } }), 1, CODIGOS_METODO_WOMPI) === false, 'error de lectura: redirige')
}

// ── 6. Rutas ────────────────────────────────────────────────────────────────
{
  const init = leer('app/api/checkout/init/route.ts')
  check(/if \(resolvedGateway === 'wompi_co'\) \{\n\s+ventanaWompi = await cobrarEnTiendaPasarela\(supabase, Number\(order\.organization_id\), CODIGOS_METODO_WOMPI\)\n\s+\} else \{/.test(init), 'init: la marca solo con Wompi, con su else')
  check(init.includes('...(ventanaWompi ? { ventanaWompi: true } : {}),'), 'init: la respuesta solo suma la marca')
  check(/const signatureString = `\$\{reference\}\$\{amountInCents\}\$\{currency\}\$\{integritySecret\}`/.test(init), 'init: la firma de Wompi no cambia')
  check(init.includes("const finalUrl = `${baseUrl}?${params.toString()}${customerQuery}&signature:integrity=${signature}`"), 'init: la URL del Web Checkout no cambia')
  check(init.includes("'redirect-url': `${returnUrl}?ref=${reference}`,"), 'init: la URL de retorno no cambia')

  const w = leer('components/site/CheckoutWizard.tsx')
  check((w.match(/if \(await abrirWompiEnVentana\((initData|datosAnticipo|datos)\)\) return/g) || []).length === 4, 'checkout: Widget en pago, anticipo, cobrar otra vez y reintento')
  for (const m of w.matchAll(/if \(await abrirWompiEnVentana\((\w+)\)\) return\n\s+window\.location\.href = (\w+)\.checkoutUrl/g)) {
    check(m[1] === m[2], `checkout: si el Widget no abre, redirige con la misma respuesta (${m[1]})`)
  }
  const t = leer('app/pedido/[id]/OrderTracker.tsx')
  check(/if \(await abrirWompiEnVentana\(j\)\) \{\n\s+setPagando\(null\)\n\s+return\n\s+\}\n\s+window\.location\.href = j\.checkoutUrl/.test(t), 'consulta del pedido: Widget o redirección')
  check(/if \(CODIGOS_WOMPI\.has\(gateway\) && reabrirVentanaWompi\(referenciaPasarela\)\) return/.test(t), 'consulta del pedido: reabre solo con Wompi')
  for (const r of ['app/api/webhooks/wompi_co/route.ts', 'lib/payments/pagoPedidoWeb.ts', 'lib/payments/wompi-reenvio-erp.ts']) {
    check(!/wompiVentana|ventanaWompi|WidgetCheckout/.test(leer(r)), `${r}: no se toca`)
  }
}

if (problemas.length > 0) {
  console.error(`✗ verify-wompi-ventana: ${problemas.length} de ${casos} fallan`)
  for (const p of problemas) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`✓ verify-wompi-ventana: ${casos} casos`)
