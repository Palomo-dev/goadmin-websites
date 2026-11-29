/**
 * verify-secciones-servidor.mjs — la portada publicada manda a cada sección solo los productos
 * que pinta (lib/products/portadaPorSeccion.ts) y lo que se ve queda IGUAL.
 *
 *   npm run verify:secciones-servidor
 *   DATOS_PORTADA=/ruta/datos_*.json npm run verify:secciones-servidor   (opcional: datos reales)
 *
 * Comprueba, con las MISMAS funciones que usan las secciones en el navegador:
 *  1. Destacados (grid, carousel, hero_product), products_grid carousel y list, products_grid con
 *     listado del servidor y Ofertas (cada orden guardado, con y sin categorías, subcategorías,
 *     empates en ventas, cualquier tamaño de página de 4 a 60 y sin paginación): mismos productos,
 *     mismo orden, mismo «N ofertas», mismas páginas y mismos chips con la lista recortada.
 *  2. Sin regla exacta (filtros o buscador del visitante, la grilla clásica, tipos sin revisar,
 *     la lista armada en el inspector) todo va completo, como antes.
 *  3. Los enlaces a producto de los banners conservan su producto.
 *  4. Hidratación: una portada como la de clickboom (500 productos + 500 ofertas) baja de
 *     >1 MB a <400 KB.
 *  5. La página solo recorta en la publicada (nunca ?preview=1 ni /vista-previa, ni con ?page=),
 *     Ofertas pide la lista completa en cada interacción y la API sale del host.
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { datosPorSeccion } from '../lib/products/portadaPorSeccion.ts'
import { filtrarOfertas, categoriasDeOfertas } from '../lib/products/vistaOfertas.ts'
import { ordenInicialOfertas, ordenarListado, recorteListado } from '../lib/products/limiteListado.ts'
import { FILTROS_INICIALES, filtrarProductos, filtrarProductosPorCategorias, incluirSubcategorias, unirProductosDeCategoria } from '../lib/products/filtrosProductos.ts'
import { listaCarruselProductos, listaListaProductos } from '../lib/products/seleccionListas.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
let fallos = 0, casos = 0
const ok = (cond, msg) => { casos++; if (!cond) { fallos++; console.error('✗', msg) } }

// --- Lo que pinta cada sección (copia exacta del cálculo de cada componente) ----------------
function pintaDestacados(data, s) {
  const c = s.content || {}
  const v = s.section_variant
  let todos = filtrarProductosPorCategorias(unirProductosDeCategoria(data.products, data.productosCategoria, c.selected_category_ids), c.selected_category_ids, data.categories, incluirSubcategorias(c.include_subcategories, 'featured_products'))
  if (v === 'grid') todos = ordenarListado(todos, c.sort_order)
  const max = c.max_items || (v === 'hero_product' ? 5 : 8)
  return { ids: filtrarProductos(todos, FILTROS_INICIALES).slice(0, max).map((p) => p.id).join(), hay: todos.length > 0 }
}
function pintaLista(data, s) {
  const c = s.content || {}
  const sorted = s.section_variant === 'carousel' ? listaCarruselProductos(data, c) : listaListaProductos(data, c)
  const max = c.max_items || 12
  const vistos = filtrarProductos(sorted, FILTROS_INICIALES)
  return { ids: (max > 0 ? vistos.slice(0, max) : vistos).map((p) => p.id).join(), hay: sorted.length > 0 }
}
/** OffersGrid con la lista completa (antes) o con la recortada + resumen (ahora). */
function pintaOfertas(data, s, porPagina) {
  const c = s.content || {}
  const est = { selectedCategory: null, sortBy: ordenInicialOfertas(c.sort_order), busqueda: '' }
  const r = data.ofertasResumen?.[s.id]
  const lista = data.offerProducts || []
  const filtradas = filtrarOfertas(lista, est, c, data.categories)
  const n = r ? r.n : filtradas.length
  const pp = c.show_pagination === false ? undefined : porPagina
  const rec = recorteListado(n, 1, c, pp)
  return {
    ids: filtradas.slice(rec.desde, rec.hasta).map((p) => p.id).join(),
    universo: rec.universo, paginas: rec.paginas,
    chips: JSON.stringify(r ? r.categorias : categoriasDeOfertas(lista, c.selected_category_ids)),
    total: r ? r.total : lista.length,
    faltan: rec.hasta > filtradas.length,
  }
}
function comparar(etiqueta, data, secciones) {
  const nuevo = datosPorSeccion(data, secciones, { recortarDescripcion: true })
  for (const s of secciones) {
    const t = s.section_type, v = s.section_variant
    if (t === 'featured_products') {
      const a = pintaDestacados(data, s), b = pintaDestacados(nuevo, s)
      ok(a.ids === b.ids && a.hay === b.hay, `${etiqueta}: destacados ${v} ${JSON.stringify(s.content)} cambió`)
    } else if (t === 'products_grid' && (v === 'carousel' || v === 'list')) {
      const a = pintaLista(data, s), b = pintaLista(nuevo, s)
      ok(a.ids === b.ids && a.hay === b.hay, `${etiqueta}: products_grid ${v} ${JSON.stringify(s.content)} cambió`)
    } else if (t === 'offers') {
      for (const pp of [undefined, 4, 5, 8, 10, 12, 16, 24, 36, 48, 60]) {
        const a = pintaOfertas(data, s, pp), b = pintaOfertas(nuevo, s, pp)
        ok(a.ids === b.ids && a.universo === b.universo && a.paginas === b.paginas && a.chips === b.chips && a.total === b.total && !b.faltan,
          `${etiqueta}: ofertas ${JSON.stringify(s.content)} porPagina=${pp} cambió`)
      }
    }
  }
  return nuevo
}

