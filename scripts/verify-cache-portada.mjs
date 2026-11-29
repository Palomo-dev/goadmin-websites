/**
 * verify-cache-portada.mjs — caché de la portada publicada en el CDN de Vercel (30–60 s por tienda)
 * y lo que NUNCA se cachea (borrador, ?preview=1, /vista-previa/*, el resto de rutas).
 *
 *   npm run verify:cache-portada
 *
 * Evalúa las reglas `headers()` de next.config.js con el MISMO emparejador de Next
 * (getPathMatch + matchHas), así que lo que dice aquí es lo que hace el despliegue:
 *  a. `/` (con o sin otra consulta) lleva `Vercel-CDN-Cache-Control` con frescura 30–60 s y,
 *     sumando stale-while-revalidate, a lo sumo 60 s de copia vieja; sin private/no-store.
 *  b. `?preview=1` (cualquier valor), /vista-previa/*, /api/*, favicon, sitemap, robots, carrito,
 *     checkout, cuenta, favoritos, productos y prefijo de sede: sin esa cabecera.
 *  c. El middleware sigue poniendo `private, no-store` a /vista-previa/*.
 *  d. La portada no lee cookies ni la sesión (la llave del CDN no lleva cookies): ni cookies()
 *     en la página/layout raíz, y getAuthCustomer solo dentro de la carta (/menu).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const requerir = createRequire(join(RAIZ, 'package.json'))
const { getPathMatch } = requerir('next/dist/shared/lib/router/utils/path-match')
const { matchHas } = requerir('next/dist/shared/lib/router/utils/prepare-destination')
const config = requerir(join(RAIZ, 'next.config.js'))

const fallos = []
let total = 0
const check = (c, m) => { total++; if (!c) fallos.push(m) }

const reglas = typeof config.headers === 'function' ? await config.headers() : []

function cabecerasDe(ruta, cabecerasPeticion = {}) {
  const url = new URL(ruta, 'https://tienda.example')
  const query = Object.fromEntries(url.searchParams.entries())
  const req = { headers: Object.fromEntries(Object.entries(cabecerasPeticion).map(([k, v]) => [k.toLowerCase(), v])) }
  const salida = {}
  for (const regla of reglas) {
    const params = getPathMatch(regla.source, { removeUnnamedParams: true, strict: true })(url.pathname)
    if (params === false) continue
    if (!matchHas(req, query, regla.has, regla.missing)) continue
    for (const { key, value } of regla.headers) salida[key.toLowerCase()] = value
  }
  return salida
}

function directivas(valor) {
  const d = {}
  for (const parte of String(valor).split(',')) {
    const [k, v] = parte.trim().toLowerCase().split('=')
    if (k) d[k] = v === undefined ? true : Number(v)
  }
  return d
}

// a. Portada publicada.
for (const ruta of ['/', '/?utm_source=instagram', '/?fbclid=abc']) {
  const c = cabecerasDe(ruta)['vercel-cdn-cache-control']
  check(!!c, `${ruta}: lleva Vercel-CDN-Cache-Control`)
  if (!c) continue
  const d = directivas(c)
  const fresca = d['max-age'] ?? d['s-maxage']
  check(fresca >= 30 && fresca <= 60, `${ruta}: frescura entre 30 y 60 s (${fresca})`)
  check(fresca + (d['stale-while-revalidate'] || 0) <= 60, `${ruta}: a lo sumo 60 s de copia vieja (${c})`)
  check(!d.private && !d['no-store'] && !d['no-cache'], `${ruta}: sin private/no-store/no-cache`)
}
// La cabecera es solo para el CDN de Vercel: no se toca Cache-Control (el navegador no guarda).
check(!('cache-control' in cabecerasDe('/')), '/: no cambia el Cache-Control del navegador')

// b. Lo que no se cachea.
for (const ruta of [
  '/?preview=1', '/?preview=1&hora=10:30', '/?preview=0', // (`?preview=` vacío pinta lo publicado: puede cachearse)
  '/vista-previa/eyJvIjozMzh9.firma', '/vista-previa/x',
  '/api/currency', '/api/favicon', '/favicon.ico', '/sitemap.xml', '/robots.txt',
  '/carrito', '/checkout', '/mi-cuenta', '/favoritos', '/productos', '/productos/algo', '/menu', '/menu?mesa=1',
  '/sede-norte', '/buscar?q=x', '/index',
]) {
  check(!('vercel-cdn-cache-control' in cabecerasDe(ruta)), `${ruta}: NO se cachea en el CDN`)
}

// c. Middleware: vista previa privada.
const mw = readFileSync(join(RAIZ, 'middleware.ts'), 'utf8')
check(/if \(esVistaPrevia\) \{[^}]*Cache-Control', 'private, no-store, max-age=0'/.test(mw), 'middleware: /vista-previa/* con private, no-store')

// d. La portada no depende de cookies ni de la sesión.
const pagina = readFileSync(join(RAIZ, 'app/[[...slug]]/page.tsx'), 'utf8')
const layout = readFileSync(join(RAIZ, 'app/layout.tsx'), 'utf8')
check(!/\bcookies\(\)/.test(pagina) && !/\bcookies\(\)/.test(layout), 'página y layout raíz no leen cookies()')
{
  const usos = [...pagina.matchAll(/await getAuthCustomer\(/g)].map((m) => m.index)
  const inicioMenu = pagina.indexOf("case 'menu': {")
  const finMenu = pagina.indexOf('case ', inicioMenu + 10)
  check(usos.length > 0 && usos.every((i) => i > inicioMenu && i < finMenu), 'getAuthCustomer solo en la carta (/menu), nunca en la portada')
}
check(!/draftMode\(\)/.test(pagina), 'la página no usa draftMode() (el borrador va por /vista-previa)')

if (fallos.length) {
  for (const f of fallos) console.error('✗ ' + f)
  console.error(`✗ verify-cache-portada: ${fallos.length} de ${total} fallaron`)
  process.exit(1)
}
console.log(`✓ verify-cache-portada: ${total} comprobaciones`)
