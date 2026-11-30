/**
 * verify-visita-checkout.mjs — el checkout registra su paso visible como página (analítica en vivo
 * del ERP, Figma «16 Sitio web» › 3336:98648, aprobado 2026-11-30).
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-visita-checkout.mjs
 *
 * Sin red ni base: importa el módulo real (components/site/checkout/visitaPaso.ts) y lee el fuente.
 *
 * Casos:
 *  1. 3 pasos: «Datos y entrega» → /checkout/datos; «Pago» y «Revisar» → /checkout/pago.
 *  2. 1 paso: sin datos completos → /checkout/datos; con datos → /checkout/pago.
 *  3. El checkout monta VisitTracker con esa ruta (y espera antes de registrar); VisitTracker usa la
 *     misma vía de siempre (/api/track-visit, mismo session_id) y sin `ruta` registra el pathname.
 *  4. El checkout no pasa por OrganizationLayout (si lo hiciera, se registraría dos veces).
 *  5. Solo la vista: visitaPaso.ts no importa nada del pago ni del pedido.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESPERA_VISITA_PASO_MS, pasoVisitaCheckout, rutaVisitaCheckout } from '../components/site/checkout/visitaPaso.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (r) => readFileSync(join(ROOT, r), 'utf8')

let fallos = 0
function ok(cond, msg) {
  if (cond) console.log(`  ✔ ${msg}`)
  else {
    fallos += 1
    console.error(`  ✘ ${msg}`)
  }
}

console.log('1. Tres pasos')
ok(pasoVisitaCheckout({ unaPagina: false, pasoVisible: 1, datosCompletos: false }) === 'datos', 'paso 1 → datos')
ok(pasoVisitaCheckout({ unaPagina: false, pasoVisible: 1, datosCompletos: true }) === 'datos', 'paso 1 con datos completos → datos (sigue en el paso)')
ok(pasoVisitaCheckout({ unaPagina: false, pasoVisible: 2, datosCompletos: true }) === 'pago', 'paso 2 → pago')
ok(pasoVisitaCheckout({ unaPagina: false, pasoVisible: 3, datosCompletos: true }) === 'pago', 'paso 3 (revisar) → pago')

console.log('2. Un paso')
ok(pasoVisitaCheckout({ unaPagina: true, pasoVisible: 1, datosCompletos: false }) === 'datos', 'faltan datos → datos')
ok(pasoVisitaCheckout({ unaPagina: true, pasoVisible: 1, datosCompletos: true }) === 'pago', 'datos completos → pago')
ok(rutaVisitaCheckout('datos') === '/checkout/datos' && rutaVisitaCheckout('entrega') === '/checkout/entrega' && rutaVisitaCheckout('pago') === '/checkout/pago', 'rutas /checkout/datos, /checkout/entrega, /checkout/pago')
ok(ESPERA_VISITA_PASO_MS >= 500 && ESPERA_VISITA_PASO_MS <= 3000, `espera razonable (${ESPERA_VISITA_PASO_MS} ms)`)

console.log('3. Conexión en el fuente')
const wizard = leer('components/site/CheckoutWizard.tsx')
ok(/import \{ VisitTracker \} from '\.\/VisitTracker'/.test(wizard), 'CheckoutWizard importa VisitTracker')
ok(/<VisitTracker[\s\S]{0,400}rutaVisitaCheckout\(pasoVisitaCheckout\(\{ unaPagina: isOnePage, pasoVisible, datosCompletos \}\)\)[\s\S]{0,200}esperaMs=\{ESPERA_VISITA_PASO_MS\}/.test(wizard), 'monta VisitTracker con el paso visible y la espera')
const tracker = leer('components/site/VisitTracker.tsx')
ok(tracker.includes("fetch('/api/track-visit'"), 'VisitTracker sigue usando /api/track-visit')
ok(tracker.includes("sessionStorage.getItem('wv_session_id')"), 'mismo session_id que el resto de la tienda')
ok(tracker.includes('const path = ruta || window.location.pathname'), 'sin `ruta`, el pathname (las demás páginas, igual que antes)')
ok(/\[organizationId, ruta, esperaMs\]/.test(tracker), 'vuelve a registrar cuando cambia el paso')

console.log('4. Sin doble registro')
const pagina = leer('app/checkout/page.tsx')
ok(!/from '@\/components\/site\/OrganizationLayout/.test(pagina) && !/<OrganizationLayout/.test(pagina), '/checkout no usa OrganizationLayout')
ok(!/<VisitTracker/.test(pagina), '/checkout no monta otro VisitTracker')

console.log('5. Solo la vista')
const modulo = leer('components/site/checkout/visitaPaso.ts')
ok(!/^import /m.test(modulo), 'visitaPaso.ts no importa nada (ni pago, ni pasarelas, ni pedido)')

if (fallos > 0) {
  console.error(`\n${fallos} comprobación(es) fallaron`)
  process.exit(1)
}
console.log('\nTodo bien.')
