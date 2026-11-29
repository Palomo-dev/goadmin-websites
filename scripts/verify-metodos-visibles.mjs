/**
 * verify-metodos-visibles.mjs — apagar una pasarela en el ERP (Finanzas › Métodos de pago,
 * «Activo» o «Tienda web») la quita del checkout de la tienda (t582u).
 *
 *   npm run verify:metodos-visibles
 *
 * Sin base ni red: importa el `getWebsitePaymentMethods` REAL con la base en memoria de
 * verify-uso-pasarela (verify-uso-pasarela.bd.mjs en lugar de `@/lib/supabase/server`).
 *
 * Casos:
 *  1. Fila mp encendida + conexión mp_checkout conectada → Mercado Pago sale una sola vez.
 *  2. Fila mp con «Tienda web» apagado + conexión conectada → no sale (ni mp ni mp_checkout).
 *  3. Fila mp con «Activo» apagado + conexión conectada → no sale.
 *  4. Conexión wompi_co conectada SIN fila → sale (como hoy).
 *  5. Fila mp encendida SIN conexión (desconectada) → no sale como nativo.
 *  6. Efectivo, transferencia y contraentrega → igual que hoy.
 *  7. Lo mismo con Bold (bold_link) y Wompi (wompi).
 *  8. Fila por proveedor sin enlace (mismo código que la conexión): apagada → no sale.
 *  9. La forma y el orden de cada método son los de siempre; el checkout, la consulta del pedido y
 *     el anticipo (pasarelasActivasSede) usan esta misma lista.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { register } from 'node:module'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BD = pathToFileURL(join(ROOT, 'scripts/verify-uso-pasarela.bd.mjs')).href
register(pathToFileURL(join(ROOT, 'scripts/verify-uso-pasarela.cargador.mjs')).href, import.meta.url, {
  data: { root: ROOT, stub: BD },
})

const { getWebsitePaymentMethods } = await import('../lib/checkout/metodosPagoSitio.ts')
const { pasarelasActivasSede } = await import('../lib/contraentrega/contraentregaServidor.ts')

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}
const igual = (msg, real, esperado) => check(JSON.stringify(real) === JSON.stringify(esperado), `${msg}: ${JSON.stringify(real)} ≠ ${JSON.stringify(esperado)}`)

const ORG = 7
let siguiente = 1
const fila = (code, conexion, extra = {}) => ({
  id: siguiente++, organization_id: ORG, payment_method_code: code, is_active: true, show_on_website: true,
  website_display_order: siguiente, website_display_name: null, website_description: null, website_icon: null,
  integration_connection_id: conexion, payment_methods: { name: code, requires_reference: false }, branch_ids: null,
  website_usage: 'ambos', ...extra,
})
const conexion = (id, code, status = 'connected') => ({ id, environment: 'production', status, integration_connectors: { code, name: `${code} (conector)` } })
const nativos = () => [fila('cash', null), fila('transfer', null, { payment_methods: { name: 'Transferencia', requires_reference: true } }), fila('cod', null)]
const bd = (metodos, conexiones) => { globalThis.__bdUso = { sinColumnaUso: false, metodos, conexiones } }
const lista = () => getWebsitePaymentMethods(ORG)
const codigos = async () => (await lista()).map((m) => m.code)
const MP = ['mp', 'mp_checkout', 'mercadopago']
const sinMp = async () => !(await codigos()).some((c) => MP.includes(c))

// ── 1 ──
bd([...nativos(), fila('mp', 'c-mp')], [conexion('c-mp', 'mp_checkout')])
igual('1: fila mp encendida + conexión → Mercado Pago una sola vez', await codigos(), ['cash', 'transfer', 'cod', 'mp'])
const mp1 = (await lista()).find((m) => m.code === 'mp')
igual('1b: sale como pasarela con su conexión', [mp1.type, mp1.connectionId], ['gateway', 'c-mp'])

// ── 2 ──
bd([...nativos(), fila('mp', 'c-mp', { show_on_website: false })], [conexion('c-mp', 'mp_checkout')])
check(await sinMp(), '2: «Tienda web» apagado → Mercado Pago no sale (ni mp ni mp_checkout)')
igual('2b: los nativos siguen', await codigos(), ['cash', 'transfer', 'cod'])

// ── 3 ──
bd([...nativos(), fila('mp', 'c-mp', { is_active: false })], [conexion('c-mp', 'mp_checkout')])
check(await sinMp(), '3: «Activo» apagado → Mercado Pago no sale')

// ── 4 ──
bd([...nativos()], [conexion('c-wompi', 'wompi_co')])
igual('4: conexión wompi_co sin fila → sale como hoy', await codigos(), ['cash', 'transfer', 'cod', 'wompi_co'])
const w4 = (await lista()).at(-1)
igual('4b: con la forma de siempre', w4, {
  code: 'wompi_co', name: 'wompi_co (conector)', description: null, icon: null, requiresReference: false,
  connectionId: 'c-wompi', type: 'gateway', uso: 'ambos',
})

// ── 5 ──
bd([...nativos(), fila('mp', null)], [])
check(await sinMp(), '5a: fila mp encendida sin conexión (desconectada) → no sale como nativo')
bd([...nativos(), fila('mp', 'c-mp')], [conexion('c-mp', 'mp_checkout', 'error')])
check(await sinMp(), '5b: fila mp enlazada a una conexión que ya no está conectada → no sale')
bd([...nativos(), fila('mp', 'c-mp')], [])
check(await sinMp(), '5c: fila mp enlazada a una conexión borrada → no sale')

// ── 6 ──
const NATIVOS_ESPERADOS = [
  { code: 'cash', name: 'cash', description: null, icon: null, requiresReference: false, connectionId: null, type: 'native', branchIds: null, uso: 'ambos' },
  { code: 'transfer', name: 'Transferencia', description: null, icon: null, requiresReference: true, connectionId: null, type: 'native', branchIds: null, uso: 'ambos' },
  { code: 'cod', name: 'cod', description: null, icon: null, requiresReference: false, connectionId: null, type: 'native', branchIds: null, uso: 'ambos' },
]
bd([...nativos()], [])
igual('6a: efectivo, transferencia y contraentrega iguales que hoy', await lista(), NATIVOS_ESPERADOS)
bd([...nativos().map((m) => (m.payment_method_code === 'transfer' ? { ...m, show_on_website: false } : m))], [])
igual('6b: un nativo apagado sigue sin salir (como hoy)', await codigos(), ['cash', 'cod'])
bd([...nativos().map((m) => (m.payment_method_code === 'cash' ? { ...m, is_active: false } : m))], [])
igual('6c: un nativo inactivo sigue sin salir (como hoy)', await codigos(), ['transfer', 'cod'])

// ── 7 ──
bd([...nativos(), fila('bold_link', 'c-bold', { show_on_website: false })], [conexion('c-bold', 'bold_link')])
check(!(await codigos()).includes('bold_link'), '7a: Bold con «Tienda web» apagado → no sale')
bd([...nativos(), fila('bold_link', 'c-bold', { is_active: false })], [conexion('c-bold', 'bold_link')])
check(!(await codigos()).includes('bold_link'), '7b: Bold con «Activo» apagado → no sale')
bd([...nativos(), fila('bold_link', 'c-bold')], [conexion('c-bold', 'bold_link')])
igual('7c: Bold encendido → sale una vez', (await codigos()).filter((c) => c === 'bold_link'), ['bold_link'])
bd([...nativos(), fila('wompi', 'c-wompi', { show_on_website: false })], [conexion('c-wompi', 'wompi_co')])
check(!(await codigos()).some((c) => c === 'wompi' || c === 'wompi_co'), '7d: Wompi con «Tienda web» apagado → no sale')
bd([...nativos(), fila('wompi', 'c-wompi', { is_active: false })], [conexion('c-wompi', 'wompi_co')])
check(!(await codigos()).some((c) => c === 'wompi' || c === 'wompi_co'), '7e: Wompi con «Activo» apagado → no sale')
bd([...nativos(), fila('wompi', 'c-wompi')], [conexion('c-wompi', 'wompi_co')])
igual('7f: Wompi encendido → sale una vez', (await codigos()).filter((c) => c === 'wompi' || c === 'wompi_co'), ['wompi'])

// ── 8. Fila por proveedor, sin enlace ──
bd([...nativos(), fila('wompi', null, { show_on_website: false })], [conexion('c-wompi', 'wompi_co')])
check(!(await codigos()).some((c) => c === 'wompi' || c === 'wompi_co'), '8a: fila wompi apagada sin enlace + conexión wompi_co → no sale')
bd([...nativos(), fila('mercadopago', null, { is_active: false })], [conexion('c-mp', 'mp_checkout')])
check(await sinMp(), '8b: fila mercadopago inactiva sin enlace + conexión mp_checkout → no sale')
bd([...nativos(), fila('bold', null, { show_on_website: false })], [conexion('c-bold', 'bold_link')])
check(!(await codigos()).includes('bold_link'), '8c: fila bold apagada sin enlace + conexión bold_link → no sale')
bd([...nativos(), fila('wompi', null)], [conexion('c-wompi', 'wompi_co')])
igual('8d: fila wompi encendida sin enlace + conexión → la pasarela sale una vez (sin el «nativo» que no cobra)', await codigos(), ['cash', 'transfer', 'cod', 'wompi_co'])

// ── 9. Orden y anticipo ──
bd([fila('cash', null), fila('wompi', 'c-wompi'), fila('mp', 'c-mp', { show_on_website: false }), fila('bold_link', 'c-bold'), fila('transfer', null)],
  [conexion('c-wompi', 'wompi_co'), conexion('c-mp', 'mp_checkout'), conexion('c-bold', 'bold_link'), conexion('c-payu', 'payu_co')])
igual('9a: mismo orden de siempre, sin la apagada; la conexión sin fila al final', await codigos(), ['cash', 'wompi', 'bold_link', 'transfer', 'payu_co'])
igual('9b: el anticipo de contraentrega tampoco la ofrece', await pasarelasActivasSede(ORG, null), ['wompi_co', 'bold_link', 'payu_co'])

// ── Fuente ──
const leer = (r) => readFileSync(join(ROOT, r), 'utf8')
const fuente = leer('lib/checkout/metodosPagoSitio.ts')
check(!/\.eq\('is_active', true\)|\.eq\('show_on_website', true\)/.test(fuente), '10a: se leen todas las filas (no solo las visibles)')
check(/esColumnaAusente\(orgError, 'website_usage'\)/.test(fuente) && /esColumnaAusente\(orgError, 'branch_ids'\)/.test(fuente), '10b: misma lectura con respaldo de columnas')
check(/getWebsitePaymentMethods\(organization\.id\)/.test(leer('app/checkout/page.tsx')), '10c: el checkout usa esta lista')
check(/getWebsitePaymentMethods\(orgId\)/.test(leer('app/api/orders/[id]/tracking/route.ts')), '10d: «Pagar con otro medio» usa esta lista')

if (problemas.length > 0) {
  console.error(`✗ verify-metodos-visibles: ${problemas.length} de ${casos} casos fallan`)
  for (const p of problemas) console.error('  - ' + p)
  process.exit(1)
}
console.log(`✓ verify-metodos-visibles: ${casos} casos`)
