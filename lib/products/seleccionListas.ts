/**
 * Lista base (antes de los filtros del visitante) de `products_grid · carousel` y
 * `products_grid · list`. Funciones puras: las usan los componentes en el navegador y la portada en
 * el servidor (lib/products/portadaPorSeccion.ts) para mandar solo lo que se ve.
 */
import { filtrarProductosPorCategorias, incluirSubcategorias, unirProductosDeCategoria } from './filtrosProductos'
import { getProductPrice } from './datosTarjeta'

interface DatosLista { products?: any[]; productosCategoria?: any[]; categories?: any[] }
interface ContenidoLista { selected_category_ids?: number[]; include_subcategories?: boolean; sort_order?: string }

function base(data: DatosLista | undefined, content: ContenidoLista, seccion: 'products_carousel' | 'products_list'): any[] {
  const allProducts = (data?.products || []) as any[]
  // Sin `include_subcategories` el filtro sigue siendo el id exacto (lo de hoy).
  return filtrarProductosPorCategorias(
    unirProductosDeCategoria(allProducts, data?.productosCategoria, content.selected_category_ids),
    content.selected_category_ids,
    data?.categories,
    incluirSubcategorias(content.include_subcategories, seccion),
  )
}

/** ProductsCarousel: precio, nombre y más vendidos (sin «más nuevos»). */
export function listaCarruselProductos(data: DatosLista | undefined, content: ContenidoLista): any[] {
  const sortOrder = content.sort_order || 'default'
  const sorted = [...base(data, content, 'products_carousel')]
  if (sortOrder === 'price_asc') sorted.sort((a, b) => (getProductPrice(a) ?? 0) - (getProductPrice(b) ?? 0))
  else if (sortOrder === 'price_desc') sorted.sort((a, b) => (getProductPrice(b) ?? 0) - (getProductPrice(a) ?? 0))
  else if (sortOrder === 'name') sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
  else if (sortOrder === 'sales') sorted.sort((a, b) => (b.sales_count || 0) - (a.sales_count || 0))
  return sorted
}

/** ProductsList: lo mismo y además «más nuevos». */
export function listaListaProductos(data: DatosLista | undefined, content: ContenidoLista): any[] {
  const sortOrder = content.sort_order || 'default'
  const sorted = [...base(data, content, 'products_list')]
  if (sortOrder === 'price_asc') sorted.sort((a, b) => (getProductPrice(a) ?? 0) - (getProductPrice(b) ?? 0))
  else if (sortOrder === 'price_desc') sorted.sort((a, b) => (getProductPrice(b) ?? 0) - (getProductPrice(a) ?? 0))
  else if (sortOrder === 'name') sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
  else if (sortOrder === 'sales') sorted.sort((a, b) => (b.sales_count || 0) - (a.sales_count || 0))
  else if (sortOrder === 'newest') {
    const marca = (p: any) => {
      const t = Date.parse(typeof p?.created_at === 'string' ? p.created_at : '')
      return Number.isFinite(t) ? t : 0
    }
    sorted.sort((a, b) => marca(b) - marca(a))
  }
  return sorted
}
