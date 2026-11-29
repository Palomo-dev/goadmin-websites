/**
 * Reglas de la sección Ofertas (`offers · grid`, components/sections/retail/OffersGrid.tsx) en
 * funciones puras: las usan la sección en el navegador y la portada en el servidor
 * (lib/products/portadaPorSeccion.ts), así que el servidor elige exactamente las mismas ofertas,
 * en el mismo orden, que pintaría el navegador con la lista completa.
 */
import { coincideBusqueda, filtrarProductosPorCategorias, incluirSubcategorias } from './filtrosProductos'
import { ordenarListado, recorteListado, type OrdenOfertas } from './limiteListado'

export function descuentoOferta(product: any): number {
  const pp = product.product_prices?.[0]
  if (!pp?.compare_price || !pp?.price) return 0
  return Math.round((1 - Number(pp.price) / Number(pp.compare_price)) * 100)
}

/** Chips de categoría de la sección: las de las ofertas cargadas, o las elegidas en su orden. */
export function categoriasDeOfertas(products: any[], selectedIds: number[] | undefined): { id: number; name: string }[] {
  const catMap = new Map<number, string>()
  products.forEach((p: any) => {
    if (p.category_id && p.categories?.name) catMap.set(p.category_id, p.categories.name)
  })
  const allCats = Array.from(catMap.entries()).map(([id, name]) => ({ id, name }))
  const ids = selectedIds || []
  if (ids.length === 0) return allCats
  return ids
    .map((id: number) => allCats.find((c) => c.id === id))
    .filter(Boolean) as { id: number; name: string }[]
}

export interface EstadoOfertas {
  selectedCategory: number | null
  sortBy: OrdenOfertas
  busqueda: string
}

export interface ContenidoOfertas {
  selected_category_ids?: number[]
  include_subcategories?: boolean
  max_items?: number
  rows?: number
  columns?: unknown
  show_pagination?: boolean
}

/** Ofertas que se ven con el estado del visitante (categoría, búsqueda y orden). */
export function filtrarOfertas<T>(products: T[], estado: EstadoOfertas, content: ContenidoOfertas, categorias: any[] | undefined): T[] {
  const baseProducts = filtrarProductosPorCategorias(
    products as any[],
    content.selected_category_ids,
    categorias,
    incluirSubcategorias(content.include_subcategories, 'offers'),
  ) as T[]
  let result = estado.selectedCategory ? baseProducts.filter((p: any) => p.category_id === estado.selectedCategory) : [...baseProducts]
  if (estado.busqueda.trim()) result = result.filter((p: any) => coincideBusqueda(p, estado.busqueda))
  if (estado.sortBy === 'discount') result.sort((a: any, b: any) => descuentoOferta(b) - descuentoOferta(a))
  else result = ordenarListado(result, estado.sortBy)
  return result
}

/**
 * Cuántas ofertas (las primeras, en orden) bastan para la primera página con CUALQUIER
 * paginación posible: por página va de 4 a 60 (paginacionCarrusel) o 12 por defecto; sin
 * paginación (`show_pagination: false`) se ve todo el universo.
 */
export function ofertasDePrimeraPagina(n: number, content: ContenidoOfertas): number {
  return content.show_pagination === false
    ? recorteListado(n, 1, content).hasta
    : recorteListado(n, 1, content, 60).hasta
}

/** Lo que la sección necesita para su primer pintado sin la lista completa. */
export interface ResumenOfertas {
  /** Ofertas que pasan el filtro inicial (sin chip, sin búsqueda, orden guardado). */
  n: number
  /** Ofertas cargadas en total (500 como mucho). */
  total: number
  /** Chips de categoría calculados con la lista completa. */
  categorias: { id: number; name: string }[]
  /** La lista completa (/api/catalogo/ofertas) viene con la descripción recortada como la portada. */
  recortar: boolean
}