// --- Datos sintéticos ------------------------------------------------------------------------
let semilla = 7
const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647 }
const categorias = [
  { id: 1, name: 'Tecnología', parent_id: null }, { id: 2, name: 'Celulares', parent_id: 1 },
  { id: 3, name: 'Hogar', parent_id: null }, { id: 4, name: 'Cocina', parent_id: 3 },
  { id: 5, name: 'Mascotas', parent_id: null }, { id: 6, name: 'Juguetes', parent_id: null },
]
const relleno = 'x'.repeat(900)
function producto(id, oferta) {
  const cat = categorias[Math.floor(azar() * categorias.length)]
  const price = Math.round(10000 + azar() * 500000)
  return {
    id, uuid: `u-${id}`, name: `Producto ${String(Math.floor(azar() * 1000)).padStart(3, '0')}`, category_id: cat.id,
    categories: { name: cat.name }, sales_count: Math.floor(azar() * 6) * 10, // muchos empates
    created_at: new Date(Date.UTC(2026, 0, 1 + Math.floor(azar() * 300))).toISOString(),
    product_prices: [{ price, compare_price: oferta ? Math.round(price * (1.1 + azar())) : null }],
    product_images: [{ storage_path: `org/p${id}.webp`, is_primary: true }], description: relleno, sku: `S${id}`,
  }
}
const productos = Array.from({ length: 500 }, (_, i) => producto(i + 1, false))
const ofertas = Array.from({ length: 500 }, (_, i) => producto(1001 + i, true))
const productosCategoria = Array.from({ length: 80 }, (_, i) => producto(2001 + i, false))
const base = { branchId: null, categories: categorias, products: productos, productsTotal: 900, productosCategoria, offerProducts: ofertas }

const ORDENES = [undefined, 'default', 'sales', 'price_asc', 'price_desc', 'name', 'newest', 'discount']
const SELECCIONES = [undefined, [], [1], [3, 5], [2]]
let id = 0
const sec = (section_type, section_variant, content) => ({ id: `s${++id}`, section_type, section_variant, content, is_visible: true })

