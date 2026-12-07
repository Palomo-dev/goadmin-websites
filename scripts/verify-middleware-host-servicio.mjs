/**
 * verify-middleware-host-servicio.mjs — «Sitio no encontrado» falso en la portada
 * (incidente 2026-12-06 19:15–19:21 COT, org 358: tiendatecnofacil.store, electrogocolombia.store,
 * electrogo.goadmin.io).
 *
 *   npm run verify:middleware-host-servicio
 *
 * Causa: las consultas de host/dominio/sede del middleware salían por el cliente CON cookies. Con un
 * visitante logueado llegaban a PostgREST con `apikey` de servicio pero `Authorization` = JWT del
 * visitante (rol authenticated): aplicaba el RLS (organization_domains solo la ven los miembros de
 * su organización) y respondía `[]` con 200 → «el host no existe», guardado 5 min y reescrito a
 * /api/sitio-no-encontrado para todos.
 *
 * Sin red ni base: importa el middleware REAL con un `fetch` falso que aplica ese RLS (si el
 * Authorization de una consulta a organization_domains / organizations / branches no es la clave de
 * servicio, responde `[]`). El reloj (Date.now) se adelanta a mano para probar las vigencias.
 * Casos:
 *  1. Visitante con sesión (JWT authenticated): la portada NO da 404, ninguna consulta de host lleva
 *     su JWT (todas con la clave de servicio) y Auth (getUser) sigue por el cliente con cookies.
 *  2. Un vacío pasajero con la clave de servicio se confirma con una 2.ª consulta y no da 404.
 *  3. Un host que de verdad no existe sigue dando 404 (2 consultas), el «no existe» solo se guarda
 *     unos segundos y se reconsulta (la tienda recién creada aparece sin esperar 5 min).
 *  4. Un «sí existe» en caché no se reemplaza por un vacío pasajero; si el host se borró de verdad,
 *     la 2.ª consulta lo confirma y entonces sí hay 404.
 *  5. Errores, red caída y base colgada: se sigue sirviendo el valor anterior; sin valor anterior se
 *     deja pasar (sin 404) y no se guarda como «no existe».
 *  6. Sin SUPABASE_SERVICE_ROLE_KEY: no se reescribe a «no encontrado», no se consulta con la anon
 *     ni con la sesión, y se registra el error (fail open).
 *  7. CacheResistente.ttlPorValor.
 */
import { join, dirname } from 'node:path'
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
const CLAVE_SERVICIO = 'service-falsa'

// Reloj adelantable (debe ir ANTES de importar el middleware: las cachés toman Date.now al crearse).
const relojReal = Date.now.bind(Date)
let desfase = 0
Date.now = () => relojReal() + desfase
const avanzar = (ms) => { desfase += ms }

const problemas = []
let casos = 0
const check = (cond, msg) => { casos++; if (!cond) problemas.push(msg) }

const registros = []
console.warn = (...a) => registros.push(a.join(' '))
console.error = (...a) => registros.push(a.join(' '))

