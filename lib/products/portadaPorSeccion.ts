/**
 * Portada publicada: cada sección recibe del servidor solo los productos que pinta.
 *
 * Hasta hoy la página mandaba al navegador las listas completas (`products`, 500 filas;
 * `offerProducts`, 500 filas) y cada sección elegía ahí sus 8 o 10. Eso pesaba ~1,4 MB de
 * hidratación en clickboom. Aquí el servidor hace la MISMA elección que haría el navegador, con las
 * mismas funciones (lib/products/filtrosProductos, limiteListado, vistaOfertas), y recorta las
 * listas a la unión de lo que se ve, en el mismo orden. Como recortar a un conjunto que contiene
 * los primeros N no cambia ni el filtro, ni el orden estable, ni el `slice`, cada sección pinta
 * exactamente lo mismo.
 *
 * Reglas:
 * - Solo en la página publicada (la página decide: nunca en ?preview=1, ni en el borrador
 *   firmado de /vista-previa, ni con ?page= en la URL).
 * - Si alguna sección que lee `products` no tiene una regla exacta aquí (filtros o buscador del
 *   visitante encendidos, variantes de otras plantillas, la carta, la grilla clásica con
 *   paginación…), `products` y `productosCategoria` van completos, como antes.
 * - Ofertas (`offers · grid`): van las ofertas de la primera página con cualquier paginación
 *   posible y un resumen (`ofertasResumen[sectionId]`: cuántas hay, total y chips). Al primer clic
 *   en chips, orden, buscador o páginas, la sección pide la lista completa a /api/catalogo/ofertas.
 * - Los enlaces a un producto (`link_product_id`, `product_id`, `selected_product_ids`, en
 *   cualquier nivel del contenido) siempre conservan su producto.
 */
import {
  FILTROS_INICIALES,
  filtrarProductos,
  filtrarProductosPorCategorias,
  incluirSubcategorias,
  unirProductosDeCategoria,
} from './filtrosProductos'
import { ordenInicialOfertas, ordenarListado } from './limiteListado'
import { pedidoServidor } from './fuenteListado'
import { listaCarruselProductos, listaListaProductos } from './seleccionListas'
import { listaDelInspector } from '../website/cascaronSeccion'
import { categoriasDeOfertas, filtrarOfertas, ofertasDePrimeraPagina, type ResumenOfertas } from './vistaOfertas'

export interface SeccionPortada {
  id: string
  section_type: string
  section_variant: string
  content?: unknown
  is_visible?: boolean | null
}

/**
 * Tipos y variantes que no leen `products`, `productosCategoria` ni `offerProducts` (revisado
 * componente por componente). `*` = todas las variantes.
 */
const SIN_PRODUCTOS: Record<string, ReadonlySet<string> | '*'> = {
  hero: new Set(['fullscreen', 'minimal', 'split', 'video', 'slider', 'search', 'floating', 'page_header']),
  categories_grid: '*',
  newsletter: '*',
  partners: '*',
  brands: '*',
  testimonials: '*',
  cta: '*',
  features_grid: new Set(['alternating', 'icons', 'photo_columns']),
  // Ofertas lee `offerProducts` (va aparte, abajo); los banners solo los ids de sus enlaces.
  offers: '*',
  promo_banners: '*',
}

const CLAVES_ID_PRODUCTO = /(^|_)product_ids?$/

/** Ids de producto enlazados en cualquier nivel del contenido (como texto). */
function idsEnlazados(valor: unknown, out: Set<string>, prof = 0): void {
  if (prof > 8 || valor == null || typeof valor !== 'object') return
  if (Array.isArray(valor)) { for (const v of valor) idsEnlazados(v, out, prof + 1); return }
  for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
    if (CLAVES_ID_PRODUCTO.test(k)) {
      for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' || typeof x === 'number') out.add(String(x))
    } else if (v && typeof v === 'object') idsEnlazados(v, out, prof + 1)
  }
}

function idDe(p: unknown): string | null {
  const id = (p as { id?: unknown } | null)?.id
  return id == null ? null : String(id)
}

/** Productos destacados (grid / carousel / hero_product): los que pinta sin filtros del visitante. */
function idsDestacados(seccion: SeccionPortada, data: Record<string, any>): string[] | 'todos' {
  const c = (seccion.content || {}) as Record<string, any>
  if (c.show_filters === true || c.show_search === true) return 'todos'
  const v = seccion.section_variant
  if (v !== 'grid' && v !== 'carousel' && v !== 'hero_product') return 'todos'
  const fuente = unirProductosDeCategoria<any>(data.products, data.productosCategoria, c.selected_category_ids)
  let todos = filtrarProductosPorCategorias(fuente, c.selected_category_ids, data.categories, incluirSubcategorias(c.include_subcategories, 'featured_products'))
  // Solo la grilla ordena (FeaturedProducts.tsx); carrusel y héroe van en el orden de carga.
  if (v === 'grid') todos = ordenarListado(todos, c.sort_order)
  const max = c.max_items || (v === 'hero_product' ? 5 : 8)
  return filtrarProductos(todos, FILTROS_INICIALES).slice(0, max).map(idDe).filter((x): x is string => x != null)
}