// 1. Exactitud, sección por sección y en combinaciones
for (const sort_order of ORDENES) for (const selected_category_ids of SELECCIONES) for (const include_subcategories of [undefined, true, false]) {
  const c = { sort_order, selected_category_ids, include_subcategories }
  for (const max_items of [undefined, 4, 10]) {
    for (const v of ['grid', 'carousel', 'hero_product']) comparar('1', base, [sec('featured_products', v, { ...c, max_items })])
    for (const v of ['carousel', 'list']) comparar('1', base, [sec('products_grid', v, { ...c, max_items })])
  }
  for (const extra of [{}, { max_items: 10, rows: 2, columns: 5 }, { show_pagination: false, max_items: 30 }, { show_pagination: false }, { max_items: 200 }]) {
    comparar('1', base, [sec('offers', 'grid', { ...c, ...extra })])
  }
}
// Varias secciones juntas (la unión no cambia lo que pinta cada una)
const combinada = [
  sec('hero', 'slider', {}), sec('categories_grid', 'grid', {}),
  sec('featured_products', 'grid', { sort_order: 'sales' }), sec('featured_products', 'carousel', { selected_category_ids: [1] }),
  sec('products_grid', 'list', { sort_order: 'price_asc' }), sec('products_grid', 'carousel', { selected_category_ids: [3], sort_order: 'name' }),
  sec('offers', 'grid', {}), sec('offers', 'grid', { sort_order: 'price_asc', selected_category_ids: [5], max_items: 8 }),
  sec('promo_banners', 'grid', { banners: [{ link_type: 'product', link_product_id: 377 }, { link_type: 'product', link_product_id: 'u-401' }] }),
  sec('newsletter', 'banner', {}), sec('features_grid', 'icons', {}), sec('brands', 'logos', {}), sec('testimonials', 'grid', {}),
]
const rc = comparar('combinada', base, combinada)
ok(rc.products.length < 60, `combinada: products debería recortarse (${rc.products.length})`)
// 3. Enlaces de banner
ok(rc.products.some((p) => p.id === 377) && rc.products.some((p) => p.id === 401), 'combinada: el producto enlazado por un banner debe quedar')
ok(JSON.stringify(rc.products.map((p) => p.id)) === JSON.stringify(productos.filter((p) => rc.products.includes(p)).map((p) => p.id)), 'combinada: el orden original se conserva')

// 2. Sin regla exacta: todo completo
for (const [etq, s] of [
  ['destacados con filtros', sec('featured_products', 'grid', { show_filters: true })],
  ['destacados con buscador', sec('featured_products', 'carousel', { show_search: true })],
  ['grilla clásica', sec('products_grid', 'grid', {})],
  ['lista con filtros', sec('products_grid', 'list', { show_filters: true })],
  ['editorial', sec('products_grid', 'editorial', {})],
  ['tipo sin revisar', sec('menu_full', 'tabs', {})],
  ['hero con productos', sec('hero', 'split_products', {})],
]) {
  const r = datosPorSeccion(base, [sec('featured_products', 'grid', {}), s], { recortarDescripcion: true })
  ok(r.products === base.products && r.productosCategoria === base.productosCategoria, `${etq}: products debe ir completo`)
}
{
  const s = sec('offers', 'grid', { section_display: { display_mode: 'carousel' } })
  const r = datosPorSeccion(base, [s], { recortarDescripcion: true })
  ok(r.offerProducts === base.offerProducts && !r.ofertasResumen, 'ofertas con la lista del inspector: completa y sin resumen')
}
// Listado del servidor: la grilla no lee products
{
  const s = sec('products_grid', 'grid', { products_limit: 10 })
  const r = datosPorSeccion({ ...base, listados: { [s.id]: { products: productos.slice(0, 10), total: 10 } } }, [s], { recortarDescripcion: true })
  ok(Array.isArray(r.products) && r.products.length === 0, 'products_grid con listado: sin la lista de 500')
  const r2 = datosPorSeccion(base, [s], { recortarDescripcion: true })
  ok(r2.products === base.products, 'products_grid sin listado cargado: completo')
}