// ─── fetch falso con RLS ────────────────────────────────────────────────
let modo = 'sano' // 'sano' | 'red' | 'cuelga'
const consultas = [] // { tabla, host, auth }
const llamadasAuth = []
const dominios = new Map([ // host → { org, branch_id }
  ['tiendatecnofacil.store', { org: 358, branch: null }],
  ['electrogocolombia.store', { org: 358, branch: null }],
  ['tuhogarcolombia.store', { org: 358, branch: null }],
  ['recuperado.store', { org: 358, branch: null }],
  ['nueva-tienda.store', null], // aún no existe: se crea durante la prueba
])
const DOMINIOS_358 = [
  { host: 'tiendatecnofacil.store', domain_type: 'custom_domain', status: 'verified', is_primary: true, is_active: true, updated_at: '2026-11-28T15:04:59Z', misconfigured: false, branch_id: null },
  { host: 'electrogocolombia.store', domain_type: 'custom_domain', status: 'verified', is_primary: false, is_active: true, updated_at: '2026-11-20T00:00:00Z', misconfigured: false, branch_id: null },
  { host: 'tuhogarcolombia.store', domain_type: 'custom_domain', status: 'verified', is_primary: false, is_active: true, updated_at: '2026-11-28T15:04:59Z', misconfigured: false, branch_id: null },
  { host: 'electrogo.goadmin.io', domain_type: 'system_subdomain', status: 'verified', is_primary: false, is_active: true, updated_at: '2026-11-01T00:00:00Z', misconfigured: false, branch_id: null },
]
const vaciosPasajeros = new Map() // host → cuántas consultas (aun con la clave de servicio) vienen vacías
const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
function filas(filasDeLaTabla, accept) {
  if ((accept || '').includes('vnd.pgrst.object')) {
    return filasDeLaTabla.length === 0 ? json({ code: 'PGRST116', message: '0 rows' }, 406) : json(filasDeLaTabla[0])
  }
  return json(filasDeLaTabla)
}
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url ?? String(input)
  const headers = new Headers(init.headers || (typeof input === 'object' ? input.headers : undefined))
  const auth = (headers.get('authorization') || '').replace(/^Bearer /, '')
  if (modo !== 'sano' && url.includes('/rest/v1/')) {
    // Se anota el intento aunque la base no responda (para contar reintentos).
    const q = new URL(url)
    consultas.push({ tabla: q.pathname.replace('/rest/v1/', ''), host: (q.searchParams.get('host') || '').replace(/^eq\./, '') || null, auth })
  }
  if (modo === 'cuelga') return new Promise(() => {})
  if (modo === 'red') throw new TypeError('fetch failed')
  if (url.includes('/auth/v1/user')) {
    llamadasAuth.push(auth)
    return json({ id: 'u1', aud: 'authenticated' })
  }
  if (url.includes('/robots.txt')) return new Response('ok', { status: 200, headers: { 'x-custom-domain': new URL(url).hostname } })
  const u = new URL(url)
  const tabla = u.pathname.replace('/rest/v1/', '')
  const p = u.searchParams
  const host = (p.get('host') || '').replace(/^eq\./, '') || null
  consultas.push({ tabla, host, auth })
  const accept = headers.get('accept')
  // RLS: solo la clave de servicio ve estas tablas; un visitante (JWT authenticated) recibe [] con 200.
  if (['organization_domains', 'organizations', 'branches'].includes(tabla) && auth !== CLAVE_SERVICIO) return filas([], accept)
  if (tabla === 'organization_domains') {
    if (host) {
      const pendientes = vaciosPasajeros.get(host) || 0
      if (pendientes > 0) { vaciosPasajeros.set(host, pendientes - 1); return filas([], accept) }
      const d = dominios.get(host)
      return filas(d ? [{ organization_id: d.org, branch_id: d.branch }] : [], accept)
    }
    if (p.get('organization_id') === 'eq.358') return filas(DOMINIOS_358, accept)
    return filas([], accept)
  }
  if (tabla === 'organizations') return filas(p.get('subdomain') === 'eq.electrogo' ? [{ id: 358 }] : [], accept)
  return filas([], accept)
}

const { NextRequest } = await import('next/server.js')
const mw = await import('../middleware.ts')
const SESION = 'base64-' + Buffer.from(JSON.stringify({
  access_token: 'token-de-prueba', refresh_token: 'refresco-de-prueba', token_type: 'bearer',
  expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', aud: 'authenticated' },
})).toString('base64url')
const COOKIE = `sb-ref-prueba-auth-token=${SESION}`
const pedir = (url, { cookie } = {}) => {
  const u = new URL(url)
  const headers = { host: u.host }
  if (cookie) headers.cookie = cookie
  return mw.middleware(new NextRequest(url, { method: 'GET', headers }))
}
const esNoEncontrado = (r) => (r.headers.get('x-middleware-rewrite') || '').includes('/api/sitio-no-encontrado')
const consultasDeHost = (host) => consultas.filter((c) => c.tabla === 'organization_domains' && c.host === host).length
const MIN = 60_000

// ─── 1. Visitante con sesión: sin 404 y sin su JWT en las consultas de host ──────────
{
  consultas.length = 0
  llamadasAuth.length = 0
  for (const host of ['tiendatecnofacil.store', 'electrogocolombia.store', 'electrogo.goadmin.io']) {
    const r = await pedir(`https://${host}/`, { cookie: COOKIE })
    check(!esNoEncontrado(r), `1 ${host} con sesión: la portada se reescribió a «sitio no encontrado»`)
    if (host === 'tiendatecnofacil.store') check(r.headers.get('x-custom-domain') === host && !r.headers.get('location'), `1 ${host} con sesión: no resolvió la tienda (x-custom-domain=${r.headers.get('x-custom-domain')})`)
    else check(r.status === 308 && (r.headers.get('location') || '').includes('tiendatecnofacil.store'), `1 ${host} con sesión: no redirigió al principal (status ${r.status})`)
  }
  const deHost = consultas.filter((c) => ['organization_domains', 'organizations', 'branches'].includes(c.tabla))
  check(deHost.length > 0, '1: no hubo consultas de host')
  check(deHost.every((c) => c.auth === CLAVE_SERVICIO), `1: alguna consulta de host no usó la clave de servicio: ${[...new Set(deHost.filter((c) => c.auth !== CLAVE_SERVICIO).map((c) => c.tabla))].join(',')}`)
  check(!consultas.some((c) => c.auth === 'token-de-prueba'), '1: una consulta salió con el JWT del visitante')
  check(llamadasAuth.length === 3 && llamadasAuth.every((a) => a === 'token-de-prueba'), `1: getUser debe seguir por el cliente con cookies (llamadas a Auth: ${llamadasAuth.length})`)
  // Sin sesión después: sale de la caché (el vacío por RLS no se guardó como «no existe»).
  const antes = consultas.length
  const r = await pedir('https://tiendatecnofacil.store/')
  check(!esNoEncontrado(r) && r.headers.get('x-custom-domain') === 'tiendatecnofacil.store', '1: sin sesión, la tienda no se resolvió')
  check(consultas.length === antes, '1: sin sesión se volvió a consultar (debía salir de la caché)')
}

