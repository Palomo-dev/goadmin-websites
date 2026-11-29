/**
 * verify-middleware-tiempos.mjs — el middleware de la tienda no se cuelga con la base lenta
 * (incidente 2026-11-28: pool de PostgREST saturado → 504 MIDDLEWARE_INVOCATION_TIMEOUT).
 *
 *   npm run verify:middleware-tiempos
 *
 * Sin red ni base: importa el middleware REAL con un `fetch` falso (PostgREST, Auth y la sonda).
 * Casos:
 *  1. Un fetch que nunca responde (ni atiende la señal): el middleware contesta en < 4 s, sin
 *     redirigir ni reescribir, con y sin cookie de sesión.
 *  2. Sin cookie `sb-*-auth-token` no se llama a Auth (getUser); con cookie, sí.
 *  3. Con la base sana, misma respuesta que el middleware ANTERIOR (HEAD de git) para: el 308 de un
 *     secundario al principal (electrogocolombia.store → tiendatecnofacil.store), el principal,
 *     /vista-previa/*, /api/*, /favicon.ico, /sitemap.xml, /robots.txt, POST y un subdominio.
 *  4. CacheResistente: sirve el valor viejo si la consulta falla, guarda el negativo 10–15 s, una
 *     sola consulta para peticiones simultáneas y descarta la entrada más vieja al llegar al tope.
 *  5. fetchConTiempo: corta a tiempo, respeta el presupuesto, nombra solo la tabla en el registro y
 *     evita los reintentos automáticos de postgrest-js (1 sola llamada por consulta fallida).
 *  6. protegerCarga (caché del servidor): una carga por clave y espera tras un fallo.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { register } from 'node:module'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
register(pathToFileURL(join(ROOT, 'scripts/verify-pasarelas-bold-mp.cargador.mjs')).href, import.meta.url, {
  data: { root: ROOT, stub: pathToFileURL(join(ROOT, 'scripts/verify-pasarelas-bold-mp.efectos.mjs')).href },
})
register(pathToFileURL(join(ROOT, 'scripts/verify-middleware-tiempos.ganchos.mjs')).href, import.meta.url)

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ref-prueba.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-falsa'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-falsa'

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

// Registros: se silencian y se guardan para revisar que no lleven datos sensibles.
const registros = []
console.warn = (...a) => registros.push(a.join(' '))
console.error = (...a) => registros.push(a.join(' '))

// ─── fetch falso ──────────────────────────────────────────────────────────
let modo = 'sano'
const llamadas = []
const DOMINIOS_358 = [
  { host: 'tiendatecnofacil.store', domain_type: 'custom_domain', status: 'verified', is_primary: true, is_active: true, updated_at: '2026-11-28T15:04:59Z', misconfigured: false, branch_id: null },
  { host: 'electrogocolombia.store', domain_type: 'custom_domain', status: 'verified', is_primary: false, is_active: true, updated_at: '2026-11-20T00:00:00Z', misconfigured: false, branch_id: null },
  { host: 'tuhogarcolombia.store', domain_type: 'custom_domain', status: 'verified', is_primary: false, is_active: true, updated_at: '2026-11-28T15:04:59Z', misconfigured: false, branch_id: null },
  { host: 'electrogo.goadmin.io', domain_type: 'system_subdomain', status: 'verified', is_primary: false, is_active: true, updated_at: '2026-11-01T00:00:00Z', misconfigured: false, branch_id: null },
]
function respuestaJson(filas, accept) {
  if ((accept || '').includes('vnd.pgrst.object')) {
    if (filas.length === 0) return new Response(JSON.stringify({ code: 'PGRST116', message: '0 rows' }), { status: 406, headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify(filas[0]), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response(JSON.stringify(filas), { status: 200, headers: { 'content-type': 'application/json' } })
}
function postgrestSano(url, accept) {
  const u = new URL(url)
  const tabla = u.pathname.replace('/rest/v1/', '')
  const p = u.searchParams
  if (tabla === 'organization_domains') {
    if (p.get('host')) {
      const host = p.get('host').replace(/^eq\./, '')
      const d = DOMINIOS_358.find((x) => x.host === host)
      return respuestaJson(d ? [{ organization_id: 358, branch_id: null }] : [], accept)
    }
    if (p.get('organization_id') === 'eq.358') return respuestaJson(DOMINIOS_358, accept)
    return respuestaJson([], accept)
  }
  if (tabla === 'organizations') {
    if (p.get('subdomain') === 'eq.electrogo') return respuestaJson([{ id: 358 }], accept)
    return respuestaJson([], accept)
  }
  if (tabla === 'branches') return respuestaJson([], accept)
  return respuestaJson([], accept)
}
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url ?? String(input)
  llamadas.push(url)
  if (modo === 'cuelga') return new Promise(() => {}) // nunca responde ni atiende la señal
  if (modo === 'red') throw new TypeError('fetch failed') // fallo de red inmediato
  if (url.includes('/auth/v1/user')) return new Response(JSON.stringify({ id: 'u1', aud: 'authenticated' }), { status: 200, headers: { 'content-type': 'application/json' } })
  if (url.includes('/robots.txt')) {
    const host = new URL(url).hostname
    return new Response('ok', { status: 200, headers: { 'x-custom-domain': host } })
  }
  const headers = new Headers(init.headers || (typeof input === 'object' ? input.headers : undefined))
  return postgrestSano(url, headers.get('accept'))
}

const { NextRequest } = await import('next/server.js')
// Cookie de sesión con formato válido (base64url de la sesión), como la que deja @supabase/ssr.
const SESION = 'base64-' + Buffer.from(JSON.stringify({
  access_token: 'token-de-prueba', refresh_token: 'refresco-de-prueba', token_type: 'bearer',
  expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', aud: 'authenticated' },
})).toString('base64url')
const peticion = (url, { metodo = 'GET', cookie } = {}) => {
  const u = new URL(url)
  const headers = { host: u.host }
  if (cookie) headers.cookie = cookie
  return new NextRequest(url, { method: metodo, headers })
}
const firma = (r) => ({
  status: r.status,
  location: r.headers.get('location'),
  rewrite: r.headers.get('x-middleware-rewrite'),
  next: r.headers.get('x-middleware-next'),
  customDomain: r.headers.get('x-custom-domain'),
  subdomain: r.headers.get('x-subdomain'),
  robots: r.headers.get('x-robots-tag'),
  cache: r.headers.get('cache-control'),
})

// Middleware anterior (HEAD de git) en una carpeta temporal dentro del repo (el cargador solo
// transpila archivos del repo). Se borra al terminar.
const TMP = join(ROOT, '.verify-mw-tmp')
rmSync(TMP, { recursive: true, force: true })
mkdirSync(join(TMP, 'lib/site'), { recursive: true })
const git = (ruta) => execFileSync('git', ['show', `HEAD:${ruta}`], { cwd: ROOT, encoding: 'utf8' })
let anterior = null
try {
  writeFileSync(join(TMP, 'middleware.ts'), git('middleware.ts').replace("'@/lib/site/redireccionPrincipal'", "'./lib/site/redireccionPrincipal'"))
  writeFileSync(join(TMP, 'lib/site/redireccionPrincipal.ts'), git('lib/site/redireccionPrincipal.ts').replace("from './urlPublicaOrg'", "from '@/lib/site/urlPublicaOrg'"))
  anterior = await import(pathToFileURL(join(TMP, 'middleware.ts')).href)
  // Copia del middleware NUEVO con sus cachés vacías (las del caso 1 guardaron negativos a propósito).
  writeFileSync(join(TMP, 'middleware-nuevo.ts'), readFileSync(join(ROOT, 'middleware.ts'), 'utf8'))
} catch (e) {
  problemas.push(`no se pudo cargar el middleware anterior: ${e.message}`)
}
const nuevo = await import('../middleware.ts')

try {
  // ─── 1. Base que nunca responde ─────────────────────────────────────────
  modo = 'cuelga'
  for (const [nombre, req] of [
    ['secundario sin cookie', () => peticion('https://electrogocolombia.store/productos/1')],
    ['principal con cookie', () => peticion('https://tiendatecnofacil.store/', { cookie: `sb-ref-prueba-auth-token=${SESION}` })],
    ['sede por ruta', () => peticion('https://tiendatecnofacil.store/sede-norte/checkout')],
    ['dominio de 3 etiquetas (sede)', () => peticion('https://hotel.ejemplo.store/')],
  ]) {
    const t0 = Date.now()
    const r = await nuevo.middleware(req())
    const ms = Date.now() - t0
    check(ms < 4000, `1 ${nombre}: el middleware tardó ${ms} ms con la base colgada (máx. 4000)`)
    check(r.status !== 308 && !r.headers.get('location'), `1 ${nombre}: redirigió con la base colgada`)
    check(!r.headers.get('x-middleware-rewrite'), `1 ${nombre}: reescribió la sede con la base colgada`)
  }
  // Segunda vuelta: el negativo guardado evita volver a colgarse (responde casi al instante).
  {
    const antes = llamadas.length
    const t0 = Date.now()
    await nuevo.middleware(peticion('https://electrogocolombia.store/productos/1'))
    check(Date.now() - t0 < 200, '1: con el negativo guardado, la segunda petición volvió a esperar a la base')
    check(llamadas.length === antes, '1: con el negativo guardado, la segunda petición volvió a consultar la base')
  }
  check(registros.some((l) => /\[middleware\] timeout supabase organization_domains \d+/.test(l)), '1: no se registró «[middleware] timeout supabase organization_domains <ms>»')
  check(!registros.some((l) => l.includes('service-falsa') || l.includes('token-de-prueba') || l.includes('host=eq.')), '1: un registro lleva datos sensibles (clave, cookie o consulta)')

  // Fallo de red inmediato: UNA llamada por consulta (sin los 3 reintentos de postgrest-js).
  modo = 'red'
  llamadas.length = 0
  {
    const t0 = Date.now()
    await nuevo.middleware(peticion('https://red-caida.store/productos/1'))
    const consultas = llamadas.filter((u) => u.includes('/rest/v1/organization_domains')).length
    check(consultas === 1, `1: con un fallo de red, organization_domains se pidió ${consultas} veces (reintentos)`)
    check(Date.now() - t0 < 500, `1: con un fallo de red el middleware tardó ${Date.now() - t0} ms (esperas de reintento)`)
  }

  // ─── 2. getUser solo con cookie ─────────────────────────────────────────
  modo = 'sano'
  llamadas.length = 0
  await nuevo.middleware(peticion('https://otra-tienda.store/'))
  check(!llamadas.some((u) => u.includes('/auth/v1/')), '2a: sin cookie de sesión se llamó a Auth (getUser)')
  llamadas.length = 0
  await nuevo.middleware(peticion('https://otra-tienda.store/', { cookie: `sb-ref-prueba-auth-token=${SESION}` }))
  check(llamadas.some((u) => u.includes('/auth/v1/user')) || llamadas.some((u) => u.includes('/auth/v1/')), '2b: con cookie de sesión no se llamó a Auth (getUser)')
  check(nuevo && typeof nuevo.middleware === 'function', '2c: el middleware no exporta `middleware`')
  const { traeCookieSesion } = await import('../lib/middleware/tiempos.ts')
  check(traeCookieSesion(['sb-abc-auth-token']) && traeCookieSesion(['sb-abc-auth-token.0']) && !traeCookieSesion(['sb-abc-auth-token-code-verifier']) && !traeCookieSesion(['otra']), '2d: la detección de la cookie de sesión falla')

  // ─── 3. Base sana: igual que el middleware anterior ─────────────────────
  if (anterior) {
    const fresco = await import(pathToFileURL(join(TMP, 'middleware-nuevo.ts')).href)
    const urls = [
      ['https://electrogocolombia.store/productos/1?x=1', {}],
      ['https://www.electrogocolombia.store/', {}],
      ['https://tuhogarcolombia.store/', {}],
      ['https://tiendatecnofacil.store/', {}],
      ['https://tiendatecnofacil.store/carrito', {}],
      ['https://tiendatecnofacil.store/vista-previa/abc.def', {}],
      ['https://electrogocolombia.store/vista-previa/abc.def', {}],
      ['https://electrogocolombia.store/api/products', {}],
      ['https://tiendatecnofacil.store/api/products', {}],
      ['https://tiendatecnofacil.store/favicon.ico', {}],
      ['https://electrogocolombia.store/favicon.ico', {}],
      ['https://tiendatecnofacil.store/sitemap.xml', {}],
      ['https://tiendatecnofacil.store/robots.txt', {}],
      ['https://electrogocolombia.store/robots.txt', {}],
      ['https://electrogocolombia.store/checkout', { metodo: 'POST' }],
      ['https://electrogo.goadmin.io/productos/2', {}],
      ['https://otra-tienda.store/', {}],
      ['https://tiendatecnofacil.store/mi-cuenta/favoritos', {}],
      ['https://tiendatecnofacil.store/_next/static/a.js', {}],
    ]
    for (const [url, o] of urls) {
      const a = firma(await anterior.middleware(peticion(url, o)))
      const n = firma(await fresco.middleware(peticion(url, o)))
      check(JSON.stringify(a) === JSON.stringify(n), `3 ${o.metodo || 'GET'} ${url}: cambió la respuesta\n     antes:   ${JSON.stringify(a)}\n     después: ${JSON.stringify(n)}`)
    }
    const r308 = firma(await fresco.middleware(peticion('https://electrogocolombia.store/productos/1?x=1')))
    check(r308.status === 308 && r308.location === 'https://tiendatecnofacil.store/productos/1?x=1', `3: el 308 de electrogocolombia.store no va a tiendatecnofacil.store (${JSON.stringify(r308)})`)
  }

  // ─── 4. CacheResistente ─────────────────────────────────────────────────
  const { CacheResistente, FALLO } = await import('../lib/middleware/cacheResistente.ts')
  let reloj = 1_000_000
  const c = new CacheResistente({ nombre: 'prueba', ttlMs: 1000, ttlNegativoMs: 12_000, max: 3, ahora: () => reloj })
  let consultas = 0
  check((await c.obtener('a', async () => { consultas++; return 'bueno' })) === 'bueno', '4a: no guarda el valor bueno')
  reloj += 2000 // vencido
  check((await c.obtener('a', async () => { consultas++; return FALLO })) === 'bueno', '4b: con la consulta fallida no sirve el valor viejo')
  check((await c.obtener('a', async () => { consultas++; return 'nuevo' })) === 'bueno' && consultas === 2, '4c: tras servir el viejo vuelve a consultar antes de 10–15 s')
  check((await c.obtener('b', async () => { consultas++; throw new Error('x') })) === null, '4d: sin valor bueno no devuelve null')
  check((await c.obtener('b', async () => { consultas++; return 'b' })) === null && consultas === 3, '4e: el negativo no se guardó')
  reloj += 12_001
  check((await c.obtener('b', async () => { consultas++; return 'b' })) === 'b', '4f: el negativo dura más de 12 s')
  let simultaneas = 0
  reloj += 5000
  const varias = await Promise.all([1, 2, 3, 4].map(() => c.obtener('z', async () => { simultaneas++; await new Promise((r) => setTimeout(r, 20)); return 'z' })))
  check(simultaneas === 1 && varias.every((v) => v === 'z'), `4g: peticiones simultáneas consultaron ${simultaneas} veces`)
  check((await c.obtener('nulo', async () => null)) === null && c.vigente('nulo') === null, '4h: un null legítimo no se guarda como valor')
  c.vaciar()
  for (const k of ['k1', 'k2', 'k3', 'k4']) await c.obtener(k, async () => k)
  check(c.tamano === 3 && c.vigente('k1') === undefined && c.vigente('k4') === 'k4', '4i: al llegar al tope no descarta la más vieja (o vacía todo)')
  check(registros.some((l) => l === '[middleware] stale prueba'), '4j: no registra «[middleware] stale <caché>»')

  // ─── 5. fetchConTiempo ──────────────────────────────────────────────────
  const ft = await import('../lib/supabase/fetchConTiempo.ts')
  const nunca = () => new Promise(() => {})
  {
    const f = ft.crearFetchConTiempo({ ms: 100, origen: 'prueba', fetchBase: nunca })
    const t0 = Date.now()
    let err = null
    try { await f('https://ref.supabase.co/rest/v1/branches?select=id&slug=eq.secreto') } catch (e) { err = e }
    check(err && err.name === 'AbortError' && Date.now() - t0 < 400, '5a: no corta a tiempo un fetch que nunca responde')
    check(registros.some((l) => l === '[prueba] timeout supabase branches 100'), '5b: el registro no es «[prueba] timeout supabase branches 100»')
    check(!registros.some((l) => l.includes('secreto')), '5c: el registro lleva la consulta')
  }
  {
    const presupuesto = ft.crearPresupuesto(150)
    const f = ft.crearFetchConTiempo({ ms: 1000, origen: 'prueba', presupuesto, fetchBase: nunca })
    const t0 = Date.now()
    await f('https://ref.supabase.co/rest/v1/a').catch(() => {})
    await f('https://ref.supabase.co/rest/v1/b').catch(() => {})
    check(Date.now() - t0 < 400, '5d: dos consultas pasaron del presupuesto compartido')
  }
  check(ft.recursoDeUrl('https://x.supabase.co/rest/v1/rpc/fn_tienda_ventas_web_por_producto') === 'rpc/fn_tienda_ventas_web_por_producto' && ft.recursoDeUrl('https://x.supabase.co/auth/v1/user') === 'auth/user', '5e: nombre del recurso')
  check((await ft.conTope(nunca(), 50, 'tiempo')) === 'tiempo', '5f: conTope no corta')

  // ─── 6. protegerCarga ───────────────────────────────────────────────────
  const cacheMod = await import('../lib/supabase/cache.ts')
  cacheMod._reiniciarProteccion()
  let cargas = 0
  const lenta = () => new Promise((r) => setTimeout(() => { cargas++; r('ok') }, 20))
  const rs = await Promise.all([1, 2, 3].map(() => cacheMod.protegerCarga('p', [1], lenta)))
  check(cargas === 1 && rs.every((x) => x === 'ok'), `6a: cargas simultáneas: ${cargas}`)
  let t = 0
  await cacheMod.protegerCarga('q', [1], async () => { throw new Error('base') }, () => t).catch(() => {})
  let llamada = false
  const enEspera = await cacheMod.protegerCarga('q', [1], async () => { llamada = true; return 1 }, () => t + 5000).catch((e) => e)
  check(!llamada && enEspera instanceof cacheMod.CargaEnEspera, '6b: tras un fallo vuelve a consultar antes de 10 s')
  const luego = await cacheMod.protegerCarga('q', [1], async () => 2, () => t + 10_001)
  check(luego === 2, '6c: pasada la espera no vuelve a consultar')
  const recorte = await import('../lib/products/descripcionListado.ts')
  const larga = '<p>' + 'a'.repeat(900) + '</p>'
  const corta = recorte.recortarDescripcion(larga)
  check(typeof corta === 'string' && corta.length <= recorte.MAX_DESCRIPCION_LISTADO + 1 && !corta.includes('<'), '6d: la descripción del listado no se recorta a texto plano')
  check(recorte.recortarDescripcion('corta <b>x</b>') === 'corta <b>x</b>', '6e: una descripción corta cambió')
} finally {
  rmSync(TMP, { recursive: true, force: true })
}

if (problemas.length) {
  process.stdout.write(`✗ verify:middleware-tiempos — ${problemas.length} de ${casos} casos fallan:\n  - ${problemas.join('\n  - ')}\n`)
  process.exit(1)
}
process.stdout.write(`✓ verify:middleware-tiempos — ${casos} casos OK\n`)
process.exit(0)
