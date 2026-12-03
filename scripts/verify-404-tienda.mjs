/**
 * verify-404-tienda.mjs — el 404 de una tienda es SU 404 (español, cabecera y pie) y las
 * redirecciones salen solo de lo configurado en el ERP (website_redirects).
 *
 *   npm run verify:404-tienda
 *
 * Sin base ni red:
 *  1. Reglas puras de lib/site/rutasRedireccion.ts (normalizar, destino seguro, sede, query).
 *  2. Fuentes: app/not-found.tsx existe y usa el 404 de la tienda (o «sitio no encontrado» sin
 *     tienda); categorías, productos, servicios y la página comodín ya no pintan su propio 404
 *     ni caen en el de Next; el gancho redirige solo con destino y si no, notFound().
 *  3. Nada de ids, slugs ni nombres de tiendas en el gancho.
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const r = await import('../lib/site/rutasRedireccion.ts')

const problemas = []
let casos = 0
const ok = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

// ─── 1. Reglas puras ───────────────────────────────────────────────────────
const n = r.normalizarRutaRedireccion
ok(n('/categorias/vieja/') === '/categorias/vieja', '1a: quita la barra final')
ok(n('categorias/vieja?page=2#x') === '/categorias/vieja', '1b: barra inicial, sin query ni ancla')
ok(n('//categorias//vieja') === '/categorias/vieja', '1c: barras repetidas')
ok(n('/categorias/a%C3%B1o') === '/categorias/año', '1d: decodifica')
ok(n('/') === '/' && n('') === null && n(null) === null, '1e: raíz y vacíos')

const d = r.destinoSeguro
ok(d('/categorias/nueva', '/categorias/vieja') === '/categorias/nueva', '1f: ruta interna sirve')
ok(d('/categorias/nueva?orden=precio', '/categorias/vieja') === '/categorias/nueva?orden=precio', '1g: conserva la query del destino')
ok(d('https://otro.test/x', '/a') === null && d('//otro.test/x', '/a') === null && d('/\\otro.test', '/a') === null, '1h: nunca otro host')
ok(d('/categorias/vieja/', '/categorias/vieja') === null, '1i: destino igual al origen = sin destino (bucle)')
ok(d('', '/a') === null && d(null, '/a') === null && d('/a b', '/x') === null, '1j: vacío o con espacios = sin destino')

const e = r.elegirRedireccion
const filas = [
  { to_path: '/categorias/general', branch_id: null },
  { to_path: '/categorias/de-sede', branch_id: 7 },
]
ok(e(filas, '/categorias/vieja', 7) === '/categorias/de-sede', '1k: la fila de la sede gana')
ok(e(filas, '/categorias/vieja', 9) === '/categorias/general', '1l: otra sede usa la general')
ok(e(filas, '/categorias/vieja', null) === '/categorias/general', '1m: sitio principal usa la general')
ok(e([], '/x', null) === null && e(null, '/x', null) === null, '1n: sin filas = sin destino (404 de la tienda)')
ok(e([{ to_path: 'https://malo.test', branch_id: null }], '/x', null) === null, '1o: fila insegura = sin destino')

const q = r.destinoConConsulta
ok(q('/categorias/nueva', { utm_source: 'fb', page: '2' }) === '/categorias/nueva?utm_source=fb&page=2', '1p: conserva la query de la visita')
ok(q('/categorias/nueva?orden=precio', { utm_source: 'fb' }) === '/categorias/nueva?orden=precio', '1q: el destino con query manda')
ok(q('/x', {}) === '/x' && q('/x', null) === '/x', '1r: sin query, tal cual')

// ─── 2. Fuentes ────────────────────────────────────────────────────────────
ok(existsSync(join(ROOT, 'app/not-found.tsx')), '2a: existe app/not-found.tsx')
const raiz = leer('app/not-found.tsx')
ok(/if \(!ctx\) return <NotFoundPage \/>/.test(raiz) && /<PaginaNoEncontradaTienda ctx=\{ctx\}/.test(raiz), '2b: con tienda su 404; sin tienda «sitio no encontrado»')
ok(/robots: \{ index: false/.test(raiz), '2c: el 404 no se indexa')

const comun = leer('components/site/PaginaNoEncontradaTienda.tsx')
ok(comun.includes('<OrganizationLayout') && /href: '\/categorias'/.test(comun) && /href: '\/'/.test(comun), '2d: 404 común con layout de la tienda, inicio y categorías')
ok(/conPrefijo\(e\.href, prefijo\)/.test(comun) && /ctx\.prefijoSede/.test(comun), '2e: enlaces con el prefijo de sede')
const sinComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
ok(!/GO Admin|>GO</.test(sinComentarios(comun)) && !/not found|could not be found/i.test(sinComentarios(comun)), '2f: sin marca GO Admin ni texto en inglés')

const categoria = leer('app/categorias/[slug]/page.tsx')
ok(!/notFound\(\)/.test(categoria) && !/from 'next\/navigation'/.test(categoria), '2g: la categoría ya no llama notFound() directo')
ok(/if \(!category\) \{\s*(\/\/[^\n]*\n\s*)*return redirigirONoEncontrado\(\{[\s\S]*?ruta: `\/categorias\/\$\{slug\}`[\s\S]*?prefijoSede: ctx\.prefijoSede/.test(categoria), '2h: categoría inactiva o inexistente → gancho de redirección (con sede)')

const producto = leer('app/productos/[id]/page.tsx')
ok(!/Producto no encontrado/.test(producto), '2i: la ficha ya no pinta su propio «Producto no encontrado»')
ok((producto.match(/redirigirONoEncontrado\(/g) || []).length >= 2, '2j: id inválido y producto inexistente → gancho')
ok((producto.match(/return <NotFoundPage \/>/g) || []).length === 1, '2k: NotFoundPage solo cuando no hay tienda')

const comodin = leer('app/[[...slug]]/page.tsx')
ok(!/>Página no encontrada</.test(comodin) && !/>404</.test(comodin), '2l: la página comodín ya no tiene su propio 404')
ok(/if \(!ctx\) \{\s*notFound\(\)/.test(comodin) && !/return <NotFoundPage \/>/.test(comodin), '2l2: sin tienda, notFound() (404), no un 200 con NotFoundPage')
ok(/return redirigirONoEncontrado\(\{[\s\S]*?ruta: `\/\$\{effectivePath\.join\('\/'\)\}`/.test(comodin), '2m: ruta suelta → gancho con la ruta sin prefijo de sede')

const servicio = leer('app/servicios/[id]/page.tsx')
ok((servicio.match(/return <NotFoundPage \/>/g) || []).length === 1 && /redirigirONoEncontrado/.test(servicio), '2n: servicio inexistente → 404 de la tienda, no el de GO Admin')

const membresias = leer('app/membresias/not-found.tsx')
ok(/<PaginaNoEncontradaTienda/.test(membresias) && membresias.includes('Esta página no está disponible'), '2o: /membresias usa el 404 común con su texto')

const gancho = leer('lib/site/redireccionONoEncontrado.ts')
ok(/if \(destino\) permanentRedirect\(/.test(gancho) && /\n  notFound\(\)\n/.test(gancho), '2p: con destino redirige; sin destino notFound()')
ok(/from\('website_redirects'\)/.test(gancho) && /\.eq\('organization_id', organizationId\)/.test(gancho) && /\.eq\('is_active', true\)/.test(gancho), '2q: lee website_redirects por organización y activas')
ok(/if \(error\) \{[\s\S]*?return null/.test(gancho) && /catch \{\s*return null/.test(gancho), '2r: sin tabla o con error: sin destino (no rompe la tienda)')

// ─── 3. Sin tiendas escritas en el código ──────────────────────────────────
for (const rel of ['lib/site/redireccionONoEncontrado.ts', 'lib/site/rutasRedireccion.ts', 'components/site/PaginaNoEncontradaTienda.tsx', 'app/not-found.tsx']) {
  const s = sinComentarios(leer(rel))
  ok(!/organization\.id\s*===|orgId\s*===|organizationId\s*===\s*\d/.test(s), `3: ${rel} no tiene casos por organización`)
}

if (problemas.length) {
  console.error(`✗ ${problemas.length} de ${casos} casos fallan:\n - ${problemas.join('\n - ')}`)
  process.exit(1)
}
console.log(`✓ 404 de la tienda y redirecciones: ${casos} casos`)