// ─── 2. Vacío pasajero con la clave de servicio: se confirma y no da 404 ─────────────
{
  consultas.length = 0
  vaciosPasajeros.set('tuhogarcolombia.store', 1)
  const r = await pedir('https://tuhogarcolombia.store/')
  check(!esNoEncontrado(r), '2: un vacío pasajero dio «sitio no encontrado»')
  check(r.status === 308 || r.headers.get('x-custom-domain') === 'tuhogarcolombia.store', `2: no resolvió el host tras el vacío pasajero (status ${r.status})`)
  check(consultasDeHost('tuhogarcolombia.store') === 2, `2: debía repetir la consulta una vez (consultas: ${consultasDeHost('tuhogarcolombia.store')})`)
}

// ─── 3. Host que de verdad no existe: 404, «no existe» corto y se reconsulta ─────────
{
  consultas.length = 0
  const url = 'https://nueva-tienda.store/'
  let r = await pedir(url)
  check(esNoEncontrado(r), '3: un host inexistente debía dar «sitio no encontrado»')
  check(consultasDeHost('nueva-tienda.store') === 2, `3: antes del 404 se confirma con una 2.ª consulta (consultas: ${consultasDeHost('nueva-tienda.store')})`)
  r = await pedir(url)
  check(esNoEncontrado(r) && consultasDeHost('nueva-tienda.store') === 2, '3: dentro de la vigencia corta no debía volver a consultar')
  avanzar(25_000) // > 20 s, ≪ 5 min
  r = await pedir(url)
  check(esNoEncontrado(r) && consultasDeHost('nueva-tienda.store') === 4, `3: pasados 25 s debía reconsultar (consultas: ${consultasDeHost('nueva-tienda.store')})`)
  dominios.set('nueva-tienda.store', { org: 358, branch: null }) // el cliente acaba de conectar el dominio
  avanzar(25_000)
  r = await pedir(url)
  check(!esNoEncontrado(r) && (r.headers.get('x-custom-domain') === 'nueva-tienda.store' || r.status === 308), `3: la tienda recién creada debía aparecer sin esperar 5 min (status ${r.status})`)
  // Un subdominio del sistema inexistente también: 404.
  r = await pedir('https://no-existe-nunca.goadmin.io/')
  check(esNoEncontrado(r), '3: un subdominio inexistente debía dar «sitio no encontrado»')
}

// ─── 4. «Sí existe» en caché frente a un vacío pasajero y a un borrado real ─────────
{
  const host = 'tiendatecnofacil.store'
  const url = `https://${host}/`
  avanzar(6 * MIN) // vence el «sí existe» de 5 min
  consultas.length = 0
  vaciosPasajeros.set(host, 1)
  let r = await pedir(url)
  check(!esNoEncontrado(r) && r.headers.get('x-custom-domain') === host, '4: un vacío pasajero reemplazó al «sí existe»')
  check(consultasDeHost(host) === 2, `4: debía confirmar con una 2.ª consulta (consultas: ${consultasDeHost(host)})`)
  // Error al revalidar: se sigue sirviendo el valor bueno anterior.
  avanzar(6 * MIN)
  modo = 'red'
  r = await pedir(url)
  check(!esNoEncontrado(r) && r.headers.get('x-custom-domain') === host, '4: con la red caída debía seguir sirviendo el valor anterior')
  // Base colgada al revalidar: también.
  modo = 'sano'
  avanzar(13_000)
  modo = 'cuelga'
  const t0 = relojReal()
  r = await pedir(url)
  check(relojReal() - t0 < 4000, `4: con la base colgada tardó ${relojReal() - t0} ms`)
  check(!esNoEncontrado(r) && r.headers.get('x-custom-domain') === host, '4: con la base colgada debía seguir sirviendo el valor anterior')
  modo = 'sano'
  // Borrado de verdad: la 2.ª consulta lo confirma y entonces sí 404.
  const antes = dominios.get(host)
  avanzar(6 * MIN)
  dominios.delete(host)
  consultas.length = 0
  r = await pedir(url)
  check(esNoEncontrado(r), '4: un dominio borrado de verdad debía acabar en «sitio no encontrado»')
  check(consultasDeHost(host) === 2, `4: el borrado se confirma con 2 consultas (consultas: ${consultasDeHost(host)})`)
  dominios.set(host, antes)
  avanzar(25_000)
  r = await pedir(url)
  check(!esNoEncontrado(r) && r.headers.get('x-custom-domain') === host, '4: al volver el dominio debía resolverse pasados 25 s')
}