/** products_grid · carousel / list (ProductsCarousel, ProductsList): sus primeros `max_items`. */
function idsListaProductos(seccion: SeccionPortada, data: Record<string, any>): string[] | 'todos' {
  const c = (seccion.content || {}) as Record<string, any>
  if (c.show_filters === true || c.show_search === true) return 'todos'
  const sorted = seccion.section_variant === 'carousel' ? listaCarruselProductos(data, c) : listaListaProductos(data, c)
  const maxItems = c.max_items || 12
  const vistos = filtrarProductos(sorted, FILTROS_INICIALES)
  return (maxItems > 0 ? vistos.slice(0, maxItems) : vistos).map(idDe).filter((x): x is string => x != null)
}

function recortar<T>(lista: T[] | undefined, ids: Set<string>): T[] | undefined {
  if (!Array.isArray(lista)) return lista
  return lista.filter((p) => {
    const id = idDe(p)
    const uuid = (p as { uuid?: unknown } | null)?.uuid
    return (id != null && ids.has(id)) || (uuid != null && ids.has(String(uuid)))
  })
}

/**
 * Devuelve un `data` nuevo con las listas recortadas (y `ofertasResumen` si aplica). `data` ya
 * viene aligerado (tarjetaLigera). `recortarDescripcion` es el mismo criterio de la portada, para
 * que la lista completa de ofertas que se pida después llegue igual.
 */
export function datosPorSeccion<D extends Record<string, any>>(
  data: D,
  secciones: readonly SeccionPortada[],
  opciones: { recortarDescripcion: boolean },
): D {
  const out: Record<string, any> = { ...data }
  // Todas, visibles o no: recortar de más nunca, aunque una oculta se pintara.
  const visibles = secciones

  // 1) products / productosCategoria
  if (Array.isArray(data.products) || Array.isArray(data.productosCategoria)) {
    const ids = new Set<string>()
    let todos = false
    for (const s of visibles) {
      idsEnlazados(s.content, ids)
      const libre = SIN_PRODUCTOS[s.section_type]
      if (libre === '*' || (libre && libre.has(s.section_variant))) continue
      if (s.section_type === 'featured_products') {
        const r = idsDestacados(s, data)
        if (r === 'todos') { todos = true; break }
        r.forEach((id) => ids.add(id))
        continue
      }
      if (s.section_type === 'products_grid' && (s.section_variant === 'carousel' || s.section_variant === 'list')) {
        const r = idsListaProductos(s, data)
        if (r === 'todos') { todos = true; break }
        r.forEach((id) => ids.add(id))
        continue
      }
      if (
        s.section_type === 'products_grid'
        && (s.section_variant === 'default' || s.section_variant === 'grid')
        && pedidoServidor(s.content) != null
        && data.listados?.[s.id]
      ) continue
      todos = true
      break
    }
    if (!todos) {
      out.products = recortar(data.products, ids)
      out.productosCategoria = recortar(data.productosCategoria, ids)
    }
  }

  // 2) offerProducts
  const ofertas = visibles.filter((s) => s.section_type === 'offers')
  if (Array.isArray(data.offerProducts) && ofertas.length > 0) {
    const completas = data.offerProducts as any[]
    const ids = new Set<string>()
    const resumen: Record<string, ResumenOfertas> = {}
    let todas = false
    for (const s of ofertas) {
      const c = (s.content || {}) as Record<string, any>
      // La lista armada a mano en el inspector se pinta entera (listaDelInspector): sin recorte.
      if (s.section_variant !== 'grid' || listaDelInspector(c)) { todas = true; break }
      const filtradas = filtrarOfertas(completas, { selectedCategory: null, sortBy: ordenInicialOfertas(c.sort_order), busqueda: '' }, c, data.categories)
      const k = ofertasDePrimeraPagina(filtradas.length, c)
      filtradas.slice(0, k).forEach((p) => { const id = idDe(p); if (id != null) ids.add(id) })
      resumen[s.id] = {
        n: filtradas.length,
        total: completas.length,
        categorias: categoriasDeOfertas(completas, c.selected_category_ids),
        recortar: opciones.recortarDescripcion,
      }
    }
    if (!todas) {
      out.offerProducts = recortar(completas, ids)
      out.ofertasResumen = resumen
    }
  }
  return out as D
}