// 4. Hidratación de una portada como la de clickboom
{
  const secciones = [
    sec('hero', 'slider', {}), sec('categories_grid', 'horizontal', {}),
    sec('products_grid', 'grid', { show_categories: true, max_items: 10, products_limit: 10 }),
    sec('offers', 'grid', { max_items: 10, rows: 2, columns: 5, filter: 'none' }),
    sec('categories_grid', 'grid', {}), sec('features_grid', 'icons', {}), sec('brands', 'logos', {}), sec('testimonials', 'grid', {}),
  ]
  const data = { ...base, productosCategoria: undefined, listados: { [secciones[2].id]: { products: productos.slice(0, 10), total: 10 } } }
  const antes = JSON.stringify(data).length
  const nuevo = comparar('clickboom', data, secciones)
  const despues = JSON.stringify(nuevo).length
  ok(antes > 1_000_000, `clickboom sintético: antes debería pasar de 1 MB (${antes})`)
  ok(despues < 400_000, `clickboom sintético: la hidratación debe bajar de 400 KB (${despues})`)
  console.log(`  clickboom sintético: datos de secciones ${Math.round(antes / 1024)} KB → ${Math.round(despues / 1024)} KB`)
}

// Datos reales opcionales (sacados del HTML publicado)
for (const ruta of (process.env.DATOS_PORTADA || '').split(',').filter(Boolean)) {
  if (!existsSync(ruta)) { console.log(`  (sin ${ruta})`); continue }
  const { sections, data } = JSON.parse(readFileSync(ruta, 'utf8'))
  const nuevo = comparar(ruta, data, sections)
  console.log(`  ${ruta}: ${Math.round(JSON.stringify(data).length / 1024)} KB → ${Math.round(JSON.stringify(nuevo).length / 1024)} KB`)
}

// 5. Cableado
const pagina = readFileSync(join(ROOT, 'app/[[...slug]]/page.tsx'), 'utf8')
const bloque = pagina.slice(pagina.indexOf('const datosSecciones ='), pagina.indexOf('const datosSecciones =') + 600)
ok(/esVistaPrevia \|\| sitioVistaPreviaDe\(organization\.id\) !== null\s*\?\s*data\s*:/.test(bloque), 'page: la vista previa y el borrador siguen con los datos completos')
ok(/sp\?\.page !== undefined\s*\?\s*aligerarDatosPortada\(data, sectionTypes\)/.test(bloque), 'page: con ?page= no se recorta')
ok(/datosPorSeccion\(aligerarDatosPortada\(data, sectionTypes\), page\.website_page_sections/.test(bloque), 'page: la publicada recorta por sección')
const ofertasGrid = readFileSync(join(ROOT, 'components/sections/retail/OffersGrid.tsx'), 'utf8')
for (const marca of ['setSelectedCategory(null); resetPage() })', 'setSelectedCategory(selectedCategory === cat.id ? null : cat.id); resetPage() })', 'setOrdenVisitante(v); resetPage() })', 'conCompletas(() => lista.ir(p))', 'conCompletas(() => setCurrentPage(page))', 'conCompletas(resetPage)']) {
  ok(ofertasGrid.includes(marca), `OffersGrid: «${marca}» pasa por la lista completa`)
}
ok(ofertasGrid.includes("fetch(ruta(`/api/catalogo/ofertas?recortar="), 'OffersGrid: pide la lista completa a /api/catalogo/ofertas con el prefijo de la sede')
const api = readFileSync(join(ROOT, 'app/api/catalogo/ofertas/route.ts'), 'utf8')
ok(api.includes('getOrgIdDelHost()') && api.includes('sedeDeLaPeticion(orgId)') && api.includes('getOfferProducts(orgId, 500, sede)'), 'API ofertas: organización y sede del host, misma consulta (500)')
ok(!/searchParams\.get\('(org|organization|branch|sede)/.test(api), 'API ofertas: nada de organización o sede desde el cliente')

if (fallos) { console.error(`✗ secciones-servidor: ${fallos} de ${casos} fallaron`); process.exit(1) }
console.log(`✓ secciones-servidor: ${casos} casos sin fallos`)