// ─── 5. Sin valor anterior: errores y base caída no dan 404 ni se guardan como «no existe» ─
{
  const host = 'recuperado.store'
  modo = 'red'
  consultas.length = 0
  let r = await pedir(`https://${host}/`)
  check(!esNoEncontrado(r), '5: con la base caída y sin valor anterior debía dejar pasar (sin 404)')
  check(consultasDeHost(host) === 1, `5: un fallo no debe repetirse en la misma petición (consultas: ${consultasDeHost(host)})`)
  modo = 'sano'
  avanzar(13_000) // pasa el negativo de 12 s del fallo
  r = await pedir(`https://${host}/`)
  check(!esNoEncontrado(r) && (r.status === 308 || r.headers.get('x-custom-domain') === host), '5: al volver la base debía resolverse el host (el fallo no se guardó como «no existe»)')
  // Base colgada en un host nuevo: sin 404.
  modo = 'cuelga'
  r = await pedir('https://nunca-visto.store/')
  check(!esNoEncontrado(r), '5: con la base colgada y sin valor anterior debía dejar pasar (sin 404)')
  modo = 'sano'
}

// ─── 6. Sin SUPABASE_SERVICE_ROLE_KEY: fail open ─────────────────────────────────────
{
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  consultas.length = 0
  registros.length = 0
  for (const [host, cookie] of [['sin-clave.store', undefined], ['sin-clave-con-sesion.store', COOKIE], ['tiendatecnofacil.store', COOKIE]]) {
    const r = await pedir(`https://${host}/`, { cookie })
    check(!esNoEncontrado(r), `6 ${host}: sin la clave de servicio no debe reescribir a «sitio no encontrado»`)
  }
  const deHost = consultas.filter((c) => ['organization_domains', 'organizations', 'branches'].includes(c.tabla))
  check(deHost.length === 0, `6: sin la clave no debe consultar el host con la anon ni con la sesión (${deHost.length} consultas)`)
  check(registros.some((l) => l.includes('SUPABASE_SERVICE_ROLE_KEY')), '6: no se registró el error por la falta de la clave')
  check(!registros.some((l) => l.includes('service-falsa') || l.includes('token-de-prueba') || l.includes('anon-falsa')), '6: un registro lleva una clave o un token')
  process.env.SUPABASE_SERVICE_ROLE_KEY = CLAVE_SERVICIO
}

// ─── 7. CacheResistente.ttlPorValor ──────────────────────────────────────────────────
{
  const { CacheResistente } = await import('../lib/middleware/cacheResistente.ts')
  let ahora = 1000
  const cache = new CacheResistente({ nombre: 'prueba', ttlMs: 300_000, ahora: () => ahora, ttlPorValor: (v) => (v.existe ? undefined : 20_000) })
  let cargas = 0
  const cargar = (v) => async () => { cargas++; return v }
  await cache.obtener('a', cargar({ existe: false }))
  await cache.obtener('b', cargar({ existe: true }))
  ahora += 19_000
  await cache.obtener('a', cargar({ existe: false })); await cache.obtener('b', cargar({ existe: true }))
  check(cargas === 2, `7: dentro de 19 s no debe recargar (cargas ${cargas})`)
  ahora += 2_000
  await cache.obtener('a', cargar({ existe: false })); await cache.obtener('b', cargar({ existe: true }))
  check(cargas === 3, `7: a los 21 s solo el «no existe» se recarga (cargas ${cargas})`)
  ahora += 290_000
  await cache.obtener('b', cargar({ existe: true }))
  check(cargas === 4, `7: el «sí existe» dura 5 min (cargas ${cargas})`)
}

Date.now = relojReal
if (problemas.length) {
  process.stdout.write(`✗ verify:middleware-host-servicio — ${problemas.length} de ${casos} casos fallan:\n  - ${problemas.join('\n  - ')}\n`)
  process.exit(1)
}
process.stdout.write(`✓ verify:middleware-host-servicio — ${casos} casos OK\n`)
process.exit(0)
