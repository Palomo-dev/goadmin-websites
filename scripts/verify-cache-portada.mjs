/**
 * verify-cache-portada.mjs — caché de la portada publicada en el CDN de Vercel (30–60 s por tienda)
 * y lo que NUNCA se cachea (host sin tienda, borrador, ?preview=1, /vista-previa/*, el resto de rutas).
 *
 *   npm run verify:cache-portada
 *
 * La caché de 30 s de una tienda la pone next.config.js en `/`. El middleware no puede
 * encargarse de esa cabecera: el CDN no la aplica a la respuesta dinámica de Next. Un host
 * sin tienda no se cachea: el middleware reescribe a una Function 404 con no-store.
 * Este script lee las fuentes:
 *  a. La directiva de una tienda conocida es 30 s + 30 s SWR (a lo sumo 60 s de copia vieja),
 *     con stale-if-error, sin private/no-store/no-cache.
 *  b. Un host sin tienda lleva no-store. Un fallo de la base no se trata como «sin tienda».
 *  c. `?preview=1`, /vista-previa/*, y cualquier ruta que no sea `/`, no reciben esa cabecera.
 *  d. next.config.js pone Vercel-CDN-Cache-Control en `/` (sin ?preview=) con el mismo valor
 *     que CACHE_PORTADA: el middleware no basta para que el CDN guarde la portada dinámica.
 *  e. La portada no lee cookies ni la sesión; el catch-all responde 404 real si no hay tienda
 *     (`notFound()`), no un 200 con «Sitio no encontrado». El middleware reescribe `/` de un
 *     host sin tienda a la Function que responde 404 con no-store (gana a next.config.js).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const requerir = createRequire(join(RAIZ, 'package.json'))
const config = requerir(join(RAIZ, 'next.config.js'))
const leer = (rel) => readFileSync(join(RAIZ, rel), 'utf8')

const fallos = []
let total = 0
const check = (c, m) => { total++; if (!c) fallos.push(m) }

const constantes = leer('lib/site/cachePortada.ts')
const mw = leer('middleware.ts')
const pagina = leer('app/[[...slug]]/page.tsx')
const layout = leer('app/layout.tsx')
const consultas = leer('lib/supabase/queries.ts')

function directivas(valor) {
  const d = {}
  for (const parte of String(valor).split(',')) {
    const [k, v] = parte.trim().toLowerCase().split('=')
    if (k) d[k] = v === undefined ? true : Number(v)
  }
  return d
}

const matchCache = constantes.match(/export const CACHE_PORTADA = '([^']+)'/)
check(!!matchCache, 'cachePortada.ts exporta CACHE_PORTADA')
const cachePortada = matchCache ? matchCache[1] : ''
if (matchCache) {
  const d = directivas(cachePortada)
  const fresca = d['max-age'] ?? d['s-maxage']
  check(fresca >= 30 && fresca <= 60, `CACHE_PORTADA: frescura entre 30 y 60 s (${fresca})`)
  check(fresca + (d['stale-while-revalidate'] || 0) <= 60, `CACHE_PORTADA: a lo sumo 60 s de copia vieja (${cachePortada})`)
  check((d['stale-if-error'] || 0) >= 300, `CACHE_PORTADA: stale-if-error de al menos 5 min (${cachePortada})`)
  check(!d.private && !d['no-store'] && !d['no-cache'], 'CACHE_PORTADA: sin private/no-store/no-cache')
}
check(/export const CACHE_PORTADA_NO_GUARDAR = 'no-store'/.test(constantes), 'host sin tienda: no-store')
check(/export const CABECERA_CACHE_PORTADA = 'Vercel-CDN-Cache-Control'/.test(constantes), 'cabecera Vercel-CDN-Cache-Control')

// El middleware reescribe la portada de un host sin tienda; no pone la caché de 30 s.
check(/from '@\/lib\/site\/cachePortada'/.test(mw), 'middleware importa cachePortada')
check(/url\.pathname === '\/'/.test(mw) && /!url\.searchParams\.has\('preview'\)/.test(mw), 'middleware: solo `/` sin ?preview=')
check(/datos !== null && datos\.existe === false/.test(mw), 'middleware: no-store solo si el host no tiene tienda (no si la base falló)')
check(/destino\.pathname = RUTA_SITIO_NO_ENCONTRADO/.test(mw), 'middleware: host sin tienda reescribe a la Function 404')
check(/reescrita\.headers\.set\(\s*CABECERA_CACHE_PORTADA,\s*CACHE_PORTADA_NO_GUARDAR/.test(mw), 'middleware: la reescritura lleva no-store')
check(!/sinTienda \? CACHE_PORTADA_NO_GUARDAR : CACHE_PORTADA/.test(mw), 'middleware: ya no pone la caché de 30 s (eso va en next.config.js)')
check(/existe: organizationId !== null/.test(mw), 'middleware: existe distingue org encontrada de lista de dominios vacía')
check(/export const RUTA_SITIO_NO_ENCONTRADO = '\/api\/sitio-no-encontrado'/.test(constantes), 'cachePortada.ts exporta la ruta interna 404')

// Vista previa sigue privada.
check(/if \(esVistaPrevia\) \{[^}]*Cache-Control', 'private, no-store, max-age=0'/.test(mw), 'middleware: /vista-previa/* con private, no-store')

// d. next.config pone la caché de 30 s en `/` sin ?preview=, con el mismo valor que CACHE_PORTADA.
const reglas = typeof config.headers === 'function' ? await config.headers() : []
const reglasDe = (ruta) => (reglas || []).filter((regla) => {
  const fuente = String(regla.source || '')
  return fuente === ruta
})
const valorPortada = (ruta, preview) => {
  for (const regla of reglasDe(ruta)) {
    const missing = (regla.missing || []).some((c) => c.type === 'query' && c.key === 'preview')
    if (preview && missing) continue
    if (!preview && (regla.has || []).some((c) => c.type === 'query' && c.key === 'preview')) continue
    const h = (regla.headers || []).find((x) => String(x.key).toLowerCase() === 'vercel-cdn-cache-control')
    if (h) return h.value
  }
  return null
}
check(valorPortada('/', false) === cachePortada, `next.config.js pone en \`/\` el mismo CACHE_PORTADA (${cachePortada})`)
check(valorPortada('/', true) !== cachePortada && !valorPortada('/', true), 'next.config.js: ?preview=1 no lleva la caché de 30 s')
check(!(reglas || []).some((regla) => String(regla.source) !== '/' && (regla.headers || []).some((h) => String(h.key).toLowerCase() === 'vercel-cdn-cache-control')), 'next.config.js no pone Vercel-CDN-Cache-Control fuera de `/`')

// Function 404 con no-store (gana a next.config.js).
const ruta404 = leer('app/api/sitio-no-encontrado/route.ts')
check(/status:\s*404/.test(ruta404) && /CABECERA_CACHE_PORTADA/.test(ruta404) && /CACHE_PORTADA_NO_GUARDAR/.test(ruta404), 'Function sitio-no-encontrado: 404 con no-store')
check(/<title>Sitio no encontrado<\/title>/.test(ruta404), 'Function sitio-no-encontrado: título Sitio no encontrado')

// e. La portada no depende de cookies ni de la sesión.
check(!/\bcookies\(\)/.test(pagina) && !/\bcookies\(\)/.test(layout), 'página y layout raíz no leen cookies()')
{
  const usos = [...pagina.matchAll(/await getAuthCustomer\(/g)].map((m) => m.index)
  const inicioMenu = pagina.indexOf("case 'menu': {")
  const finMenu = pagina.indexOf('case ', inicioMenu + 10)
  check(usos.length > 0 && usos.every((i) => i > inicioMenu && i < finMenu), 'getAuthCustomer solo en la carta (/menu), nunca en la portada')
}
check(!/draftMode\(\)/.test(pagina), 'la página no usa draftMode() (el borrador va por /vista-previa)')

// Host sin tienda: 404 real, no un 200 cacheable.
check(/if \(!ctx\) \{\s*notFound\(\)/.test(pagina) && !/return <NotFoundPage \/>/.test(pagina), 'catch-all: sin tienda llama notFound(), no un 200 con NotFoundPage')

// Fallo de la base al resolver el host: se lanza, no se cachea como «no existe».
check(/function esErrorConsultaSinFilas/.test(consultas), 'queries: distingue «sin filas» de un fallo de la base')
const custom = consultas.slice(consultas.indexOf('async function getOrganizationByCustomDomainUncached'))
const customOrg = custom.slice(0, custom.indexOf('export const getOrganizationByHost'))
check(/if \(domainError && !esErrorConsultaSinFilas\(domainError\)\) throw domainError/.test(customOrg), 'dominio propio: error de la base se lanza')
check(/if \(error\) throw error/.test(customOrg) && /if \(!data \|\| data\.length === 0\) return null/.test(customOrg), 'dominio propio: error al leer la org se lanza, no se devuelve null')

const sub = consultas.slice(consultas.indexOf('async function getOrganizationBySubdomainUncached'), consultas.indexOf('async function getOrganizationByCustomDomainUncached'))
check(/if \(domainError && !esErrorConsultaSinFilas\(domainError\)\) throw domainError/.test(sub), 'subdominio: error al leer organization_domains se lanza')
check(/if \(error\) throw error/.test(sub), 'subdominio: error al leer la org del dominio se lanza')

if (fallos.length) {
  for (const f of fallos) console.error('✗ ' + f)
  console.error(`✗ verify-cache-portada: ${fallos.length} de ${total} fallaron`)
  process.exit(1)
}
console.log(`✓ verify-cache-portada: ${total} comprobaciones`)
