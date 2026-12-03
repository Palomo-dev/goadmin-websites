import { estadoVentaPlan, ordenPorDefecto, type EstadoVentaPlan } from '@/lib/website/v2/contrato/paginaMembresias'
import { urlPublicaStorage } from '@/lib/storage/urlPublica'
import { cache } from 'react'
import { createLecturaClient, createPublicClient } from './server'
import type { Organization, WebsiteSettings, OrganizationWithDetails, WebsitePage, WebsitePageWithSections, WebsitePageWithChildren, WebsiteMenu, WebsiteMenuItem, WebsiteMenuItemWithChildren, WebsiteMenuWithItems } from '@/types/database'
import { filterStockByBranches, isOutOfStock } from '@/lib/stock'
import { expandirCategorias, type PedidoListado } from '@/lib/products/fuenteListado'
import { getAllowedCategoryIds } from '@/lib/outlet/catalog-helpers'
import { cacheStructural, cacheCatalog, CONTENT_TTL, SETTINGS_TTL } from './cache'
import { precioVigente } from '@/lib/memberships/precio'
import { SELECT_PADRE_ESTADO, esProductoVisibleEnWeb } from '@/lib/products/visibilidad-web'
import { aplicarCartaSede, esSede, excluirNoListados, idsNoListados, leerCartaSede, resolverSedeCarta, type CartaSede, type FilaCartaSede, type PrecioSedeCarta } from '@/lib/products/carta-sede'
import { ordenarPorVentasEstable, paginarIds, TAMANO_PAGINA_CATEGORIA, ventasConHijos } from '@/lib/products/paginacionCategoria'
import { leerPreciosSede } from '@/lib/products/precio-servidor-lectura'
import { exigeEleccion, type GrupoReglas } from '@/lib/products/modificadores'
import { normalizarNombre, type OrdenAtributos } from '@/lib/products/ordenAtributos'
import { descendientesPorNivel, fotosDeRespaldo, hijasPorPadre, type NodoCategoria } from '@/lib/website/fotoCategoria'
import { ZONA_RESPALDO, type DatosGuia, type GuiaNormalizada } from '@/lib/orders/consultaGuia'
import { recortarDescripciones } from '@/lib/products/descripcionListado'

function getSupabaseForPublicRead() {
  return createLecturaClient() || createPublicClient()
}

/** Tope de productos con precio de sede que se resuelven por petición (2 lotes de la RPC). */
const MAX_PRECIOS_SEDE = 1000

/**
 * Precios de `product_branch_prices` vigentes de la sede, resueltos con la RPC del ERP
 * (`fn_precios_vigentes_lote`, la misma regla que cobra `/api/orders`). Primero una consulta
 * mínima de ids con precio de sede (hoy 0 filas en producción: es la única que se paga) y,
 * solo si hay, la RPC sobre esos productos y sus variantes (heredan el precio de sede del padre).
 */
async function leerPreciosSedeListado(organizationId: number, branchId: number, opciones?: { lanzar?: boolean }) {
  const supabase = getSupabaseForPublicRead() as any
  const ahora = new Date().toISOString()
  const { data: filas, error } = await supabase
    .from('product_branch_prices')
    .select('product_id')
    .eq('organization_id', organizationId)
    .eq('branch_id', branchId)
    .lte('effective_from', ahora)
    .or(`effective_to.is.null,effective_to.gt.${ahora}`)
    .limit(MAX_PRECIOS_SEDE)
  if (error) {
    if (opciones?.lanzar) throw new Error(`product_branch_prices: ${error.message}`)
    console.error('[carta-sede] No se pudo leer product_branch_prices', { organizationId, branchId, error: error.message })
    return null
  }
  const ids = Array.from(new Set(((filas || []) as { product_id: number }[]).map((f) => Number(f.product_id))))
  if (ids.length === 0) return null
  const { data: hijos } = await supabase
    .from('products')
    .select('id')
    .eq('organization_id', organizationId)
    .in('parent_product_id', ids.slice(0, 200))
    .limit(MAX_PRECIOS_SEDE)
  const todos = [...ids, ...((hijos || []) as { id: number }[]).map((h) => Number(h.id))].slice(0, MAX_PRECIOS_SEDE)
  const r = await leerPreciosSede(supabase, organizationId, branchId, todos)
  if (!r.ok) {
    if (opciones?.lanzar) throw new Error(`fn_precios_vigentes_lote: ${r.error}`)
    console.error('[carta-sede] fn_precios_vigentes_lote falló en el listado', { organizationId, branchId, error: r.error })
    return null
  }
  return r.precios
}

/** Carta de una sede leída en vivo (sin caché). Fail-safe: `null` si no se pudo leer. */
async function leerCartaSedeListado(organizationId: number, branchId: number): Promise<CartaSede | null> {
  const [r, precios] = await Promise.all([
    leerCartaSede(getSupabaseForPublicRead(), organizationId, branchId),
    leerPreciosSedeListado(organizationId, branchId),
  ])
  if (!r.ok) {
    // Fail-safe del listado: sin carta se muestra como el sitio principal. El cobro no depende
    // de esto: /api/orders vuelve a leer la carta y falla cerrado.
    console.error('[carta-sede] No se pudo leer website_branch_products', { organizationId, branchId, error: r.error })
    return null
  }
  return precios && precios.size > 0 ? { ...r.carta, precios } : r.carta
}

/** Forma serializable de `CartaSede` (unstable_cache guarda JSON: los `Map` no sobreviven). */
interface CartaSedeEnCache {
  branchId: number
  filas: FilaCartaSede[]
  precios: [number, PrecioSedeCarta][]
}

/**
 * Carta de la sede entre peticiones (`cacheCatalog`: TTL corto y etiqueta `catalogo-<org>`, la que
 * invalida el ERP al editar la carta). La pide cada ficha de producto y cada búsqueda de cualquier
 * tienda con sede principal: sin esta caché eran 2 lecturas por petición (incidente 2026-09-14).
 * Si algo falla se lanza, para que el error NO quede en caché: quien llama lee en vivo.
 */
const getCartaSedeCacheada = cacheCatalog(
  'getCartaSedeListado',
  async (organizationId: number, branchId: number): Promise<CartaSedeEnCache> => {
    const r = await leerCartaSede(getSupabaseForPublicRead(), organizationId, branchId)
    if (!r.ok) throw new Error(`website_branch_products: ${r.error}`)
    const precios = await leerPreciosSedeListado(organizationId, branchId, { lanzar: true })
    return {
      branchId,
      filas: Array.from(r.carta.filas.values()),
      precios: precios ? Array.from(precios.entries()) : [],
    }
  },
  (...args) => args[0],
)

/**
 * Carta de una sede: una sola lectura por petición (react.cache) y cacheada entre peticiones.
 * El cobro no pasa por aquí: `/api/orders` vuelve a leer la carta y los precios en vivo.
 */
const getCartaSedeDePeticion = cache(async (organizationId: number, branchId: number): Promise<CartaSede | null> => {
  try {
    const c = await getCartaSedeCacheada(organizationId, branchId)
    const filas = new Map<number, FilaCartaSede>(c.filas.map((f) => [Number(f.product_id), f]))
    return c.precios.length > 0
      ? { branchId: c.branchId, filas, precios: new Map<number, PrecioSedeCarta>(c.precios) }
      : { branchId: c.branchId, filas }
  } catch (error) {
    console.warn('[carta-sede] Caché de la carta no disponible; se lee en vivo', {
      organizationId, branchId, error: error instanceof Error ? error.message : String(error),
    })
    return leerCartaSedeListado(organizationId, branchId)
  }
})

/**
 * Carta por sede para los listados (lib/products/carta-sede.ts). La sede es la de la página o,
 * en el sitio principal, la sede principal (`resolverSedeCarta`, la misma regla que el cobro).
 * Sin sede principal → `null` y los listados quedan exactamente como antes.
 */
export async function getCartaSedeParaListado(
  organizationId: number,
  branchId: number | null | undefined
): Promise<CartaSede | null> {
  const sede = await resolverSedeCarta(organizationId, branchId)
  if (!esSede(sede)) return null
  return getCartaSedeDePeticion(organizationId, sede)
}

/**
 * Columnas públicas de organizations. Nunca select('*'): la fila completa
 * incluye datos fiscales e internos (NIT, razón social, dueño, plan) que
 * terminarían serializados en props del cliente.
 */
const ORG_PUBLIC_COLUMNS =
  'id, name, description, logo_url, website, email, phone, status, type_id, address, city, state, country, postal_code, primary_color, secondary_color, subdomain, custom_domain, country_code, timezone'

/** Columnas públicas de branches (sin gerente, identificación tributaria ni códigos internos). */
const BRANCH_PUBLIC_COLUMNS =
  'id, organization_id, name, address, city, state, country, postal_code, latitude, longitude, phone, email, opening_hours, features, capacity, branch_type, is_main, is_active, slug, subdomain, custom_domain, website_logo_url, website_cover_url, is_web_published, is_web_stock_source, timezone, country_code, state_code'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://taqjemqjtumhwptchcxk.supabase.co'

export interface VariantChildrenInfo {
  /** parent_product_id → número de variantes activas */
  counts: Record<number, number>
  /** id de variante → parent_product_id (para sumar ventas de hijos al padre) */
  childToParent: Record<number, number>
  /**
   * `true` si alguna consulta falló (timeout, permisos…). En ese caso los
   * padres sin dato NO deben tratarse como "sin variantes": el listado debe
   * dejar `variant_count` indefinido para que la card muestre "Elegir" y no
   * "Agregar" (un padre agregado al carrito acaba en un pedido sin talla).
   */
  failed: boolean
}

/**
 * Variantes activas agrupadas por parent_product_id.
 *
 * PostgREST limita las respuestas (por defecto ~1000-2000 filas), por lo que
 * traer TODAS las variantes de una organización grande (ej: 13.000+) y contar
 * en JS deja a la mayoría de padres con variant_count = 0, lo que hace que el
 * botón de la card muestre "Agregar" en vez de "Elegir".
 *
 * Solución: consultar en lotes pequeños (chunks) para que cada lote traiga
 * todas sus filas sin ser cortado por el límite de PostgREST.
 *
 * @param supabase Cliente Supabase ya creado
 * @param parentIds IDs de productos padre (is_parent = true)
 */
export async function getVariantChildrenByParent(
  supabase: ReturnType<typeof getSupabaseForPublicRead>,
  parentIds: number[]
): Promise<VariantChildrenInfo> {
  const info: VariantChildrenInfo = { counts: {}, childToParent: {}, failed: false }
  if (!parentIds || parentIds.length === 0) return info

  // Procesar en lotes de 200 padres. Cada padre tiene como mucho ~15-20
  // variantes, así que 200 padres = ~3000-4000 filas en el peor caso. Aun
  // así puede superar el límite de PostgREST, por eso se pagina con range.
  const CHUNK_SIZE = 200
  for (let i = 0; i < parentIds.length; i += CHUNK_SIZE) {
    const chunk = parentIds.slice(i, i + CHUNK_SIZE)
    // Paginar dentro de cada chunk hasta traer todas las variantes.
    // PostgREST devuelve máximo 1000 filas por defecto; usamos range.
    let from = 0
    const PAGE_SIZE = 1000
    let hasMore = true
    while (hasMore) {
      const { data: children, error } = await supabase
        .from('products')
        .select('id, parent_product_id')
        .in('parent_product_id', chunk)
        .eq('status', 'active')
        .range(from, from + PAGE_SIZE - 1)
      if (error) {
        // Antes un error aquí se tragaba en silencio y todo el lote quedaba
        // con 0 variantes → "Agregar" en padres con talla. Se marca y se sigue.
        console.error('[queries] getVariantChildrenByParent error:', error.message || error)
        info.failed = true
        break
      }
      if (children && children.length > 0) {
        children.forEach((c: any) => {
          info.counts[c.parent_product_id] = (info.counts[c.parent_product_id] || 0) + 1
          info.childToParent[c.id] = c.parent_product_id
        })
      }
      hasMore = children ? children.length === PAGE_SIZE : false
      from += PAGE_SIZE
    }
  }
  return info
}

/**
 * Cuenta las variantes activas agrupadas por parent_product_id.
 * Envoltorio de `getVariantChildrenByParent` para quien solo necesita el conteo.
 * @returns Mapa parent_product_id → número de variantes activas
 */
export async function countVariantsByParent(
  supabase: ReturnType<typeof getSupabaseForPublicRead>,
  parentIds: number[]
): Promise<Record<number, number>> {
  return (await getVariantChildrenByParent(supabase, parentIds)).counts
}

/**
 * `variant_count` para el listado: el conteo real, o `undefined` cuando la
 * consulta de variantes falló y el producto es padre (la card lo interpreta
 * como "tiene variantes, cantidad desconocida" y muestra "Elegir").
 */
function variantCountFor(product: any, info: VariantChildrenInfo): number | undefined {
  const n = info.counts[product.id]
  if (n !== undefined) return n
  return info.failed && product.is_parent === true ? undefined : 0
}

/**
 * Unidades vendidas por producto en la web (web_order_items) de una
 * organización, clave product_id.
 *
 * Una sola consulta por organización (paginada por `range`, PostgREST corta en
 * ~1000 filas) en vez de una por listado con `.in(product_id, …)`: con
 * cientos de ids la URL crecía sin control y, peor, nunca incluía a las
 * variantes. Cuenta todos los pedidos web, igual que antes (también los que
 * expiraron o se cancelaron); si algún día se quiere "vendidos" = pagados, el
 * filtro va aquí y en un solo sitio.
 */
const getWebSalesByProductUncached = async (organizationId: number): Promise<Record<number, number>> => {
  const supabase = getSupabaseForPublicRead()
  const salesMap: Record<number, number> = {}
  // La base suma por producto en una sola consulta (migración 20261122015222,
  // solo service_role). Si la función no está, se sigue con la paginación de antes.
  const { data: sumas, error: errorSumas } = await (supabase as any).rpc('fn_tienda_ventas_web_por_producto', {
    p_organization_id: organizationId,
  })
  if (!errorSumas && Array.isArray(sumas)) {
    for (const fila of sumas as { product_id: number | null; cantidad: number | string | null }[]) {
      if (fila.product_id == null) continue
      salesMap[fila.product_id] = Number(fila.cantidad || 0)
    }
    return salesMap
  }
  if (errorSumas) console.error('[queries] fn_tienda_ventas_web_por_producto:', errorSumas.message || errorSumas)
  const PAGE_SIZE = 1000
  let from = 0
  let hasMore = true
  while (hasMore) {
    // ORDER BY obligatorio: sin él, Postgres no garantiza el mismo orden entre
    // páginas y `range` repite o se salta filas (hay orgs con >4.000 líneas).
    const { data, error } = await (supabase as any)
      .from('web_order_items')
      .select('product_id, quantity, web_orders!inner(organization_id)')
      .eq('web_orders.organization_id', organizationId)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) {
      // Con la base lenta, relanzar la consulta en cada visita la hunde más
      // (incidente 2026-11-21). Se devuelve lo que haya (o vacío) y queda en
      // caché: la portada pierde el orden de «más vendidos» unos minutos y nada más.
      console.error('[queries] getWebSalesByProduct error:', error.message || error)
      break
    }
    for (const item of data || []) {
      if (item.product_id == null) continue
      salesMap[item.product_id] = (salesMap[item.product_id] || 0) + Number(item.quantity || 1)
    }
    hasMore = (data?.length || 0) === PAGE_SIZE
    from += PAGE_SIZE
  }
  return salesMap
}

/**
 * Ids de productos de LISTADO (padre o simple, nunca variante) con ventas web,
 * ordenados de más a menos vendido. Las ventas de una variante se suman a su
 * padre, que es lo que se muestra en la card.
 */
async function getBestSellerListingIds(
  supabase: ReturnType<typeof getSupabaseForPublicRead>,
  organizationId: number,
  max: number,
): Promise<number[]> {
  const salesMap = await getWebSalesByProduct(organizationId)
  const soldIds = Object.keys(salesMap).map(Number).filter(Number.isFinite)
  if (soldIds.length === 0) return []

  const listingSales: Record<number, number> = {}
  const CHUNK = 200
  for (let i = 0; i < soldIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('products')
      .select('id, parent_product_id')
      .eq('organization_id', organizationId)
      .in('id', soldIds.slice(i, i + CHUNK))
    if (error) {
      console.error('[queries] getBestSellerListingIds error:', error.message || error)
      continue
    }
    for (const row of (data || []) as any[]) {
      const listingId = row.parent_product_id ?? row.id
      listingSales[listingId] = (listingSales[listingId] || 0) + (salesMap[row.id] || 0)
    }
  }

  return Object.entries(listingSales)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([id]) => Number(id))
}

/**
 * Enriquece un listado de productos padre/simples con `has_variants`,
 * `variant_count` y `sales_count` (ventas propias + de variantes).
 */
async function enrichListing(
  supabase: ReturnType<typeof getSupabaseForPublicRead>,
  organizationId: number,
  products: any[],
): Promise<any[]> {
  if (!products || products.length === 0) return []
  const parentIds = products.filter((p: any) => p.is_parent).map((p: any) => p.id)
  const [variants, salesMap, conEleccion] = await Promise.all([
    getVariantChildrenByParent(supabase, parentIds),
    getWebSalesByProduct(organizationId),
    getProductosConEleccion(organizationId),
  ])
  const eleccion = new Set(conEleccion)
  // Índice padre → hijos para no recorrer childToParent por cada producto.
  const childrenOf: Record<number, number[]> = {}
  for (const [childId, parentId] of Object.entries(variants.childToParent)) {
    ;(childrenOf[parentId] ||= []).push(Number(childId))
  }
  return products.map((p: any) => ({
    ...p,
    has_variants: p.is_parent === true,
    variant_count: variantCountFor(p, variants),
    sales_count: (salesMap[p.id] || 0) + (childrenOf[p.id] || []).reduce((s, id) => s + (salesMap[id] || 0), 0),
    // Grupo obligatorio (acompañante…): «Elegir» en vez de «Agregar» (lib/products/modificadores.ts).
    requires_choice: eleccion.has(Number(p.id)),
  }))
}

/**
 * `enrichListing` para quien ya tiene los productos (favoritos: `getProductsByIdsCatalog` no
 * calcula `variant_count`, `sales_count` ni `requires_choice`). Misma consulta, sin copiarla.
 */
export async function enriquecerListadoPublico(organizationId: number, products: any[]): Promise<any[]> {
  return enrichListing(getSupabaseForPublicRead(), organizationId, products)
}

/**
 * Ids de productos con al menos un grupo de modificadores obligatorio con opciones activas.
 * Una consulta por organización (pocas filas: solo grupos `required` o con mínimo), cacheada
 * con el catálogo. Si falla, lista vacía: el servidor sigue exigiendo el grupo (422) y el
 * selector del detalle también; solo se pierde el aviso «Elegir» del listado.
 */
const getProductosConEleccionUncached = async (organizationId: number): Promise<number[]> => {
  if (!(await orgUsaModificadores(organizationId))) return []
  const supabase = getSupabaseForPublicRead() as any
  const { data, error } = await supabase
    .from('product_modifier_groups')
    .select('product_id, name, selection_mode, required, min_selections, max_selections, product_modifiers ( is_active )')
    .eq('organization_id', organizationId)
    .or('required.eq.true,min_selections.gt.0')
    .limit(5000)
  if (error) {
    console.error('[queries] getProductosConEleccion', { organizationId, error: error.message })
    return []
  }
  const ids = new Set<number>()
  for (const g of (data || []) as (GrupoReglas & { product_id: number })[]) {
    if (exigeEleccion([g])) ids.add(Number(g.product_id))
  }
  return Array.from(ids)
}

/**
 * Columnas de `products` que usan los listados del sitio.
 *
 * Sustituye a `*` en las consultas del catálogo. Se omiten `busqueda_nombre`,
 * `busqueda_marca` y `busqueda_descripcion`: son copias normalizadas para la
 * búsqueda de la base y pesaban un tercio de cada respuesta (medido en una
 * tienda de 4.368 productos: 1.339 kB con `*` frente a 882 kB sin ellas). El
 * sitio no las lee en ningún componente. Mantener el payload por debajo de
 * 2 MB importa: Next descarta de la caché de datos las entradas mayores.
 */
export const PRODUCT_LIST_COLUMNS = [
  'id', 'organization_id', 'sku', 'name', 'category_id', 'unit_code',
  'created_at', 'updated_at', 'description', 'barcode', 'status', 'tag_id',
  'parent_product_id', 'tax_id', 'is_parent', 'variant_data', 'uuid',
  'station', 'track_stock', 'is_composite', 'production_type', 'product_type',
  'brand', 'reference', 'track_serial', 'serial_pattern',
  'auto_generate_serial', 'warranty_months', 'rating_avg', 'reviews_count',
  'weight_kg', 'length_cm', 'width_cm', 'height_cm',
].join(', ')

/** Listado + columnas de venta por peso/medida, servicio y especificaciones (favoritos, re-pedidos, por id). */
export const PRODUCT_COLUMNS_POR_ID = [
  PRODUCT_LIST_COLUMNS,
  'service_type', 'sale_mode', 'qty_decimals', 'price_ref_qty', 'price_ref_unit_code', 'min_sale_qty', 'specifications',
].join(', ')

/**
 * Normaliza el array product_prices de un producto para que [0] sea el precio vigente.
 *
 * Problema: Supabase devuelve product_prices ordenado por id ASC (el más antiguo primero).
 * Cuando se actualiza el precio, se crea un nuevo registro, pero [0] sigue apuntando al viejo.
 *
 * Solución: reordenar para que el registro con effective_to IS NULL y mayor id quede primero.
 */
export function normalizeProductPrices<T extends { product_prices?: any[] }>(products: T[]): T[] {
  return products.map((p) => {
    if (!p.product_prices || !Array.isArray(p.product_prices) || p.product_prices.length <= 1) {
      return p
    }
    const sorted = [...p.product_prices].sort((a, b) => {
      // Primero los que tienen effective_to IS NULL (vigentes)
      const aActive = a.effective_to === null || a.effective_to === undefined ? 1 : 0
      const bActive = b.effective_to === null || b.effective_to === undefined ? 1 : 0
      if (aActive !== bActive) return bActive - aActive
      // Entre los vigentes, el de mayor id primero (más reciente)
      return b.id - a.id
    })
    return { ...p, product_prices: sorted }
  })
}

/**
 * Cuántos productos por categoría se consideran al buscar la imagen de respaldo.
 * Se recorren en orden de nombre y se usa la imagen del primero que tenga alguna.
 * Acota el coste: antes se traían las imágenes de TODOS los productos.
 */
const FALLBACK_IMAGE_CANDIDATES = 8

/**
 * Para categorías sin image_url, obtiene la imagen del primer producto
 * activo de esa categoría y la usa como fallback; si no tiene productos con
 * foto, la de un producto de sus subcategorías (cualquier profundidad).
 * Las categorías con image_url no cambian.
 */
async function enrichCategoriesWithFallbackImage(
  supabase: any,
  categories: any[]
): Promise<any[]> {
  // --- Contar productos activos por categoría (para show_count) ---
  // OJO: PostgREST corta las respuestas a 2.000 filas, así que este conteo ya
  // venía siendo incorrecto en organizaciones con más de 2.000 productos
  // activos. Se deja EXACTAMENTE igual para no cambiar el comportamiento aquí;
  // arreglarlo bien requiere agregar en base de datos, no contar filas en JS.
  const allCategoryIds = categories.map(c => c.id)
  const countMap: Record<number, number> = {}
  if (allCategoryIds.length > 0) {
    const { data: countData } = await supabase
      .from('products')
      .select('category_id')
      .in('category_id', allCategoryIds)
      .eq('status', 'active')
      .is('parent_product_id', null)
    for (const row of (countData || [])) {
      countMap[row.category_id] = (countMap[row.category_id] || 0) + 1
    }
  }

  const withoutImage = categories.filter(c => !c.image_url)

  // Si todas tienen imagen (o no hay categorías), solo agregar product_count
  if (withoutImage.length === 0 || allCategoryIds.length === 0) {
    return categories.map(c => ({ ...c, product_count: countMap[c.id] || 0 }))
  }

  const categoryIds = withoutImage.map(c => c.id)

  // 1) Foto de un producto directo (igual que antes).
  const fallbackMap: Record<number, string> = await directProductPhotoByCategory(supabase, categoryIds)

  // 2) Sin foto propia ni de productos directos: un producto de sus descendientes,
  //    a cualquier profundidad (p. ej. «Joyería» sin productos y «Joyería Hombre» con).
  //    El árbol de la org se trae UNA vez; luego una consulta de productos y otra de imágenes.
  const pending = withoutImage.filter(c => !fallbackMap[c.id])
  const orgIds = [...new Set(pending.map(c => c.organization_id).filter((o: any) => o != null))]
  if (pending.length > 0 && orgIds.length > 0) {
    const { data: tree } = await supabase
      .from('categories')
      .select('id, parent_id')
      .in('organization_id', orgIds)
      .eq('is_active', true)
      .order('display_order', { ascending: true })
      .order('rank', { ascending: true })
      .order('id', { ascending: true })

    const children = hijasPorPadre((tree || []) as NodoCategoria[])
    const alreadyQueried = new Set(categoryIds)
    const extraIds = new Set<number>()
    for (const c of pending) {
      for (const d of descendientesPorNivel(children, c.id)) {
        if (!alreadyQueried.has(d)) extraIds.add(d)
      }
    }
    if (extraIds.size > 0) {
      Object.assign(fallbackMap, await directProductPhotoByCategory(supabase, [...extraIds]))
    }
    Object.assign(fallbackMap, fotosDeRespaldo(pending, fallbackMap, children))
  }

  return categories.map(c =>
    !c.image_url && fallbackMap[c.id]
      ? { ...c, image_url: fallbackMap[c.id], product_count: countMap[c.id] || 0 }
      : { ...c, product_count: countMap[c.id] || 0 }
  )
}

/**
 * category_id → foto del primer producto directo (activo, sin padre, por nombre) que tenga
 * imagen. Dos consultas en total, sin importar cuántas categorías.
 */
async function directProductPhotoByCategory(
  supabase: any,
  categoryIds: number[]
): Promise<Record<number, string>> {
  const fallbackMap: Record<number, string> = {}
  if (categoryIds.length === 0) return fallbackMap

  // Candidatos a imagen de respaldo, en el mismo orden que antes (nombre asc).
  // Solo id y category_id; las imágenes se piden aparte para un puñado de candidatos.
  const { data: products } = await supabase
    .from('products')
    .select('id, category_id')
    .in('category_id', categoryIds)
    .eq('status', 'active')
    .is('parent_product_id', null)
    .order('name', { ascending: true })

  const candidatesByCategory: Record<number, number[]> = {}
  for (const product of (products || [])) {
    const list = (candidatesByCategory[product.category_id] ||= [])
    if (list.length < FALLBACK_IMAGE_CANDIDATES) list.push(product.id)
  }

  const candidateIds = Object.values(candidatesByCategory).flat()
  const imagesByProduct: Record<number, any[]> = {}

  if (candidateIds.length > 0) {
    const { data: images } = await supabase
      .from('product_images')
      .select(`
        product_id, storage_path, is_primary, display_order,
        shared_image_id,
        shared_images ( storage_path )
      `)
      .in('product_id', candidateIds)
      .eq('archivo_disponible', true)
      // El embed anterior llegaba ordenado por display_order; se replica para
      // que "la primera imagen" del producto siga siendo la misma de antes.
      .order('display_order', { ascending: true })

    for (const img of (images || [])) {
      (imagesByProduct[img.product_id] ||= []).push(img)
    }
  }

  for (const [catId, productIds] of Object.entries(candidatesByCategory)) {
    for (const productId of productIds) {
      const images = imagesByProduct[productId] || []
      const primary = images.find((img: any) => img.is_primary) || images[0]
      if (!primary) continue

      const path = primary.storage_path || primary.shared_images?.storage_path
      if (!path) continue

      fallbackMap[Number(catId)] = urlPublicaStorage(path, 'product-images', SUPABASE_URL)
      break
    }
  }
  return fallbackMap
}

/** Error de PostgREST «sin filas» (`.single()`), no un fallo de la base. */
function esErrorConsultaSinFilas(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  const code = error.code
  const msg = error.message || ''
  return code === 'PGRST116' || code === '425' || msg.includes('no rows')
}

/**
 * Obtiene una organización por su subdominio (busca en organization_domains)
 */
async function getOrganizationBySubdomainUncached(subdomain: string): Promise<OrganizationWithDetails | null> {
  const supabase = getSupabaseForPublicRead()
  const subdomainLower = subdomain.toLowerCase().trim()

  // PRIMERO: Buscar directamente en organizations.subdomain
  const { data: orgDirect, error: orgError } = await supabase
    .from('organizations')
    .select(`
      ${ORG_PUBLIC_COLUMNS},
      organization_types (*),
      website_settings (*)
    `)
    .ilike('subdomain', subdomainLower)
    .limit(1)

  // Si hay error de conexion, lanzar para que unstable_cache NO cachee null.
  if (orgError) throw orgError

  if (orgDirect && orgDirect.length > 0) {
    return orgDirect[0] as OrganizationWithDetails
  }
  
  // SEGUNDO: Buscar en organization_domains
  const host = `${subdomainLower}.goadmin.io`
  
  const { data: domainData, error: domainError } = await supabase
    .from('organization_domains')
    .select('organization_id')
    .ilike('host', host)
    .eq('is_active', true)
    .limit(1)

  // Fallo de la base: lanzar para que unstable_cache NO cachee «no existe».
  if (domainError && !esErrorConsultaSinFilas(domainError)) throw domainError
  if (!domainData || domainData.length === 0) {
    return null
  }
  
  const orgId = (domainData[0] as { organization_id: number }).organization_id
  
  // Obtener la organización completa
  const { data, error } = await supabase
    .from('organizations')
    .select(`
      ${ORG_PUBLIC_COLUMNS},
      organization_types (*),
      website_settings (*)
    `)
    .eq('id', orgId)
    .limit(1)
  
  // Fallo de la base: lanzar para que unstable_cache NO cachee «no existe».
  if (error) throw error
  if (!data || data.length === 0) return null
  return data[0] as OrganizationWithDetails
}

/**
 * Obtiene una organización por dominio personalizado
 */
async function getOrganizationByCustomDomainUncached(domain: string): Promise<OrganizationWithDetails | null> {
  const supabase = getSupabaseForPublicRead()

  // Primero buscar en organization_domains
  const { data: domainData, error: domainError } = await supabase
    .from('organization_domains')
    .select('organization_id')
    .eq('host', domain)
    .eq('is_active', true)
    .eq('status', 'verified')
    .single()

  // Si hay error de conexion (BD caida), lanzar para que unstable_cache NO cachee null.
  // Si es un 404/425 (no encontrado), devolver null (si se cachea, esta bien).
  if (domainError && !esErrorConsultaSinFilas(domainError)) throw domainError
  if (!domainData) return null
  
  const orgId = (domainData as { organization_id: number }).organization_id
  
  // Luego obtener la organización completa
  const { data, error } = await supabase
    .from('organizations')
    .select(`
      ${ORG_PUBLIC_COLUMNS},
      organization_types (*),
      website_settings (*)
    `)
    .eq('id', orgId)
    .limit(1)

  // Fallo de la base: lanzar para que unstable_cache NO cachee «no existe».
  if (error) throw error
  if (!data || data.length === 0) return null
  return data[0] as OrganizationWithDetails
}

/**
 * Obtiene una organización por host (subdominio o dominio personalizado)
 * El host puede ser:
 * - Un subdominio simple: "miempresa"
 * - Un host completo: "miempresa.goadmin.io"
 * - Un dominio personalizado: "www.miempresa.com"
 */
// cache() deduplica llamadas dentro del mismo request (layout + page + generateMetadata)
export const getOrganizationByHost = cache(async (identifier: string): Promise<OrganizationWithDetails | null> => {
  if (!identifier) return null
  
  // Si el identificador no contiene punto, es un subdominio simple
  if (!identifier.includes('.')) {
    return getOrganizationBySubdomain(identifier)
  }
  
  // Verificar si es un subdominio del sistema (*.goadmin.io)
  const systemDomains = ['goadmin.io', 'localhost']
  const isSystemSubdomain = systemDomains.some(d => identifier.includes(d))
  
  if (isSystemSubdomain) {
    // Extraer el subdominio del host completo
    const subdomain = identifier.split('.')[0]
    if (subdomain === 'localhost' || subdomain === 'www') {
      return null
    }
    return getOrganizationBySubdomain(subdomain)
  }
  
  // Es un dominio personalizado
  return getOrganizationByCustomDomain(identifier)
})

/**
 * Obtiene los ids de las sucursales cuyo inventario surte la tienda web.
 *
 * Devuelve `null` si la organización no tiene ninguna sucursal marcada, para que
 * el sitio siga usando el inventario de todas las sucursales (comportamiento previo).
 */
/** Fallo de una consulta guardada con `cacheStructural`: se lanza para que no se guarde un vacío. */
class ErrorConsultaGuardada extends Error {}

const leerWebStockBranchIds = async (organizationId: number): Promise<number[] | null> => {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('branches')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('is_web_stock_source', true)

  if (error) throw new ErrorConsultaGuardada(error.message)
  if (!data || data.length === 0) return null
  return data.map((b: any) => b.id as number)
}

// Solo decide de qué sucursales se MUESTRA el inventario (listados y ficha); el pedido lee
// `branches` por su cuenta. Se guarda un minuto entre peticiones: el 2026-11-24 era la consulta
// más repetida de la tienda (~23.000 al día, una o más por cada petición).
const getWebStockBranchIdsGuardada = cacheStructural('getWebStockBranchIds', leerWebStockBranchIds, CONTENT_TTL)

export const getWebStockBranchIds = cache(async (organizationId: number): Promise<number[] | null> => {
  try {
    return await getWebStockBranchIdsGuardada(organizationId)
  } catch {
    // Fallo de la base: como antes, `null` (inventario de todas las sucursales) y sin guardarlo.
    return null
  }
})

/**
 * ¿La organización tiene algún grupo de modificadores? Los modificadores son de restaurantes; una
 * tienda sin ninguno consultaba igual la tabla en cada ficha (~27.000 consultas al día el
 * 2026-11-24, todas vacías). Se guarda un minuto: el primer grupo que cree un negocio tarda como
 * mucho eso en verse en el sitio, igual que cualquier otro contenido.
 */
const orgUsaModificadoresGuardada = cacheStructural(
  'orgUsaModificadores',
  async (organizationId: number): Promise<boolean> => {
    const { data, error } = await getSupabaseForPublicRead()
      .from('product_modifier_groups')
      .select('id')
      .eq('organization_id', organizationId)
      .limit(1)
    if (error) throw new ErrorConsultaGuardada(error.message)
    return (data ?? []).length > 0
  },
  CONTENT_TTL,
)

/** Ante un fallo responde `true`: se consulta la tabla como antes y nada deja de mostrarse. */
async function orgUsaModificadores(organizationId: number): Promise<boolean> {
  try {
    return await orgUsaModificadoresGuardada(organizationId)
  } catch {
    return true
  }
}

/**
 * Obtiene los productos de una organización para mostrar en el sitio.
 * F3: acepta `branchId` opcional para filtrar por categorías visibles del outlet.
 */
/** Lote por consulta y tope del listado general (/productos pide el tope; la portada, 500). */
const PRODUCT_LIST_PAGE = 500
export const PRODUCT_LIST_MAX = 2000

/** Error de consulta del catálogo: se lanza dentro de la caché para que no se guarde un vacío. */
class ErrorConsultaCatalogo extends Error {}

const getOrganizationProductsUncached = async (organizationId: number, limit = 12, branchId?: number | null, offset = 0) => {
  const supabase = getSupabaseForPublicRead()

  // F3: filtrar categorías permitidas según la regla de branch_id.
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return []
  // Carta por sede: null sin sede (sin cambios).
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)

  // Paquete 5-nov E: con `limit` > 500 se pagina por id en lotes de 500 (antes un solo
  // `.limit(limit)`); el listado /productos ya no se corta en silencio en 500.
  const consulta = () => {
    let query = supabase
      .from('products')
      .select(`
        ${PRODUCT_LIST_COLUMNS},
        product_prices (id, price, compare_price, effective_to),
        product_images (
          id,
          storage_path,
          is_primary,
          display_order,
          shared_image_id,
          shared_images (
            storage_path
          )
        ),
        stock_levels (
          branch_id,
          qty_on_hand,
          qty_reserved
        )
      `)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .is('parent_product_id', null)

    if (allowedCategoryIds) {
      query = query.in('category_id', allowedCategoryIds)
    }
    return excluirNoListados(query, cartaSede)

  }

  // Orden estable antes del límite: con más productos que el límite, siempre salen los mismos.
  const tope = Math.max(1, Math.min(Math.floor(limit) || 12, PRODUCT_LIST_MAX))
  const data: any[] = []
  const inicio = Math.max(0, Math.floor(offset) || 0)
  for (let desde = inicio; desde < inicio + tope; desde += PRODUCT_LIST_PAGE) {
    const hasta = Math.min(desde + PRODUCT_LIST_PAGE, inicio + tope) - 1
    const { data: lote, error } = await consulta().order('id', { ascending: true }).range(desde, hasta)
    if (error) {
      // Antes: `if (error) return []` mudo, y ese vacío quedaba 30 s en la caché del catálogo
      // («No hay productos disponibles aún» en la portada). Ahora se registra y se lanza:
      // unstable_cache no guarda los errores y quien llama decide qué mostrar.
      console.error('[queries] getOrganizationProducts falló', { organizationId, limit, branchId, desde, error: error.message, code: (error as any).code })
      throw new ErrorConsultaCatalogo(error.message)
    }
    const filas = (lote || []) as any[]
    data.push(...filas)
    if (filas.length < hasta - desde + 1) break
  }

  // F3: cuando hay outlet activo, el stock se filtra solo por ese branch.
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)

  // Variantes (para "Elegir" y el badge) y ventas (para ordenar por vendidos).
  // Descripción recortada: la entrada de caché queda < 2 MB (ver descripcionListado.ts).
  return recortarDescripciones(aplicarCartaSede(filterStockByBranches(
    normalizeProductPrices(await enrichListing(supabase, organizationId, data || [])),
    stockBranchIds
  ), cartaSede))
}

/**
 * Productos activos de unas categorías, sin el tope de 500 del listado general.
 * Mismo select, stock y carta que `getOrganizationProducts`. Tope 1000 para no
 * repetir el incidente de cargar el catálogo entero en la portada.
 */
const getOrganizationProductsInCategoriesUncached = async (
  organizationId: number,
  categoryIds: number[],
  branchId?: number | null,
) => {
  const pedidos = [...new Set(categoryIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
  if (pedidos.length === 0) return []
  const supabase = getSupabaseForPublicRead()

  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return []
  const efectivos = allowedCategoryIds
    ? pedidos.filter((id) => allowedCategoryIds.includes(id))
    : pedidos
  if (efectivos.length === 0) return []

  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  let query = supabase
    .from('products')
    .select(`
      ${PRODUCT_LIST_COLUMNS},
      product_prices (id, price, compare_price, effective_to),
      product_images (
        id,
        storage_path,
        is_primary,
        display_order,
        shared_image_id,
        shared_images (
          storage_path
        )
      ),
      stock_levels (
        branch_id,
        qty_on_hand,
        qty_reserved
      )
    `)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .is('parent_product_id', null)
    .in('category_id', efectivos)

  query = excluirNoListados(query, cartaSede)
  const { data, error } = await query.order('id', { ascending: true }).limit(1000)
  if (error) return []

  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)

  return recortarDescripciones(aplicarCartaSede(filterStockByBranches(
    normalizeProductPrices(await enrichListing(supabase, organizationId, data || [])),
    stockBranchIds,
  ), cartaSede))
}

/**
 * Listado de una sección `products_grid` cuando pide fuente, tope o paginación.
 * Filtra en la base (`.in` / `.range`), no sobre el corte de 500 de la página.
 */
export async function getListadoSeccion(
  organizationId: number,
  branchId: number | null | undefined,
  pedido: PedidoListado,
  categorias: { id: number; parent_id: number | null }[],
  desde = 0,
  categoriaVisitante?: number | null,
): Promise<{ products: any[]; total: number }> {
  const supabase = getSupabaseForPublicRead()
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return { products: [], total: 0 }
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  const limite = Math.min(100, Math.max(4, pedido.limit))
  const inicio = Math.max(0, desde)
  if (pedido.max != null && inicio >= pedido.max) return { products: [], total: 0 }

  let categoryIds: number[] | null = null
  if (pedido.source === 'categories' && pedido.categoryIds.length > 0) {
    categoryIds = expandirCategorias(pedido.categoryIds, categorias, pedido.includeSubcategories)
    if (allowedCategoryIds) categoryIds = categoryIds.filter((id) => allowedCategoryIds.includes(id))
    if (categoryIds.length === 0) return { products: [], total: 0 }
  } else if (allowedCategoryIds) {
    categoryIds = allowedCategoryIds
  }
  if (categoriaVisitante && categoriaVisitante > 0) {
    if (categoryIds && !categoryIds.includes(categoriaVisitante)) return { products: [], total: 0 }
    categoryIds = [categoriaVisitante]
  }
  if (pedido.source === 'manual' && pedido.productIds.length === 0) return { products: [], total: 0 }

  let idsOrden: number[] | null = null
  if (pedido.source === 'best_sellers') {
    idsOrden = await getBestSellerListingIds(supabase, organizationId, 200)
    if (idsOrden.length === 0) return { products: [], total: 0 }
  }

  let query = supabase
    .from('products')
    .select(`
      ${PRODUCT_LIST_COLUMNS},
      categories ( id, name ),
      product_prices (id, price, compare_price, effective_to),
      product_images ( id, storage_path, is_primary, display_order, shared_image_id, shared_images ( storage_path ) ),
      stock_levels ( branch_id, qty_on_hand, qty_reserved )
    `, { count: 'exact' })
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .is('parent_product_id', null)

  if (categoryIds) query = query.in('category_id', categoryIds.slice(0, 200))
  if (pedido.source === 'manual') query = query.in('id', pedido.productIds.slice(0, 100))
  const finIds = pedido.max != null ? Math.min(inicio + limite, pedido.max) : inicio + limite
  if (idsOrden) query = query.in('id', idsOrden.slice(inicio, finIds))
  if (pedido.source === 'new') {
    const desdeFecha = new Date(Date.now() - pedido.days * 86400000).toISOString()
    query = query.gte('created_at', desdeFecha)
  }
  query = excluirNoListados(query, cartaSede)

  if (pedido.sort === 'name') query = query.order('name', { ascending: true })
  else if (pedido.sort === 'newest' || pedido.source === 'new') query = query.order('created_at', { ascending: false })
  else query = query.order('id', { ascending: true })

  const fin = pedido.max != null ? Math.min(inicio + limite, pedido.max) - 1 : inicio + limite - 1
  const consulta = idsOrden
    ? query
    : query.range(inicio, fin)
  const { data, error, count } = await consulta
  if (error || !data) return { products: [], total: 0 }

  let filas = data as any[]
  // compare_price vive en product_prices: no hay un predicado SQL estable, así que
  // la página de ofertas se recorta después del range (el total puede sobrar).
  if (pedido.source === 'offers') {
    filas = filas.filter((p) => {
      const precio = p.product_prices?.[0]
      return precio && Number(precio.compare_price) > Number(precio.price)
    })
  }
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  let products = aplicarCartaSede(filterStockByBranches(
    normalizeProductPrices(await enrichListing(supabase, organizationId, filas)),
    stockBranchIds,
  ), cartaSede)
  if (pedido.excludeOutOfStock) products = products.filter((p) => !isOutOfStock(p))
  if (pedido.sort === 'price_asc') products.sort((a, b) => Number(a.product_prices?.[0]?.price || 0) - Number(b.product_prices?.[0]?.price || 0))
  if (pedido.sort === 'price_desc') products.sort((a, b) => Number(b.product_prices?.[0]?.price || 0) - Number(a.product_prices?.[0]?.price || 0))
  if (pedido.sort === 'manual' && pedido.productIds.length > 0) {
    const pos = new Map(pedido.productIds.map((id, i) => [id, i]))
    products.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9))
  } else if (idsOrden && (pedido.sort === 'default' || pedido.sort === 'sales')) {
    const pos = new Map(idsOrden.map((id, i) => [id, i]))
    products.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9))
  }
  products = await anexarAtributos(supabase, organizationId, products)
  const crudo = idsOrden ? idsOrden.length : (count ?? products.length)
  const total = pedido.max != null ? Math.min(crudo, pedido.max) : crudo
  return { products, total }
}

/** Talla y color de las variantes, solo para el listado que ya pidió la sección. */
async function anexarAtributos(supabase: ReturnType<typeof getSupabaseForPublicRead>, organizationId: number, products: any[]): Promise<any[]> {
  const padres = products.filter((p) => p?.is_parent).map((p) => p.id as number).slice(0, 100)
  if (padres.length === 0) return products
  const { data, error } = await supabase
    .from('products')
    .select('parent_product_id, variant_data')
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .in('parent_product_id', padres)
    .limit(1000)
  if (error || !data?.length) return products
  const mapa = new Map<number, Record<string, string[]>>()
  for (const fila of data as { parent_product_id: number; variant_data: unknown }[]) {
    const datos = fila.variant_data
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) continue
    const grupo = mapa.get(fila.parent_product_id) ?? {}
    for (const [nombre, valor] of Object.entries(datos)) {
      if (typeof valor !== 'string' || !valor.trim()) continue
      const lista = grupo[nombre] ?? []
      if (!lista.includes(valor)) lista.push(valor)
      grupo[nombre] = lista
    }
    mapa.set(fila.parent_product_id, grupo)
  }
  if (mapa.size === 0) return products
  return products.map((p) => (mapa.has(p.id) ? { ...p, atributos: mapa.get(p.id) } : p))
}

/**
 * Obtiene productos en oferta (compare_price > price), ordenados por ventas.
 * F3: acepta `branchId` opcional para filtrar por categorías visibles del outlet.
 */
const getOfferProductsUncached = async (organizationId: number, limit = 500, branchId?: number | null) => {
  const supabase = getSupabaseForPublicRead()

  // F3: filtrar categorías permitidas según la regla de branch_id.
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return []

  const OFFER_SELECT = `
      ${PRODUCT_LIST_COLUMNS},
      categories ( id, name, slug ),
      product_prices (id, price, compare_price, effective_to),
      product_images (
        id, storage_path, is_primary, display_order, shared_image_id,
        shared_images ( storage_path )
      ),
      stock_levels ( branch_id, qty_on_hand, qty_reserved )
    `
  const baseQuery = () => {
    let q = supabase
      .from('products')
      .select(OFFER_SELECT)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .is('parent_product_id', null)
    if (allowedCategoryIds) q = q.in('category_id', allowedCategoryIds)
    return q
  }

  // 1. Candidatos. Las tiendas grandes tienen miles de productos y aquí solo
  //    caben 500 antes de ordenar por vendidos, así que la ELECCIÓN de esos 500
  //    decide qué se ve. Regla: primero TODOS los que han vendido algo (propio
  //    o por sus variantes), después se completa con los más recientes.
  //    Antes se tomaban 500 sin orden (subconjunto aleatorio) y luego 500
  //    recientes: en ambos casos el más vendido de una tienda podía quedarse
  //    fuera (org 145: 152 vendidos, producto nº 4.330 por antigüedad).
  const bestSellerIds = await getBestSellerListingIds(supabase, organizationId, limit)

  const products: any[] = []
  const seen = new Set<number>()
  const IDS_PER_QUERY = 200 // mantiene la URL de PostgREST acotada
  for (let i = 0; i < bestSellerIds.length; i += IDS_PER_QUERY) {
    const { data, error } = await baseQuery().in('id', bestSellerIds.slice(i, i + IDS_PER_QUERY))
    if (error) {
      console.error('[queries] getOfferProducts best sellers error:', error.message || error)
      continue
    }
    for (const p of (data || []) as any[]) if (!seen.has(p.id)) { seen.add(p.id); products.push(p) }
  }

  const { data: recent, error } = await baseQuery()
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(500)
  if (error && products.length === 0) return []
  for (const p of (recent || []) as any[]) if (!seen.has(p.id)) { seen.add(p.id); products.push(p) }

  if (products.length === 0) return []

  // Normalizar precios para que [0] sea el vigente. Con sede, la carta va antes del filtro de
  // ofertas: la oferta se decide contra el precio que de verdad se muestra en esa sede.
  const normalized = aplicarCartaSede(
    normalizeProductPrices(products),
    await getCartaSedeParaListado(organizationId, branchId)
  )

  // 2. Filtrar solo los que tienen compare_price > price
  const offers = normalized.filter((p: any) => {
    const pp = p.product_prices?.[0]
    if (!pp) return false
    return pp.compare_price && Number(pp.compare_price) > Number(pp.price)
  })

  if (offers.length === 0) return []

  // 3. Variantes (para "Elegir") y ventas propias + de variantes.
  const enriched = await enrichListing(supabase, organizationId, offers)

  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)

  // 4. Ordenar por ventas (descendente) y limitar
  return recortarDescripciones(filterStockByBranches(enriched, stockBranchIds)
    .sort((a: any, b: any) => b.sales_count - a.sales_count)
    .slice(0, limit))
}

/**
 * Obtiene los servicios de una organización (usando productos tipo servicio).
 * F3: acepta `branchId` opcional para filtrar por categorías visibles del outlet.
 */
export async function getOrganizationServices(organizationId: number, limit = 12, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  // F3: filtrar categorías permitidas según la regla de branch_id.
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return []

  // Los servicios se manejan como productos con unit_code 'SV' (Servicio). Columnas
  // explícitas (no `*`): la sección `services_list` lo guarda en la caché del catálogo.
  let query = supabase
    .from('products')
    .select(`
      ${PRODUCT_LIST_COLUMNS},
      product_prices (id, price, compare_price, effective_to)
    `)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('unit_code', 'SV')
    .eq('status', 'active')

  if (allowedCategoryIds) {
    query = query.in('category_id', allowedCategoryIds)
  }

  const { data, error } = await query.limit(limit)

  if (error) return []
  return aplicarCartaSede(
    normalizeProductPrices(data || []),
    await getCartaSedeParaListado(organizationId, branchId)
  )
}

// getOrganizationSpaces movida más abajo con soporte de imágenes y servicios

/**
 * Obtiene las sucursales de una organización
 */
async function getOrganizationBranchesUncached(organizationId: number) {
  const supabase = getSupabaseForPublicRead()
  
  const { data, error } = await supabase
    .from('branches')
    .select(BRANCH_PUBLIC_COLUMNS)
    .eq('organization_id', organizationId)
    .eq('is_active', true)

  if (error) return []
  return data || []
}

/**
 * Obtiene las categorías de productos de una organización.
 * F3: acepta `branchId` opcional. undefined = no filtrar (backward compat),
 * null = solo globales, X = outlet X + globales.
 */
async function getOrganizationCategoriesUncached(organizationId: number, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('categories')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)

  // Regla de filtro branch_id (F1 §5.0)
  if (branchId === null) {
    query = query.is('branch_id', null)
  } else if (branchId !== undefined) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`)
  }
  // branchId === undefined → no filtrar (backward compat)

  const { data, error } = await query
    .order('display_order', { ascending: true })
    .order('rank', { ascending: true })

  if (error) return []
  return enrichCategoriesWithFallbackImage(supabase, data || [])
}

/**
 * Obtiene productos por categoría.
 * F3: acepta `branchId` opcional; valida que la categoría sea visible para el outlet.
 */
async function getProductsByCategoryUncached(organizationId: number, categoryId: number, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  // F3: si hay branchId, validar que la categoría sea visible para ese outlet
  if (typeof branchId === 'number') {
    const { data: cat } = await (supabase as any)
      .from('categories')
      .select('id, branch_id')
      .eq('organization_id', organizationId)
      .eq('id', categoryId)
      .eq('is_active', true)
      .maybeSingle()
    if (!cat || (cat.branch_id !== null && cat.branch_id !== branchId)) {
      return [] // categoría no visible para este outlet
    }
  }

  const { data, error } = await supabase
    .from('products')
    .select(`${PRODUCT_LIST_COLUMNS}, product_prices (id, price, compare_price, effective_to), stock_levels ( branch_id, qty_on_hand, qty_reserved )`)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('category_id', categoryId)
    .eq('status', 'active')
    .is('parent_product_id', null)

  if (error) return []
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  return aplicarCartaSede(
    filterStockByBranches(normalizeProductPrices(data || []), stockBranchIds),
    await getCartaSedeParaListado(organizationId, branchId)
  )
}

/**
 * Obtiene productos con imagen para varias categorías a la vez.
 * Devuelve un mapa `categoryId -> products[]` (F7.2 preview de banners).
 * Incluye `product_images` para resolver la miniatura en el preview.
 * F3: acepta `branchId` opcional para filtrar los categoryIds a los visibles del outlet.
 */
const getProductsByCategoryIdsUncached = async (
  organizationId: number,
  categoryIds: number[],
  limitPerCategory = 12,
  branchId?: number | null,
): Promise<Record<number, any[]>> => {
  if (categoryIds.length === 0) return {}
  const supabase = getSupabaseForPublicRead()

  // F3: si hay branchId, filtrar los categoryIds a solo los visibles del outlet
  let effectiveCategoryIds = categoryIds
  if (typeof branchId === 'number') {
    const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
    if (allowedCategoryIds === null || allowedCategoryIds.length === 0) return {}
    // Intersectar los categoryIds solicitados con los permitidos
    const allowedSet = new Set(allowedCategoryIds)
    effectiveCategoryIds = categoryIds.filter(id => allowedSet.has(id))
    if (effectiveCategoryIds.length === 0) return {}
  }

  const { data, error } = await supabase
    .from('products')
    .select(`
      ${PRODUCT_LIST_COLUMNS},
      product_prices (id, price, compare_price, effective_to),
      product_images (
        id,
        storage_path,
        is_primary,
        shared_images ( storage_path )
      )
    `)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .in('category_id', effectiveCategoryIds)
    .eq('status', 'active')
    .is('parent_product_id', null)

  if (error || !data) return {}

  // Carta por sede: los ocultos no ocupan hueco en el límite por categoría.
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  const map: Record<number, any[]> = {}
  const filas: any[] = cartaSede
    ? aplicarCartaSede(normalizeProductPrices(data as any[]), cartaSede)
    : data // sin sede: exactamente como antes (sin normalizar aquí)
  filas.forEach((p: any) => {
    if (!map[p.category_id]) map[p.category_id] = []
    if (map[p.category_id].length < limitPerCategory) {
      map[p.category_id].push(p)
    }
  })
  // Variantes y ventas solo de los que se van a mostrar (antes no se
  // calculaban y los padres salían con "Agregar").
  const shown = Object.values(map).flat()
  const enriched = await enrichListing(supabase, organizationId, shown)
  const byId = new Map<number, any>(enriched.map((p: any) => [p.id, p]))
  for (const catId of Object.keys(map)) {
    map[Number(catId)] = map[Number(catId)].map((p: any) => byId.get(p.id) || p)
  }
  return map
}

/**
 * Obtiene páginas del sitio por ids (F7.1 enlace tipado a página).
 * Devuelve un mapa `pageId -> { slug, title }` para resolver `/{slug}`.
 */
async function getWebsitePagesByIdsUncached(
  organizationId: number,
  pageIds: string[],
): Promise<Record<string, { slug: string; title: string }>> {
  if (pageIds.length === 0) return {}
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('website_pages')
    .select('id, slug, title')
    .eq('organization_id', organizationId)
    .in('id', pageIds)
    .eq('is_published', true)

  if (error || !data) return {}
  const map: Record<string, { slug: string; title: string }> = {}
  data.forEach((p: any) => {
    map[p.id] = { slug: p.slug, title: p.title }
  })
  return map
}
async function getCategoryBySlugUncached(organizationId: number, slug: string, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('categories')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('slug', slug)
    .eq('is_active', true)

  // F3-R3: filtrar por branchId del outlet
  if (branchId === null) {
    query = query.is('branch_id', null)
  } else if (branchId !== undefined) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`)
  }

  const { data, error } = await query.single()

  if (error || !data) return null
  const [enriched] = await enrichCategoriesWithFallbackImage(supabase, [data])
  return enriched as any
}

/**
 * Obtiene subcategorías de una categoría padre
 */
async function getSubcategoriesUncached(organizationId: number, parentId: number, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('categories')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('parent_id', parentId)
    .eq('is_active', true)

  // F3-R3: filtrar por branchId del outlet
  if (branchId === null) {
    query = query.is('branch_id', null)
  } else if (branchId !== undefined) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`)
  }

  const { data, error } = await query.order('rank', { ascending: true })

  if (error) return []
  return enrichCategoriesWithFallbackImage(supabase, data || [])
}

/** Ids de listado por tanda. PostgREST corta en 1.000 filas; sin embeds no se infla. */
const IDS_POR_PAGINA_LISTADO = 1000
const TOPE_PAGINAS_IDS = 40

/**
 * Nombre, más recientes, o nombre como base de «más vendidos».
 * Precio menor/mayor sigue en nombre: el listado anterior no ordenaba por precio.
 */
function ordenarConsultaIds(query: any, sort: string) {
  if (sort === 'name_desc') {
    return query.order('name', { ascending: false }).order('id', { ascending: false })
  }
  if (sort === 'newest') {
    return query.order('created_at', { ascending: false }).order('id', { ascending: false })
  }
  return query.order('name', { ascending: true }).order('id', { ascending: true })
}

/** Orden por precio vigente, estable (exportado para el verify). */
export function ordenarPorPrecio<T extends { id: number }>(filas: readonly T[], precios: ReadonlyMap<number, number>, sort: 'price_asc' | 'price_desc'): T[] {
  const signo = sort === 'price_asc' ? 1 : -1
  return filas
    .map((f, i) => ({ f, i, p: precios.get(f.id) ?? 0 }))
    .sort((a, b) => (a.p - b.p) * signo || a.i - b.i)
    .map((x) => x.f)
}

/**
 * Ids con un precio vigente, con ese precio (el menor si hubiera dos vigentes): con él se ordena
 * «Precio: menor a mayor» / «mayor a menor». Lanza si la lectura falla: no se cachea un total a medias.
 */
async function idsConPrecioVigente(
  supabase: ReturnType<typeof getSupabaseForPublicRead>,
  ids: number[],
): Promise<Map<number, number>> {
  const vigentes = new Map<number, number>()
  const CHUNK = 150
  for (let i = 0; i < ids.length; i += CHUNK) {
    const lote = ids.slice(i, i + CHUNK)
    let desde = 0
    while (true) {
      const { data, error } = await supabase
        .from('product_prices')
        .select('product_id, price')
        .in('product_id', lote)
        .is('effective_to', null)
        .order('product_id', { ascending: true })
        .range(desde, desde + IDS_POR_PAGINA_LISTADO - 1)
      if (error) throw new Error(error.message || 'product_prices')
      for (const fila of (data || []) as { product_id: number; price: number | string | null }[]) {
        const id = Number(fila.product_id)
        const precio = Number.isFinite(Number(fila.price)) ? Number(fila.price) : 0
        const previo = vigentes.get(id)
        if (previo === undefined || precio < previo) vigentes.set(id, precio)
      }
      if (!data || data.length < IDS_POR_PAGINA_LISTADO) break
      desde += IDS_POR_PAGINA_LISTADO
    }
  }
  return vigentes
}

/**
 * Ids del listado, ya filtrados y ordenados. Sin número de página: todas las
 * páginas comparten esta lista y por eso el total no cambia al paginar.
 *
 * Lanza si la base falla, para no guardar un total vacío durante el TTL.
 */
async function getOrdenListadoCategoriaUncached(
  organizationId: number,
  categoryId: number,
  sort: string,
  subcategoryId: number | null,
  branchId: number | null,
): Promise<number[]> {
  const supabase = getSupabaseForPublicRead()

  if (typeof branchId === 'number') {
    const { data: parentCat, error: errorPadre } = await (supabase as any)
      .from('categories')
      .select('id, branch_id')
      .eq('organization_id', organizationId)
      .eq('id', categoryId)
      .eq('is_active', true)
      .maybeSingle()
    if (errorPadre) throw new Error(errorPadre.message || 'categories')
    if (!parentCat || (parentCat.branch_id !== null && parentCat.branch_id !== branchId)) {
      return []
    }
  }

  let categoryIds = [categoryId]
  if (subcategoryId == null) {
    let subQuery = supabase
      .from('categories')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('parent_id', categoryId)
      .eq('is_active', true)
    if (typeof branchId === 'number') {
      subQuery = subQuery.or(`branch_id.is.null,branch_id.eq.${branchId}`)
    }
    const { data: subs, error: errorSubs } = await subQuery
    if (errorSubs) throw new Error(errorSubs.message || 'subcategories')
    if (subs && subs.length > 0) {
      categoryIds = [...categoryIds, ...subs.map((s: { id: number }) => s.id)]
    }
  } else {
    if (typeof branchId === 'number') {
      const { data: subCat, error: errorSub } = await (supabase as any)
        .from('categories')
        .select('id, branch_id')
        .eq('organization_id', organizationId)
        .eq('id', subcategoryId)
        .eq('is_active', true)
        .maybeSingle()
      if (errorSub) throw new Error(errorSub.message || 'subcategory')
      if (!subCat || (subCat.branch_id !== null && subCat.branch_id !== branchId)) {
        return []
      }
    }
    categoryIds = [subcategoryId]
  }

  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  const ocultos = new Set(idsNoListados(cartaSede))
  const filas: { id: number; is_parent: boolean }[] = []
  const vistos = new Set<number>()

  for (let pagina = 0; pagina < TOPE_PAGINAS_IDS; pagina += 1) {
    const desde = pagina * IDS_POR_PAGINA_LISTADO
    let query = supabase
      .from('products')
      .select('id, is_parent')
      .eq('organization_id', organizationId)
      .in('category_id', categoryIds)
      .eq('status', 'active')
      .is('parent_product_id', null)
    query = excluirNoListados(query, cartaSede)
    const { data, error } = await ordenarConsultaIds(query, sort)
      .range(desde, desde + IDS_POR_PAGINA_LISTADO - 1)
    if (error) throw new Error(error.message || 'products')
    const lote = (data || []) as { id: number; is_parent: boolean | null }[]
    for (const fila of lote) {
      const id = Number(fila.id)
      if (vistos.has(id) || ocultos.has(id)) continue
      vistos.add(id)
      filas.push({ id, is_parent: fila.is_parent === true })
    }
    if (lote.length < IDS_POR_PAGINA_LISTADO) break
    if (pagina === TOPE_PAGINAS_IDS - 1) {
      console.error('[queries] getOrdenListadoCategoria alcanzó el tope de ids', { organizationId, categoryId })
    }
  }

  if (filas.length === 0) return []
  const vigentes = await idsConPrecioVigente(supabase, filas.map((f) => f.id))
  const conPrecio = filas.filter((f) => vigentes.has(f.id))
  if (conPrecio.length === 0) return []
  // «Precio: menor a mayor» / «mayor a menor»: antes caían al orden por nombre. Empates: el orden por
  // nombre de la consulta (sort estable).
  if (sort === 'price_asc' || sort === 'price_desc') {
    return ordenarPorPrecio(conPrecio, vigentes, sort).map((f) => f.id)
  }
  if (sort !== 'best_selling') return conPrecio.map((f) => f.id)

  const salesMap = await getWebSalesByProduct(organizationId)
  let hijoAPadre: Record<number, number> = {}
  if (Object.keys(salesMap).length > 0) {
    const padres = conPrecio.filter((f) => f.is_parent).map((f) => f.id)
    if (padres.length > 0) {
      hijoAPadre = (await getVariantChildrenByParent(supabase, padres)).childToParent
    }
  }
  const ventas = ventasConHijos(conPrecio.map((f) => f.id), salesMap, hijoAPadre)
  return ordenarPorVentasEstable(conPrecio, ventas).map((f) => f.id)
}

const SELECT_FICHA_LISTADO = `
  ${PRODUCT_LIST_COLUMNS},
  product_prices (id, price, compare_price, effective_to),
  product_images (
    id, storage_path, is_primary, display_order,
    shared_image_id,
    shared_images ( storage_path )
  ),
  stock_levels ( branch_id, qty_on_hand, qty_reserved )
`

/**
 * Fichas de una página (precio, foto, stock), en el orden de `ids`.
 * Se cachea por esos ids. El total de la categoría no vive aquí.
 */
async function getFichasListadoCategoriaUncached(
  organizationId: number,
  ids: number[],
  branchId: number | null,
) {
  if (ids.length === 0) return []
  const supabase = getSupabaseForPublicRead()
  const { data, error } = await supabase
    .from('products')
    .select(SELECT_FICHA_LISTADO)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .is('parent_product_id', null)
    .in('id', ids)

  if (error) throw new Error(error.message || 'fichas de categoría')

  const porId = new Map(((data || []) as { id: number }[]).map((p) => [Number(p.id), p]))
  const ordenados = ids
    .map((id) => porId.get(id))
    .filter((p): p is NonNullable<typeof p> => p != null)

  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  const enriched = ordenados.length > 0
    ? await enrichListing(supabase, organizationId, ordenados)
    : []
  return aplicarCartaSede(
    filterStockByBranches(normalizeProductPrices(enriched), stockBranchIds),
    cartaSede,
  )
}

/**
 * Obtiene productos por categoría con paginación y ordenamiento.
 * F3: acepta `branchId` opcional en `options` para validar que la categoría
 * (y subcategorías) sean visibles para el outlet.
 *
 * El total es el largo de {@link getOrdenListadoCategoria}, no el `count` de
 * una consulta con imágenes y precios embebidos (ese count cuenta filas del
 * join y, cacheado por página, se desfasa entre la página 1 y la 2).
 */
async function getProductsByCategoryPaginatedUncached(
  organizationId: number,
  categoryId: number,
  options: {
    page?: number
    limit?: number
    sort?: 'name_asc' | 'name_desc' | 'price_asc' | 'price_desc' | 'newest' | 'best_selling'
    subcategoryId?: number
    branchId?: number | null
  } = {}
) {
  const { page = 1, limit = TAMANO_PAGINA_CATEGORIA, sort = 'best_selling', subcategoryId, branchId } = options
  let ids: number[]
  try {
    ids = await getOrdenListadoCategoria(
      organizationId,
      categoryId,
      sort || 'best_selling',
      subcategoryId ?? null,
      branchId ?? null,
    )
  } catch (error) {
    console.error('[queries] getProductsByCategoryPaginated', {
      organizationId,
      categoryId,
      error: error instanceof Error ? error.message : String(error),
    })
    return { products: [], total: 0 }
  }

  const { pagina, total } = paginarIds(ids, page, limit)
  if (pagina.length === 0) return { products: [], total }

  try {
    const products = await getFichasListadoCategoria(organizationId, pagina, branchId ?? null)
    return { products, total }
  } catch (error) {
    console.error('[queries] getProductsByCategoryPaginated fichas', {
      organizationId,
      categoryId,
      error: error instanceof Error ? error.message : String(error),
    })
    // El total sigue siendo el de la lista compartida: un fallo al traer las
    // fichas no puede cambiar el conteo que ya vio la otra página.
    return { products: [], total }
  }
}

/**
 * Obtiene la categoría padre de una categoría
 */
async function getParentCategoryUncached(organizationId: number, parentId: number) {
  const supabase = getSupabaseForPublicRead()
  
  const { data, error } = await supabase
    .from('categories')
    .select('id, name, slug')
    .eq('organization_id', organizationId)
    .eq('id', parentId)
    .eq('is_active', true)
    .single()
  
  if (error || !data) return null
  return data as any
}

/**
 * Obtiene las variantes (productos hijos) de un producto padre
 */
export async function getProductVariants(parentProductId: number, organizationId: number, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('products')
    .select(`
      *,
      product_prices (id, price, compare_price, effective_to),
      product_images (
        id, storage_path, is_primary, display_order,
        shared_image_id,
        shared_images ( storage_path )
      ),
      stock_levels ( branch_id, qty_on_hand, qty_reserved )
    `)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('parent_product_id', parentProductId)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    // `products` no tiene `display_order`. El orden de los botones (XS, S, M…)
    // sale de `variant_values` en `getOrdenAtributos`, no de esta fila.
    .order('name')

  if (error) return []
  const webBranchIds = await getWebStockBranchIds(organizationId)
  // Carta por sede solo si se pasa una sede; sin ella, exactamente como antes.
  return aplicarCartaSede(
    filterStockByBranches(normalizeProductPrices(data || []), webBranchIds),
    await getCartaSedeParaListado(organizationId, branchId)
  )
}

/**
 * Orden del catálogo de variantes de una organización (`variant_values.display_order`).
 * La tienda lo usa para no pintar «L, M, S». Si la consulta falla, mapa vacío: el
 * selector cae al orden de talla y al numérico.
 *
 * No filtra `is_active`: apagar un valor en el catálogo no quita el producto hijo,
 * y ese hijo sigue necesitando el puesto que tiene en el catálogo.
 */
async function getOrdenAtributosUncached(organizationId: number): Promise<OrdenAtributos> {
  const supabase = getSupabaseForPublicRead() as any
  const { data: tipos, error } = await supabase
    .from('variant_types')
    .select('id, name')
    .eq('organization_id', organizationId)
    .order('display_order', { ascending: true })
  if (error || !tipos?.length) {
    if (error) console.error('[queries] getOrdenAtributos tipos', { organizationId, error: error.message })
    return {}
  }
  const ids = (tipos as { id: number }[]).map((t) => t.id)
  const { data: valores, error: errorValores } = await supabase
    .from('variant_values')
    .select('variant_type_id, value, display_order')
    .in('variant_type_id', ids)
    .order('display_order', { ascending: true })
  if (errorValores || !valores) {
    if (errorValores) console.error('[queries] getOrdenAtributos valores', { organizationId, error: errorValores.message })
    return {}
  }
  const nombreTipo = new Map((tipos as { id: number; name: string }[]).map((t) => [t.id, t.name]))
  const orden: OrdenAtributos = {}
  for (const fila of valores as { variant_type_id: number; value: string; display_order: number }[]) {
    const tipo = normalizarNombre(nombreTipo.get(fila.variant_type_id) || '')
    const valor = normalizarNombre(fila.value || '')
    if (!tipo || !valor) continue
    const n = Number(fila.display_order)
    if (!Number.isFinite(n)) continue
    const mapa = orden[tipo] ?? (orden[tipo] = {})
    if (mapa[valor] === undefined || n < mapa[valor]) mapa[valor] = n
  }
  return orden
}

/**
 * Obtiene los tipos de espacios de una organización (habitaciones, mesas, etc.)
 */
export async function getOrganizationSpaceTypes(organizationId: number) {
  const supabase = getSupabaseForPublicRead()
  
  const { data, error } = await supabase
    .from('space_types')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('base_rate', { ascending: true })
  
  if (error) return []
  return data || []
}

/**
 * Obtiene los espacios reales (habitaciones) de una organización con imágenes, servicios y tipo.
 * F3: acepta `branchId` opcional para filtrar espacios del outlet + globales.
 */
export async function getOrganizationSpaces(organizationId: number, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  // F3: si hay branchId numérico, filtrar espacios del outlet + globales.
  // Si branchId es undefined, traer todos los branches de la org (backward compat).
  let branchIds: number[] | null = null
  if (typeof branchId === 'number') {
    // Outlet activo: espacios del outlet + globales (branch_id IS NULL).
    // Se usa OR en vez de IN para incluir los globales.
    branchIds = null // se maneja con OR abajo
  } else if (branchId === undefined) {
    const { data: branches } = await supabase
      .from('branches')
      .select('id')
      .eq('organization_id', organizationId)
    if (!branches || branches.length === 0) return []
    branchIds = branches.map((b: any) => b.id as number)
  } else {
    // branchId === null → solo espacios globales (branch_id IS NULL)
    branchIds = null
  }

  // Spaces con tipo
  let spacesQuery = supabase
    .from('spaces')
    .select(`
      id, label, floor_zone, status, description, metadata, space_type_id, branch_id,
      space_types ( id, name, short_name, category_code, base_rate, capacity, area_sqm, amenities, booking_rules )
    `)
    .eq('status', 'available')

  if (branchId === null) {
    spacesQuery = (spacesQuery as any).is('branch_id', null)
  } else if (typeof branchId === 'number') {
    // Outlet activo: espacios del outlet + globales (branch_id IS NULL)
    spacesQuery = (spacesQuery as any).or(`branch_id.eq.${branchId},branch_id.is.null`)
  } else if (branchIds) {
    spacesQuery = (spacesQuery as any).in('branch_id', branchIds)
  }

  const { data: spaces, error } = await spacesQuery.order('label', { ascending: true })

  if (error || !spaces) return []

  const spaceIds = spaces.map((s: any) => s.id)
  if (spaceIds.length === 0) return spaces

  // Imágenes primarias (una por espacio)
  const { data: images } = await (supabase as any)
    .from('space_images')
    .select('space_id, image_url, storage_path, is_primary, display_order')
    .in('space_id', spaceIds)
    .order('is_primary', { ascending: false })
    .order('display_order', { ascending: true })

  // Servicios por espacio
  const { data: svcData } = await (supabase as any)
    .from('space_services')
    .select('space_id, organization_services ( custom_name, custom_icon, service_id, services ( name, icon ) )')
    .in('space_id', spaceIds)

  // Mapear imágenes por space_id (solo la primera)
  const imgMap: Record<string, string> = {}
  for (const img of (images || []) as any[]) {
    if (!imgMap[img.space_id]) {
      imgMap[img.space_id] = img.image_url || urlPublicaStorage(img.storage_path, 'space-images', 'https://taqjemqjtumhwptchcxk.supabase.co')
    }
  }

  // Mapear servicios por space_id
  const svcMap: Record<string, { name: string; icon: string | null }[]> = {}
  for (const s of (svcData || []) as any[]) {
    const os = s.organization_services
    if (!os) continue
    const svc = os.services
    const name = os.custom_name || svc?.name || 'Servicio'
    const icon = os.custom_icon || svc?.icon || null
    if (!svcMap[s.space_id]) svcMap[s.space_id] = []
    svcMap[s.space_id].push({ name, icon })
  }

  return spaces.map((s: any) => ({
    ...s,
    primaryImage: imgMap[s.id] || null,
    services: svcMap[s.id] || [],
  }))
}

/**
 * Obtiene un espacio individual con todas sus imágenes, servicios y tipo.
 */
export async function getSpaceById(spaceId: string, organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  // Branches
  const { data: branches } = await supabase
    .from('branches')
    .select('id')
    .eq('organization_id', organizationId)

  if (!branches || branches.length === 0) return null
  const branchIds = branches.map((b: any) => b.id)

  const { data: space, error } = await (supabase as any)
    .from('spaces')
    .select(`
      id, label, floor_zone, status, description, metadata, space_type_id,
      space_types ( id, name, short_name, category_code, base_rate, capacity, area_sqm, amenities, booking_rules )
    `)
    .eq('id', spaceId)
    .in('branch_id', branchIds)
    .single()

  if (error || !space) return null

  // Todas las imágenes
  const { data: images } = await (supabase as any)
    .from('space_images')
    .select('image_url, storage_path, is_primary, display_order')
    .eq('space_id', spaceId)
    .order('is_primary', { ascending: false })
    .order('display_order', { ascending: true })

  const imageUrls = (images || []).map((img: any) =>
    img.image_url || urlPublicaStorage(img.storage_path, 'space-images', 'https://taqjemqjtumhwptchcxk.supabase.co')
  )

  // Servicios
  const { data: svcData } = await (supabase as any)
    .from('space_services')
    .select('organization_services ( custom_name, custom_icon, service_id, services ( name, icon, category ) )')
    .eq('space_id', spaceId)

  const services = (svcData || []).map((s: any) => {
    const os = s.organization_services
    const svc = os?.services
    return {
      name: os?.custom_name || svc?.name || 'Servicio',
      icon: os?.custom_icon || svc?.icon || null,
      category: svc?.category || null,
    }
  })

  return { ...(space as any), images: imageUrls, services }
}

/**
 * Obtiene espacios disponibles por tipo
 */
export async function getAvailableSpaces(organizationId: number, spaceTypeId: string, checkin: string, checkout: string) {
  const supabase = getSupabaseForPublicRead()
  
  // Primero obtener branches de la organización
  const { data: branches } = await supabase
    .from('branches')
    .select('id')
    .eq('organization_id', organizationId)
  
  if (!branches || branches.length === 0) return []
  
  const branchIds = branches.map((b: any) => b.id)
  
  // Obtener espacios del tipo solicitado
  const { data: spaces, error } = await supabase
    .from('spaces')
    .select(`*, space_types (*)`)
    .in('branch_id', branchIds)
    .eq('space_type_id', spaceTypeId)
    .eq('status', 'available')
  
  if (error) return []
  
  // Filtrar los que no tienen reserva en las fechas
  const { data: reservations } = await supabase
    .from('reservations')
    .select('space_id')
    .in('space_id', spaces?.map((s: any) => s.id) || [])
    .gte('checkout', checkin)
    .lte('checkin', checkout)
    .in('status', ['confirmed', 'pending'])
  
  const reservedSpaceIds = new Set(reservations?.map((r: any) => r.space_id) || [])
  
  return spaces?.filter((s: any) => !reservedSpaceIds.has(s.id)) || []
}

/**
 * Crea una reservación
 */
export async function createReservation(data: {
  organizationId: number
  branchId?: number
  customerId?: string
  spaceId: string
  spaceTypeId: string
  checkin: string
  checkout: string
  occupantCount: number
  totalEstimated: number
  customerName: string
  customerEmail: string
  customerPhone: string
  notes?: string
}) {
  const supabase = getSupabaseForPublicRead()
  
  const { data: reservation, error } = await supabase
    .from('reservations')
    .insert({
      organization_id: data.organizationId,
      branch_id: data.branchId,
      customer_id: data.customerId,
      space_id: data.spaceId,
      space_type_id: data.spaceTypeId,
      checkin: data.checkin,
      checkout: data.checkout,
      occupant_count: data.occupantCount,
      total_estimated: data.totalEstimated,
      status: 'pending',
      channel: 'website',
      metadata: {
        customer_name: data.customerName,
        customer_email: data.customerEmail,
        customer_phone: data.customerPhone,
        notes: data.notes
      }
    } as any)
    .select()
    .single()
  
  if (error) return { error: error.message }
  return { data: reservation }
}

/**
 * Obtiene un producto por ID dentro de la organización del contexto.
 * Un producto eliminado, o una variante cuyo padre está eliminado, responde como
 * no encontrado (`null`): ver `lib/products/visibilidad-web.ts`.
 */
export async function getProductById(productId: number, organizationId: number) {
  const supabase = getSupabaseForPublicRead()
  
  const { data, error } = await supabase
    .from('products')
    .select(`*, product_prices (id, price, compare_price, effective_to), categories (*), ${SELECT_PADRE_ESTADO}`)
    .is('product_prices.effective_to', null)
    .eq('id', productId)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .maybeSingle()
  
  if (error || !data) return null
  if (!esProductoVisibleEnWeb(data, organizationId)) return null
  return normalizeProductPrices([data])[0]
}
export async function getOrCreateCustomer(organizationId: number, email: string, data: {
  firstName?: string
  lastName?: string
  phone?: string
}) {
  const supabase = getSupabaseForPublicRead()
  
  // Buscar si ya existe
  const { data: existing } = await supabase
    .from('customers')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('email', email)
    .single()
  
  if (existing) return existing
  
  // Crear nuevo
  const { data: newCustomer, error } = await supabase
    .from('customers')
    .insert({
      organization_id: organizationId,
      email,
      first_name: data.firstName,
      last_name: data.lastName,
      phone: data.phone,
      is_registered: false
    } as any)
    .select()
    .single()
  
  if (error) return null
  return newCustomer
}

// ==========================================
// Website Pages & Sections (Page Builder)
// ==========================================

/**
 * Obtiene una página por slug con sus secciones visibles ordenadas.
 *
 * F1: acepta `branchId` opcional. Cuando es un número (outlet activo), busca
 * primero la página del outlet (branch_id = branchId) y si no existe cae a la
 * página global (branch_id IS NULL). Cuando es null/undefined, behavior
 * idéntica a antes (solo página global).
 */
async function getWebsitePageBySlugUncached(
  organizationId: number,
  slug: string,
  branchId?: number | null,
): Promise<WebsitePageWithSections | null> {
  const supabase = getSupabaseForPublicRead()

  const select = `
    *,
    website_page_sections (
      id,
      section_type,
      section_variant,
      content,
      settings,
      sort_order,
      is_visible
    )
  `

  // 1. Si hay outlet activo, buscar primero la página del outlet
  if (typeof branchId === 'number') {
    const { data: outletPage } = await supabase
      .from('website_pages')
      .select(select)
      .eq('organization_id', organizationId)
      .eq('slug', slug)
      .eq('is_published', true)
      .eq('branch_id', branchId)
      .maybeSingle()
    if (outletPage) {
      const page = outletPage as WebsitePageWithSections
      page.website_page_sections = (page.website_page_sections || [])
        .filter((s) => s.is_visible)
        .sort((a, b) => a.sort_order - b.sort_order)
      return page
    }
    // Fallback: buscar página global si no hay del outlet
  }

  // 2. Buscar página global (branch_id IS NULL)
  const { data, error } = await supabase
    .from('website_pages')
    .select(select)
    .eq('organization_id', organizationId)
    .eq('slug', slug)
    .eq('is_published', true)
    .is('branch_id', null)
    .maybeSingle()

  if (error || !data) return null

  const page = data as WebsitePageWithSections
  page.website_page_sections = (page.website_page_sections || [])
    .filter((s) => s.is_visible)
    .sort((a, b) => a.sort_order - b.sort_order)

  return page
}

/**
 * Obtiene una página por page_type con sus secciones visibles ordenadas.
 * Usado por las plantillas de detalle (product_detail, category_detail, etc.)
 * que usan slugs internos con prefijo __ y no se buscan por slug.
 */
async function getWebsitePageByTypeUncached(
  organizationId: number,
  pageType: string
): Promise<WebsitePageWithSections | null> {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('website_pages')
    .select(`
      *,
      website_page_sections (
        id,
        section_type,
        section_variant,
        content,
        settings,
        sort_order,
        is_visible
      )
    `)
    .eq('organization_id', organizationId)
    .eq('page_type', pageType)
    .eq('is_published', true)
    .single()

  if (error || !data) return null

  const page = data as WebsitePageWithSections
  page.website_page_sections = (page.website_page_sections || [])
    .filter((s) => s.is_visible)
    .sort((a, b) => a.sort_order - b.sort_order)

  return page
}
/**
 * Incluye campos de mega-menú: parent_page_id, linked_category_id, menu_icon, menu_badge
 * F1: acepta `branchId` opcional para filtrar páginas del outlet + globales.
 */
async function getWebsiteHeaderNavUncached(organizationId: number, branchId?: number | null): Promise<WebsitePage[]> {
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('website_pages')
    .select('id, slug, title, header_order, parent_page_id, linked_category_id, menu_icon, menu_badge')
    .eq('organization_id', organizationId)
    .eq('is_published', true)
    .eq('show_in_header', true)

  // Regla de filtro branch_id (F1 §5.0)
  if (branchId === null) {
    query = query.is('branch_id', null)
  } else if (branchId !== undefined) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`)
  }
  // branchId === undefined → no filtrar (backward compat)

  const { data, error } = await query.order('header_order', { ascending: true })

  if (error || !data) return []
  return data as WebsitePage[]
}

/**
 * Obtiene el árbol jerárquico de páginas del header (anidadas por parent_page_id)
 */
async function getWebsiteHeaderNavTreeUncached(organizationId: number, branchId?: number | null): Promise<WebsitePageWithChildren[]> {
  const flat = await getWebsiteHeaderNav(organizationId, branchId)
  return buildMenuTree(flat)
}

/**
 * Obtiene las páginas para el footer
 * Incluye campos de mega-menú para jerarquía del footer
 * F1: acepta `branchId` opcional para filtrar páginas del outlet + globales.
 */
async function getWebsiteFooterNavUncached(organizationId: number, branchId?: number | null): Promise<WebsitePage[]> {
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('website_pages')
    .select('id, slug, title, footer_order, parent_page_id, linked_category_id, menu_icon, menu_badge')
    .eq('organization_id', organizationId)
    .eq('is_published', true)
    .eq('show_in_footer', true)

  // Regla de filtro branch_id (F1 §5.0)
  if (branchId === null) {
    query = query.is('branch_id', null)
  } else if (branchId !== undefined) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`)
  }
  // branchId === undefined → no filtrar (backward compat)

  const { data, error } = await query.order('footer_order', { ascending: true })

  if (error || !data) return []
  return data as WebsitePage[]
}

/**
 * Obtiene el árbol jerárquico de páginas del footer (anidadas por parent_page_id)
 */
async function getWebsiteFooterNavTreeUncached(organizationId: number, branchId?: number | null): Promise<WebsitePageWithChildren[]> {
  const flat = await getWebsiteFooterNav(organizationId, branchId)
  return buildMenuTree(flat)
}

/**
 * Construye un árbol jerárquico desde una lista plana de páginas.
 * Anida por parent_page_id, ordena por header_order/footer_order.
 */
function buildMenuTree(flat: WebsitePage[]): WebsitePageWithChildren[] {
  const map = new Map<string, WebsitePageWithChildren>()
  const roots: WebsitePageWithChildren[] = []

  flat.forEach(page => {
    map.set(page.id, { ...page, children: [], level: 0 })
  })

  flat.forEach(page => {
    const node = map.get(page.id)!
    if (page.parent_page_id === null) {
      roots.push(node)
    } else {
      const parent = map.get(page.parent_page_id)
      if (parent) {
        parent.children.push(node)
        node.level = parent.level + 1
      } else {
        // Padre no encontrado (puede no estar publicado o no estar en header) → raíz
        roots.push(node)
      }
    }
  })

  const sortChildren = (pages: WebsitePageWithChildren[]): WebsitePageWithChildren[] => {
    return pages
      .sort((a, b) => a.header_order - b.header_order)
      .map(p => ({ ...p, children: sortChildren(p.children) }))
  }

  return sortChildren(roots)
}

/**
 * Obtiene las categorías activas para mostrar en el mega-menú del header.
 * Solo se llama si settings.show_categories_in_header = true.
 * Retorna categorías raíz (parent_id = null) con sus subcategorías.
 */
export interface MenuCategory {
  id: number
  uuid: string | null
  name: string
  slug: string
  icon: string | null
  color: string | null
  image_url: string | null
  parent_id: number | null
  is_active: boolean
  display_order: number | null
  rank: number | null
  children: MenuCategory[]
}

async function getMenuCategoriesUncached(organizationId: number, branchId?: number | null): Promise<MenuCategory[]> {
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('categories')
    .select('id, uuid, name, slug, icon, color, image_url, parent_id, is_active, display_order, rank')
    .eq('organization_id', organizationId)
    .eq('is_active', true)

  // Regla de filtro branch_id (F1 §5.0)
  if (branchId === null) {
    query = query.is('branch_id', null)
  } else if (branchId !== undefined) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`)
  }
  // branchId === undefined → no filtrar (backward compat)

  const { data, error } = await query.order('display_order', { ascending: true }).order('rank', { ascending: true })

  if (error || !data) return []

  // Construir árbol de categorías
  const catMap = new Map<number, MenuCategory>()
  const roots: MenuCategory[] = []

  data.forEach((cat: Omit<MenuCategory, 'children'>) => {
    catMap.set(cat.id, { ...cat, children: [] })
  })

  data.forEach((cat: Omit<MenuCategory, 'children'>) => {
    const node = catMap.get(cat.id)!
    if (cat.parent_id === null) {
      roots.push(node)
    } else {
      const parent = catMap.get(cat.parent_id)
      if (parent) {
        parent.children.push(node)
      } else {
        roots.push(node)
      }
    }
  })

  return roots
}

/**
 * Obtiene todas las páginas de una organización (para admin)
 */
// ==========================================
// Meta Marketing (Pixel)
// ==========================================

/**
 * Obtiene el pixel_id de Meta Marketing para una organización.
 * Busca en integration_credentials de conexiones activas de meta_marketing.
 * Retorna null si no hay integración activa o no tiene pixel_id.
 */
async function getMetaPixelIdUncached(organizationId: number): Promise<string | null> {
  const supabase = getSupabaseForPublicRead()

  // Connector ID de Meta Marketing
  const META_MARKETING_CONNECTOR_ID = '1894a4af-4be2-46a6-b342-ab734d4e0479'

  // Buscar conexión activa
  const { data: connections } = await supabase
    .from('integration_connections')
    .select('id')
    .eq('connector_id', META_MARKETING_CONNECTOR_ID)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .limit(1)

  if (!connections || connections.length === 0) return null

  const connectionId = (connections[0] as any).id

  // Buscar credencial pixel_id
  const { data: credentials } = await supabase
    .from('integration_credentials')
    .select('secret_ref')
    .eq('connection_id', connectionId)
    .eq('purpose', 'pixel_id')
    .eq('status', 'active')
    .limit(1)

  if (!credentials || credentials.length === 0) return null
  return (credentials[0] as any).secret_ref || null
}

// ==========================================
// Google Ads (gtag.js)
// ==========================================

/**
 * Obtiene la configuración de Google Ads para inyectar gtag.js.
 * Busca conversion_id (AW-XXXXXXX) y conversion_label en integration_credentials.
 * Retorna null si no hay integración activa.
 */
async function getGoogleAdsConfigUncached(organizationId: number): Promise<{ conversionId: string; conversionLabel?: string } | null> {
  const supabase = getSupabaseForPublicRead()

  const GOOGLE_ADS_CONNECTOR_ID = '876a3948-ddd2-4a80-9ffe-ed6d3882aa04'

  // Buscar conexión activa
  const { data: connections } = await supabase
    .from('integration_connections')
    .select('id')
    .eq('connector_id', GOOGLE_ADS_CONNECTOR_ID)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .limit(1)

  if (!connections || connections.length === 0) return null

  const connectionId = (connections[0] as any).id

  // Buscar credenciales: conversion_id y conversion_label
  const { data: credentials } = await supabase
    .from('integration_credentials')
    .select('purpose, secret_ref')
    .eq('connection_id', connectionId)
    .in('purpose', ['conversion_id', 'conversion_label'])
    .eq('status', 'active')

  if (!credentials || credentials.length === 0) return null

  const conversionIdCred = (credentials as any[]).find((c: any) => c.purpose === 'conversion_id')
  if (!conversionIdCred?.secret_ref) return null

  const conversionLabelCred = (credentials as any[]).find((c: any) => c.purpose === 'conversion_label')

  return {
    conversionId: conversionIdCred.secret_ref,
    conversionLabel: conversionLabelCred?.secret_ref || undefined,
  }
}

// ==========================================
// Gym / Membership Queries
// ==========================================

/** Plan de membresía tal como lo pinta el sitio público. */
export interface MembershipPlanPublic {
  id: number
  name: string
  description: string | null
  duration_days: number
  duration_unit: string
  duration_value: number | null
  frequency: string | null
  access_rules: Record<string, any> | null
  /** Producto que se vende (el plan es su configuración). Null = el plan no se vende en línea. */
  product_id: number | null
  /**
   * Precio vigente del producto en `product_prices`. Null = sin precio vigente. Con el producto
   * pausado (`estado: 'pausado'`) se conserva para pintarlo en gris, pero `product_id` es null:
   * no se vende.
   */
  price: number | null
  compare_price: number | null
  /** `en_linea` (se compra), `consulta` (precio a consultar) o `pausado` (producto inactivo). */
  estado: EstadoVentaPlan
}

/**
 * Obtiene los planes de membresía activos de una organización.
 *
 * Una membresía se compra como su PRODUCTO (pedido web normal) y la base la activa al
 * confirmarse el pago (`fn_membresias_activar_venta`, desde el ERP). Por eso el precio sale
 * de `product_prices` del producto del plan, nunca de `membership_plans.price` (obsoleto),
 * y un plan cuyo producto no está activo o no tiene precio vigente se devuelve con
 * `price = null` (se muestra, pero no se puede agregar al carrito).
 */
export async function getMembershipPlans(organizationId: number): Promise<MembershipPlanPublic[]> {
  const supabase = getSupabaseForPublicRead()

  // `as any`: types/database.ts hoy resuelve a `never` (ver el aviso en ese archivo). Las
  // columnas de membership_plans están declaradas allí con sus nombres reales.
  const { data, error } = await (supabase as any)
    .from('membership_plans')
    .select('id, name, description, duration_days, duration_unit, duration_value, frequency, access_rules, product_id, products:product_id ( id, status, product_prices ( id, price, compare_price, effective_from, effective_to ) )')
    .eq('organization_id', organizationId)
    .eq('is_active', true)

  if (error) {
    console.error('[getMembershipPlans] error consultando membership_plans:', error)
    return []
  }

  const plans: MembershipPlanPublic[] = ((data || []) as any[]).map((row) => {
    const product = row.products
    // Regla compartida con el editor (paginaMembresias.ts): activo con precio → se vende;
    // producto inactivo → pausado («No disponible por ahora»); lo demás → precio a consultar.
    const vigente = product && product.status !== 'deleted' ? precioVigente(product.product_prices) : null
    const estado = estadoVentaPlan(product?.status ?? null, vigente !== null)
    const precio = estado === 'consulta' ? null : vigente
    return {
      id: row.id,
      name: row.name,
      description: row.description ?? null,
      duration_days: row.duration_days,
      duration_unit: row.duration_unit,
      duration_value: row.duration_value ?? null,
      frequency: row.frequency ?? null,
      access_rules: row.access_rules ?? null,
      product_id: estado === 'en_linea' ? row.product_id : null,
      price: precio ? precio.price : null,
      compare_price: precio ? precio.compare_price : null,
      estado,
    }
  })

  // Antes se ordenaba por membership_plans.price en la base; ahora por el precio vigente.
  // Los que no tienen precio van al final. Misma regla que la lista del editor (paginaMembresias.ts);
  // la sección puede guardar su propio orden encima.
  return ordenPorDefecto(plans)
}

/**
 * Obtiene las clases activas de un gimnasio con datos del instructor
 */
export async function getGymClasses(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('gym_classes')
    .select(`
      *,
      profiles:instructor_id (
        first_name,
        last_name,
        avatar_url
      )
    `)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .order('start_at', { ascending: true })

  if (error) return []
  return data || []
}

/**
 * Obtiene el conteo de reservaciones confirmadas por clase (para calcular cupos disponibles)
 */
export async function getClassReservationCounts(organizationId: number, classIds: number[]) {
  if (classIds.length === 0) return {}
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('class_reservations')
    .select('gym_class_id')
    .eq('organization_id', organizationId)
    .in('gym_class_id', classIds)
    .in('status', ['booked', 'checked_in'])

  if (error || !data) return {}

  const counts: Record<number, number> = {}
  for (const row of data) {
    const id = (row as any).gym_class_id
    counts[id] = (counts[id] || 0) + 1
  }
  return counts
}

/**
 * Obtiene una clase por ID con instructor
 */
export async function getGymClassById(classId: number, organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('gym_classes')
    .select(`
      *,
      profiles:instructor_id (
        first_name,
        last_name,
        avatar_url
      )
    `)
    .eq('id', classId)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .single()

  if (error) return null
  return data
}

// ==========================================
// Restaurant Menu Queries
// ==========================================

/**
 * Obtiene productos para el menú de restaurante con tags, imágenes y stock.
 * F3: acepta `branchId` opcional para filtrar por categorías visibles del outlet.
 */
async function getMenuProductsUncached(organizationId: number, limit = 100, branchId?: number | null) {
  const supabase = getSupabaseForPublicRead()

  // F3: filtrar categorías permitidas según la regla de branch_id.
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return []

  let query = supabase
    .from('products')
    .select(`
      ${PRODUCT_LIST_COLUMNS},
      product_prices (id, price, compare_price, effective_to),
      product_images (
        id, storage_path, is_primary, display_order, shared_image_id,
        shared_images ( storage_path )
      ),
      stock_levels ( branch_id, qty_on_hand, qty_reserved ),
      product_tag_relations ( tag_id )
    `)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('status', 'active')

  if (allowedCategoryIds) {
    query = query.in('category_id', allowedCategoryIds)
  }
  // Carta por sede: null sin sede (sin cambios).
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  query = excluirNoListados(query, cartaSede)

  const { data, error } = await query.order('name', { ascending: true }).limit(limit)

  if (error) return []
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  return aplicarCartaSede(filterStockByBranches(normalizeProductPrices(data || []), stockBranchIds), cartaSede)
}

/** Columnas de la carta: lo que pinta `menu_full` / `menu_preview` y nada más (payload < 2 MB). */
const MENU_CATALOG_COLUMNS = [
  'id', 'uuid', 'organization_id', 'name', 'description', 'sku', 'category_id', 'tag_id',
  'parent_product_id', 'is_parent', 'track_stock', 'status',
].join(', ')

/** Tope de platos de la carta completa (el corte anterior era 500 sin orden). */
export const MENU_CATALOG_MAX = 2000
const MENU_CATALOG_PAGE = 500

/**
 * Catálogo completo de la carta (`menu_full` / `menu_preview`), sin el corte de 500 de
 * `getOrganizationProducts`: pagina por id hasta {@link MENU_CATALOG_MAX}. Misma regla de
 * visibilidad que los demás listados (categorías permitidas de la sede, carta y precios de la
 * sede, stock de la sede) y la misma caché del catálogo por organización.
 *
 * `categoryIds`: solo esas categorías (unión de las secciones de la página); vacío = todas.
 */
const getMenuCatalogProductsUncached = async (
  organizationId: number,
  branchId?: number | null,
  categoryIds?: number[] | null,
) => {
  const supabase = getSupabaseForPublicRead()
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return []
  let categorias: number[] | null = allowedCategoryIds
  if (categoryIds && categoryIds.length > 0) {
    const pedidas = new Set(categoryIds)
    categorias = (allowedCategoryIds ?? categoryIds).filter((id) => pedidas.has(id))
    if (categorias.length === 0) return []
  }
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)

  const filas: any[] = []
  for (let desde = 0; desde < MENU_CATALOG_MAX; desde += MENU_CATALOG_PAGE) {
    let query = supabase
      .from('products')
      .select(`
        ${MENU_CATALOG_COLUMNS},
        product_prices (id, price, compare_price, effective_to),
        product_images ( id, storage_path, is_primary, display_order, shared_image_id, shared_images ( storage_path ) ),
        stock_levels ( branch_id, qty_on_hand, qty_reserved ),
        product_tag_relations ( tag_id )
      `)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .is('parent_product_id', null)
    if (categorias) query = query.in('category_id', categorias)
    query = excluirNoListados(query, cartaSede)
    const { data, error } = await query
      .order('id', { ascending: true })
      .range(desde, Math.min(desde + MENU_CATALOG_PAGE, MENU_CATALOG_MAX) - 1)
    if (error) {
      console.error('[queries] getMenuCatalogProducts', { organizationId, branchId, desde, error: error.message })
      if (desde === 0) return []
      break
    }
    const lote = (data || []) as any[]
    filas.push(...lote)
    if (lote.length < MENU_CATALOG_PAGE) break
  }

  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  return aplicarCartaSede(
    filterStockByBranches(normalizeProductPrices(await enrichListing(supabase, organizationId, filas)), stockBranchIds),
    cartaSede,
  )
}

/**
 * Obtiene productos por sus IDs (para favoritos, re-pedidos, etc.)
 * F3: acepta `branchId` opcional para filtrar por categorías visibles del outlet.
 */
export async function getProductsByIds(productIds: number[], organizationId: number, branchId?: number | null) {
  if (!productIds.length) return []
  const supabase = getSupabaseForPublicRead()

  // Columnas explícitas (antes `*`): sin `busqueda_*` (≈1/3 del peso), cuentas contables ni
  // datos de báscula, que la tienda no usa. Sí las de venta por peso/medida y especificaciones.
  let query = supabase
    .from('products')
    .select(`
      ${PRODUCT_COLUMNS_POR_ID},
      product_prices (id, price, compare_price, effective_to),
      product_images (
        id, storage_path, is_primary, display_order, shared_image_id,
        shared_images ( storage_path )
      ),
      stock_levels ( branch_id, qty_on_hand, qty_reserved ),
      ${SELECT_PADRE_ESTADO}
    `)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .in('id', productIds)

  // F3: si hay branchId, filtrar por categorías visibles del outlet
  if (typeof branchId === 'number') {
    const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
    if (allowedCategoryIds === null || allowedCategoryIds.length === 0) return []
    query = query.in('category_id', allowedCategoryIds)
  }

  const { data, error } = await query

  if (error) return []
  // Variantes de un padre eliminado: fuera, como si no existieran.
  const visibles = (data || []).filter((p: any) => esProductoVisibleEnWeb(p, organizationId))
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  return aplicarCartaSede(
    filterStockByBranches(normalizeProductPrices(visibles), stockBranchIds),
    await getCartaSedeParaListado(organizationId, branchId)
  )
}

/**
 * Obtiene las etiquetas de productos de una organización (vegetariano, picante, etc.)
 */
async function getOrganizationTagsUncached(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('product_tags')
    .select('*')
    .eq('organization_id', organizationId)
    .order('name', { ascending: true })

  if (error) return []
  return data || []
}

/**
 * Obtiene los modificadores (variant_types + variant_values) de una organización
 * Para restaurante: Tamaño, Extras, Preparación, etc.
 */
export async function getProductModifiers(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data: types, error: typesError } = await supabase
    .from('variant_types')
    .select('*')
    .eq('organization_id', organizationId)
    .order('name', { ascending: true })

  if (typesError || !types) return []

  const typeIds = types.map((t: any) => t.id)
  if (typeIds.length === 0) return []

  const { data: values } = await supabase
    .from('variant_values')
    .select('*')
    .in('variant_type_id', typeIds)
    .order('display_order', { ascending: true })

  return types.map((t: any) => ({
    ...t,
    values: (values || []).filter((v: any) => v.variant_type_id === t.id)
  }))
}

/**
 * Obtiene las relaciones producto-variante para saber qué modificadores aplican a cada producto
 */
export async function getProductVariantRelations(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data: products } = await supabase
    .from('products')
    .select(`id, organization_id, status, parent_product_id, ${SELECT_PADRE_ESTADO}`)
    .eq('organization_id', organizationId)
    .eq('status', 'active')

  if (!products || products.length === 0) return []
  const productIds = products
    .filter((p: any) => esProductoVisibleEnWeb(p, organizationId))
    .map((p: any) => p.id)
  if (productIds.length === 0) return []

  const { data, error } = await supabase
    .from('product_variant_relations')
    .select('product_id, variant_type_id, variant_value_id')
    .in('product_id', productIds)

  if (error) return []
  return data || []
}

// ==========================================
// Product Modifier Groups (nuevo sistema ERP)
// ==========================================

const SELECT_GRUPOS_SITIO = `
      id,
      product_id,
      name,
      selection_mode,
      min_selections,
      max_selections,
      required,
      display_order,
      product_modifiers (
        id,
        name,
        extra_price,
        is_active,
        display_order
      )
    `

/**
 * Normaliza los grupos tal como los ve el cliente: solo opciones activas, ordenadas, y sin los
 * grupos que se quedan vacíos (no se pintan ni se exigen: lib/products/modificadores.ts). Una sola
 * regla para la ficha, la hoja del plato, el selector de variantes y la carta clásica.
 */
function gruposParaCliente(grupos: any[]): any[] {
  return grupos
    .map((group) => ({
      ...group,
      product_modifiers: (group.product_modifiers || [])
        .filter((m: any) => m.is_active)
        .sort((a: any, b: any) => a.display_order - b.display_order),
    }))
    .filter((group) => group.product_modifiers.length > 0)
}

/**
 * Obtiene los grupos de modificadores de un producto específico
 * con sus opciones (modificadores) activas
 */
export async function getProductModifierGroups(productId: number, organizationId?: number) {
  if (typeof organizationId === 'number' && !(await orgUsaModificadores(organizationId))) return []
  const supabase = getSupabaseForPublicRead()

  let query = supabase
    .from('product_modifier_groups')
    .select(SELECT_GRUPOS_SITIO)
    .eq('product_id', productId)
  // Con organización (rutas públicas): filtro explícito, aquí no hay RLS.
  if (typeof organizationId === 'number') query = query.eq('organization_id', organizationId)
  const { data, error } = await query.order('display_order')

  if (error || !data) return []

  return gruposParaCliente(data as any[])
}

/**
 * Grupos (ya normalizados con `gruposParaCliente`) de varios productos de la organización,
 * agrupados por `product_id`. Lo usa la ruta de variantes para devolver los grupos propios de
 * cada variante. Solo aparecen los productos con algún grupo visible.
 */
export async function getProductModifierGroupsDe(productIds: number[], organizationId: number): Promise<Map<number, any[]>> {
  const ids = Array.from(new Set(productIds.filter((id) => Number.isInteger(id) && id > 0)))
  const map = new Map<number, any[]>()
  if (ids.length === 0) return map
  if (!(await orgUsaModificadores(organizationId))) return map
  const supabase = getSupabaseForPublicRead()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from('product_modifier_groups')
      .select(SELECT_GRUPOS_SITIO)
      .eq('organization_id', organizationId)
      .in('product_id', ids.slice(i, i + 200))
      .order('display_order')
    if (error || !data) {
      console.error('[queries] getProductModifierGroupsDe', { organizationId, error: error?.message })
      continue
    }
    for (const group of data as any[]) {
      const list = map.get(Number(group.product_id)) || []
      list.push(group)
      map.set(Number(group.product_id), list)
    }
  }
  for (const [id, grupos] of Array.from(map.entries())) {
    const visibles = gruposParaCliente(grupos)
    if (visibles.length > 0) map.set(id, visibles)
    else map.delete(id)
  }
  return map
}

/**
 * Obtiene todos los grupos de modificadores de una organización
 * con sus opciones activas, agrupados por product_id.
 * Sin los grupos vacíos, igual que `getProductModifierGroups`.
 */
export async function getProductModifierGroupsByOrg(organizationId: number) {
  if (!(await orgUsaModificadores(organizationId))) return new Map<number, any[]>()
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('product_modifier_groups')
    .select(SELECT_GRUPOS_SITIO)
    .eq('organization_id', organizationId)
    .order('display_order')

  if (error || !data) return new Map<number, any[]>()

  const crudos = new Map<number, any[]>()
  for (const group of data as any[]) {
    const list = crudos.get(group.product_id) || []
    list.push(group)
    crudos.set(group.product_id, list)
  }
  const map = new Map<number, any[]>()
  for (const [id, grupos] of Array.from(crudos.entries())) {
    const visibles = gruposParaCliente(grupos)
    if (visibles.length > 0) map.set(id, visibles)
  }
  return map
}

// ==========================================
// Transport Queries
// ==========================================

/**
 * Obtiene las paradas/terminales activas de una organización para autocomplete
 */
export async function getTransportStops(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('transport_stops')
    .select('id, name, code, stop_type, city, department, latitude, longitude')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('city', { ascending: true })

  if (error) return []
  return data || []
}

/**
 * Busca viajes disponibles por origen, destino y fecha.
 * Join: trips → transport_routes → route_stops → transport_stops
 */
export async function searchTrips(
  organizationId: number,
  originCity: string,
  destinationCity: string,
  date: string,
  passengers: number = 1
) {
  const supabase = getSupabaseForPublicRead()

  // 1. Buscar rutas que conecten origen → destino
  const { data: originStops } = await supabase
    .from('transport_stops')
    .select('id')
    .eq('organization_id', organizationId)
    .ilike('city', originCity)
    .eq('is_active', true)

  const { data: destStops } = await supabase
    .from('transport_stops')
    .select('id')
    .eq('organization_id', organizationId)
    .ilike('city', destinationCity)
    .eq('is_active', true)

  if (!originStops?.length || !destStops?.length) return []

  const originIds = originStops.map((s: any) => s.id)
  const destIds = destStops.map((s: any) => s.id)

  // 2. Buscar rutas que tengan paradas en ambas ciudades (origen antes que destino)
  const { data: originRouteStops } = await supabase
    .from('route_stops')
    .select('route_id, stop_order')
    .in('stop_id', originIds)

  const { data: destRouteStops } = await supabase
    .from('route_stops')
    .select('route_id, stop_order')
    .in('stop_id', destIds)

  if (!originRouteStops?.length || !destRouteStops?.length) return []

  // Encontrar rutas donde origin.stop_order < dest.stop_order
  const originByRoute: Record<string, number> = {}
  for (const rs of originRouteStops as any[]) {
    if (!originByRoute[rs.route_id] || rs.stop_order < originByRoute[rs.route_id]) {
      originByRoute[rs.route_id] = rs.stop_order
    }
  }

  const validRouteIds: string[] = []
  for (const rs of destRouteStops as any[]) {
    const originOrder = originByRoute[rs.route_id]
    if (originOrder !== undefined && originOrder < rs.stop_order) {
      if (!validRouteIds.includes(rs.route_id)) {
        validRouteIds.push(rs.route_id)
      }
    }
  }

  if (validRouteIds.length === 0) return []

  // 3. Buscar viajes en esas rutas para la fecha
  const { data: trips, error } = await supabase
    .from('trips')
    .select(`
      id, trip_code, trip_date, scheduled_departure, scheduled_arrival,
      total_seats, available_seats, base_fare, currency, status,
      transport_routes (
        id, name, code, route_type, origin_stop_id, destination_stop_id,
        estimated_distance_km, estimated_duration_minutes
      ),
      vehicles (
        id, plate, vehicle_type, brand, model, passenger_capacity
      )
    `)
    .eq('organization_id', organizationId)
    .in('route_id', validRouteIds)
    .eq('trip_date', date)
    .eq('status', 'scheduled')
    .gte('available_seats', passengers)
    .order('scheduled_departure', { ascending: true })

  if (error) return []
  return trips || []
}

/**
 * Obtiene un viaje por ID con asientos, ruta completa y tarifas
 */
export async function getTripById(tripId: string, organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  // Viaje con ruta y vehículo
  const { data: trip, error } = await supabase
    .from('trips')
    .select(`
      *,
      transport_routes (
        id, name, code, route_type, origin_stop_id, destination_stop_id,
        estimated_distance_km, estimated_duration_minutes, polyline_encoded
      ),
      vehicles (
        id, plate, vehicle_type, brand, model, year, passenger_capacity
      )
    `)
    .eq('id', tripId)
    .eq('organization_id', organizationId)
    .single()

  if (error || !trip) return null

  // Asientos del viaje con layout del vehículo
  const { data: seats } = await supabase
    .from('trip_seats')
    .select(`
      id, seat_label, status, reserved_until,
      vehicle_seats (
        seat_row, seat_column, seat_type, position_x, position_y, price_modifier, is_available
      )
    `)
    .eq('trip_id', tripId)
    .order('seat_label', { ascending: true })

  // Paradas de la ruta en orden
  const routeId = (trip as any).transport_routes?.id || (trip as any).route_id
  const { data: stops } = await supabase
    .from('route_stops')
    .select(`
      stop_order, estimated_arrival_minutes, estimated_departure_minutes,
      fare_from_origin, is_boarding_allowed, is_alighting_allowed,
      transport_stops ( id, name, code, city, department, address, latitude, longitude )
    `)
    .eq('route_id', routeId)
    .order('stop_order', { ascending: true })

  // Tarifas disponibles para esta ruta
  const { data: fares } = await supabase
    .from('transport_fares')
    .select('id, fare_name, fare_code, fare_type, amount, discount_percent, discount_amount, from_stop_id, to_stop_id')
    .eq('route_id', routeId)
    .eq('is_active', true)
    .order('display_order', { ascending: true })

  return {
    ...(trip as any),
    seats: seats || [],
    stops: stops || [],
    fares: fares || [],
  }
}

/**
 * Envío por número de guía para «Consultar pedido» › «Número de guía» (Figma 3240:97997,
 * 2026-11-25). Devuelve los datos crudos que `vistaGuiaPublica` (lib/orders/consultaGuia.ts)
 * recorta a lo que puede ver quien tiene la guía en la mano; la página nunca pasa estas filas
 * al navegador.
 *
 * Acepta, en este orden:
 * 1. `shipment_number` («DEL-WO-…», el número impreso en la guía; único por organización);
 * 2. `tracking_number`: la guía de la transportadora o, por compatibilidad, el «TRK…» interno de
 *    antes (se busca, pero nunca se muestra).
 * Antes solo comparaba `tracking_number`, así que el número impreso en la caja no encontraba nada.
 *
 * `organizationId` es obligatorio y sale SIEMPRE del host: sin él, el sitio de cualquier
 * organización rastreaba guías de cualquier otra, y `tracking_number` no es único entre
 * organizaciones (`idx_shipments_tracking` no es UNIQUE). Por eso `.maybeSingle()` sobre el más
 * reciente, nunca `.single()`. Columnas verificadas por MCP el 2026-11-25; el contrato lo comprueba
 * scripts/verify-tracking.mjs contra la base real.
 *
 * No se leen: la dirección, el contacto, el monto de la contraentrega (solo `cod_status`), la
 * `description` interna de los eventos, el teléfono ni la placa del domiciliario, ni la prueba de
 * entrega. El origen del envío no vive en `shipments`.
 *
 * Devuelve `null` si no existe en esta organización (el mismo resultado si es de otra tienda) y
 * `'error'` si la base falló.
 */
export async function getShipmentByTracking(
  guia: GuiaNormalizada,
  organizationId: number,
  zonaOrganizacion: string | null
): Promise<DatosGuia | null | 'error'> {
  const supabase = getSupabaseForPublicRead() as any

  const buscar = (columna: 'shipment_number' | 'tracking_number', valores: string[]) =>
    supabase
      .from('shipments')
      .select(`
      id, organization_id, branch_id, shipment_number, tracking_number, status, fulfillment_mode,
      delivery_city, delivery_department, package_count, weight_kg, cod_status,
      driver_id, carrier_id, external_tracking_url, expected_delivery_date,
      picked_at, dispatched_at, delivered_at, assigned_at, created_at, source_type, source_id
    `)
      .eq('organization_id', organizationId)
      .in(columna, valores)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

  const valores = [guia.compacta, ...(guia.conEspacios ? [guia.conEspacios] : [])]
  let encontradoPor: DatosGuia['encontradoPor'] = 'numero'
  let r = await buscar('shipment_number', [guia.compacta])
  if (!r.error && !r.data) {
    encontradoPor = 'guia'
    r = await buscar('tracking_number', valores)
  }
  if (r.error) {
    console.error('[getShipmentByTracking] error consultando shipments:', r.error.message)
    return 'error'
  }
  const envio = r.data
  if (!envio) return null

  const [eventos, pedido, domiciliario, transportadora, sede] = await Promise.all([
    // Historial: solo el estado canónico, la hora y el motivo; los textos los pone el código.
    supabase
      .from('transport_events')
      .select('canonical_status, event_type, event_time, location_text, reason_code')
      .eq('organization_id', organizationId)
      .eq('reference_type', 'shipment')
      .eq('reference_id', envio.id)
      .order('event_time', { ascending: false })
      .limit(50),
    envio.source_type === 'web_order' && envio.source_id
      ? supabase
          .from('web_orders')
          .select('created_at, confirmed_at, estimated_delivery_at, payment_status')
          .eq('organization_id', organizationId)
          .eq('id', envio.source_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Solo el nombre: aquí se recorta al de pila; nada de teléfono, documento ni vehículo.
    envio.driver_id
      ? supabase
          .from('driver_credentials')
          .select('full_name')
          .eq('organization_id', organizationId)
          .eq('id', envio.driver_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    envio.carrier_id
      ? supabase
          .from('transport_carriers')
          .select('name, tracking_url_template')
          .eq('organization_id', organizationId)
          .eq('id', envio.carrier_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Zona de la sede del envío → la de la organización → America/Bogota (fn_timezone_for).
    envio.branch_id
      ? supabase
          .from('branches')
          .select('timezone')
          .eq('organization_id', organizationId)
          .eq('id', envio.branch_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const t = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    envio,
    eventos: Array.isArray(eventos.data) ? eventos.data : [],
    pedido: pedido.data ?? null,
    domiciliarioNombreCompleto: t(domiciliario.data?.full_name),
    transportadora: transportadora.data
      ? { nombre: t(transportadora.data.name), plantillaUrl: t(transportadora.data.tracking_url_template) }
      : null,
    zona: t(sede.data?.timezone) ?? t(zonaOrganizacion) ?? ZONA_RESPALDO,
    encontradoPor,
  }
}

/**
 * Obtiene rutas activas de una organización con paradas origen/destino
 */
export async function getTransportRoutes(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('transport_routes')
    .select(`
      id, name, code, route_type, estimated_distance_km, estimated_duration_minutes,
      base_fare, currency, is_active,
      origin:transport_stops!origin_stop_id ( id, name, city ),
      destination:transport_stops!destination_stop_id ( id, name, city )
    `)
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('name', { ascending: true })

  if (error) return []
  return data || []
}

/**
 * Obtiene un ticket de transporte por su ticket_number (TKT-*) con datos del viaje
 */
export async function getTicketByNumber(ticketNumber: string) {
  const supabase = getSupabaseForPublicRead()

  const { data: ticket, error } = await supabase
    .from('trip_tickets')
    .select(`
      id, ticket_number, passenger_name, passenger_email, passenger_phone,
      passenger_doc_type, passenger_doc_number, seat_number, fare, total, currency,
      status, payment_status, qr_code, checkin_code, boarding_stop_id, alighting_stop_id,
      created_at,
      trips (
        id, trip_code, trip_date, scheduled_departure, scheduled_arrival, status,
        transport_routes ( id, name, code, estimated_duration_minutes ),
        vehicles ( brand, model, vehicle_type, plate ),
        organizations ( name )
      )
    `)
    .eq('ticket_number', ticketNumber)
    .single()

  if (error || !ticket) return null

  // Obtener nombres de paradas de boarding/alighting
  let boardingStop = null
  let alightingStop = null

  if ((ticket as any).boarding_stop_id) {
    const { data } = await supabase
      .from('transport_stops')
      .select('id, name, city, department, address')
      .eq('id', (ticket as any).boarding_stop_id)
      .single()
    boardingStop = data
  }

  if ((ticket as any).alighting_stop_id) {
    const { data } = await supabase
      .from('transport_stops')
      .select('id, name, city, department, address')
      .eq('id', (ticket as any).alighting_stop_id)
      .single()
    alightingStop = data
  }

  return {
    ...(ticket as any),
    boardingStop,
    alightingStop,
  }
}

/**
 * Obtiene los tickets de un cliente por email para el portal /mi-cuenta
 */
export async function getCustomerTickets(email: string, organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('trip_tickets')
    .select(`
      id, ticket_number, passenger_name, seat_number, fare, total, currency,
      status, payment_status, checkin_code, created_at,
      trips (
        trip_code, trip_date, scheduled_departure,
        transport_routes ( name )
      )
    `)
    .eq('passenger_email', email)
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) return []
  return data || []
}

// ─── Parking: Queries SSR ─────────────────────────────────────

async function getBranchesByOrgUncached(organizationId: number) {
  const supabase = getSupabaseForPublicRead() as any
  const { data, error } = await supabase
    .from('branches')
    .select('id, name, address, city, phone, latitude, longitude, opening_hours, capacity, is_active')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('is_main', { ascending: false })
  if (error) return [] as any[]
  return (data || []) as any[]
}

export async function getParkingZones(organizationId: number) {
  const supabase = getSupabaseForPublicRead() as any
  const branches = await getBranchesByOrg(organizationId)
  if (branches.length === 0) return [] as any[]

  const branchIds = branches.map((b: any) => b.id)
  const { data, error } = await supabase
    .from('parking_zones')
    .select('id, branch_id, name, description, capacity, rate_multiplier, is_covered, is_vip')
    .in('branch_id', branchIds)
    .eq('is_active', true)
    .order('name')
  if (error) return [] as any[]
  return (data || []) as any[]
}

export async function getParkingRates(organizationId: number) {
  const supabase = getSupabaseForPublicRead() as any
  const { data, error } = await supabase
    .from('parking_rates')
    .select('id, vehicle_type, rate_name, unit, price, grace_period_min, lost_ticket_fee')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('vehicle_type')
  if (error) return [] as any[]
  return (data || []) as any[]
}

export async function getParkingPassTypes(organizationId: number) {
  const supabase = getSupabaseForPublicRead() as any
  const { data, error } = await supabase
    .from('parking_pass_types')
    .select('id, name, description, duration_days, price, max_entries_per_day, includes_car_wash, includes_valet, allowed_vehicle_types')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('price')
  if (error) return [] as any[]
  return (data || []) as any[]
}

export async function getParkingAvailability(organizationId: number) {
  const supabase = getSupabaseForPublicRead() as any
  const branches = await getBranchesByOrg(organizationId)
  if (branches.length === 0) return [] as any[]

  const branchIds = branches.map((b: any) => b.id)

  const [zonesRes, spacesRes] = await Promise.all([
    supabase
      .from('parking_zones')
      .select('id, branch_id, name, capacity, is_covered, is_vip')
      .in('branch_id', branchIds)
      .eq('is_active', true),
    supabase
      .from('parking_spaces')
      .select('id, zone_id, state')
      .in('branch_id', branchIds),
  ])

  const zones = (zonesRes.data || []) as any[]
  const spaces = (spacesRes.data || []) as any[]

  return zones.map((zone: any) => {
    const zoneSpaces = spaces.filter((s: any) => s.zone_id === zone.id)
    const free = zoneSpaces.filter((s: any) => s.state === 'free').length
    const occupied = zoneSpaces.filter((s: any) => s.state === 'occupied').length
    const reserved = zoneSpaces.filter((s: any) => s.state === 'reserved').length
    return {
      ...zone,
      total_spaces: zoneSpaces.length,
      available_spaces: free,
      occupied_spaces: occupied,
      reserved_spaces: reserved,
    }
  })
}

// ─── Servicios (type_id=4) ───────────────────────────────────────────────────

/**
 * Obtiene el catálogo de servicios activos (organization_services + service_charges)
 * Para orgs type_id=4 (services). Diferente de getOrganizationServices que usa products.
 */
export async function getOrgServiceCatalog(organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data: orgServices } = await supabase
    .from('organization_services')
    .select('*, services(*)')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('created_at', { ascending: true })

  const { data: charges } = await supabase
    .from('service_charges')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('name', { ascending: true })

  return {
    services: (orgServices || []) as any[],
    charges: (charges || []) as any[],
  }
}

/**
 * Obtiene el detalle de un servicio específico con sus tarifas asociadas
 */
export async function getServiceById(serviceId: string, organizationId: number) {
  const supabase = getSupabaseForPublicRead()

  const { data: orgService } = await supabase
    .from('organization_services')
    .select('*, services(*)')
    .eq('id', serviceId)
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .single()

  if (!orgService) return null

  const { data: charges } = await supabase
    .from('service_charges')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('name', { ascending: true })

  return {
    service: orgService as any,
    charges: (charges || []) as any[],
  }
}

async function getWebsitePagesUncached(organizationId: number): Promise<WebsitePage[]> {
  const supabase = getSupabaseForPublicRead()

  const { data, error } = await supabase
    .from('website_pages')
    .select('*')
    .eq('organization_id', organizationId)
    .order('header_order', { ascending: true })

  if (error || !data) return []
  return data as WebsitePage[]
}

/**
 * Obtiene el impuesto predeterminado de la organización (is_default=true, is_active=true)
 */
async function getDefaultTaxUncached(organizationId: number): Promise<{ name: string; rate: number; taxIncluded: boolean } | null> {
  const supabase = getSupabaseForPublicRead()
  if (!supabase) return null
  const { data } = await (supabase as any)
    .from('organization_taxes')
    .select('name, rate, tax_included')
    .eq('organization_id', organizationId)
    .eq('is_default', true)
    .eq('is_active', true)
    .single()
  if (!data) return null
  return { name: data.name, rate: Number(data.rate), taxIncluded: data.tax_included === true }
}

// ============================================================
// QUERIES — MENÚS NOMBRADOS (website_menus + website_menu_items)
// ============================================================

/**
 * Construye árbol jerárquico desde una lista plana de WebsiteMenuItem.
 * Soporta parent_item_id para anidación.
 */
function buildMenuItemTree(
  flat: WebsiteMenuItem[],
  pages?: Map<string, { id: string; slug: string; title: string }>,
  categories?: Map<number, { id: number; name: string; slug: string }>
): WebsiteMenuItemWithChildren[] {
  const map = new Map<string, WebsiteMenuItemWithChildren>()
  const roots: WebsiteMenuItemWithChildren[] = []

  flat.forEach(item => {
    // Si es item de tipo página y la página no existe o no está publicada, se omite
    if (item.item_type === 'page' && item.page_id && !pages?.get(item.page_id)) return
    map.set(item.id, {
      ...item,
      children: [],
      page: pages?.get(item.page_id ?? '') ?? null,
      category: categories?.get(item.category_id ?? -1) ?? null,
    })
  })

  flat.forEach(item => {
    const node = map.get(item.id)
    if (!node) return
    if (item.parent_item_id === null) {
      roots.push(node)
    } else {
      const parent = map.get(item.parent_item_id)
      if (parent) {
        parent.children.push(node)
      } else {
        roots.push(node)
      }
    }
  })

  const sortChildren = (items: WebsiteMenuItemWithChildren[]): WebsiteMenuItemWithChildren[] => {
    return items
      .sort((a, b) => a.display_order - b.display_order)
      .map(i => ({ ...i, children: sortChildren(i.children) }))
  }

  return sortChildren(roots)
}

/**
 * Menús por sede (V2, ADR-002 D3). `website_menus.branch_id` NULL = menú del sitio principal; con
 * valor, copia propia de esa sede (`source_menu_id` apunta al original del principal).
 *
 * - Sin sede (`branchId === undefined`): solo menús del principal. Las copias de sede nunca salen
 *   en el sitio principal.
 * - Con sede: el menú de la sede si existe; si no, el del principal. Una copia de sede reemplaza a
 *   su original (aunque la sede la haya desactivado: desactivarla es ocultarlo en esa sede). Los
 *   menús de otras sedes no salen nunca.
 *
 * Recibe las filas SIN filtrar por `is_active` cuando hay sede, para poder respetar una copia
 * desactivada; filtra `is_active` al final.
 */
function menusParaSede(menus: WebsiteMenu[], branchId: number | undefined): WebsiteMenu[] {
  if (branchId === undefined) {
    return menus.filter(m => m.branch_id === null && m.is_active)
  }
  const reemplazados = new Set(
    menus
      .filter(m => m.branch_id === branchId && m.source_menu_id)
      .map(m => m.source_menu_id as string)
  )
  return menus.filter(m => {
    if (!m.is_active) return false
    if (m.branch_id === null) return !reemplazados.has(m.id)
    return m.branch_id === branchId
  })
}

/** `branchId` válido para interpolar en un filtro `.or()` de PostgREST. */
function sedeValida(branchId: number | undefined): branchId is number {
  return typeof branchId === 'number' && Number.isInteger(branchId) && branchId > 0
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Obtiene todos los menús de una organización con sus items en árbol jerárquico.
 * Incluye datos relacionados (páginas y categorías) para cada item.
 */
async function getWebsiteMenusUncached(organizationId: number): Promise<WebsiteMenuWithItems[]> {
  const supabase = getSupabaseForPublicRead()
  if (!supabase) return []

  // Solo menús del sitio principal: las copias por sede (branch_id no nulo) nunca salen aquí.
  const { data: menus, error: menusError } = await (supabase as any)
    .from('website_menus')
    .select('*')
    .eq('organization_id', organizationId)
    .is('branch_id', null)
    .eq('is_active', true)
    .order('header_order', { ascending: true })

  if (menusError || !menus || menus.length === 0) return []

  const { data: items, error: itemsError } = await (supabase as any)
    .from('website_menu_items')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('display_order', { ascending: true })

  if (itemsError || !items) {
    return (menus as WebsiteMenu[]).map(m => ({ ...m, items: [] }))
  }

  // Cargar páginas relacionadas (para items de tipo 'page' y 'policy')
  const pageIds = (items as WebsiteMenuItem[])
    .filter(i => i.page_id)
    .map(i => i.page_id!) as string[]
  let pagesMap = new Map<string, { id: string; slug: string; title: string }>()
  if (pageIds.length > 0) {
    const { data: pages } = await (supabase as any)
      .from('website_pages')
      .select('id, slug, title')
      .in('id', pageIds)
      .eq('organization_id', organizationId)
      .eq('is_published', true)
    if (pages) {
      pagesMap = new Map(pages.map((p: any) => [p.id as string, p]))
    }
  }

  // Cargar categorías relacionadas (para items de tipo 'category')
  const categoryIds = (items as WebsiteMenuItem[])
    .filter(i => i.category_id)
    .map(i => i.category_id!) as number[]
  let categoriesMap = new Map<number, { id: number; name: string; slug: string }>()
  if (categoryIds.length > 0) {
    const { data: cats } = await (supabase as any)
      .from('categories')
      .select('id, name, slug')
      .in('id', categoryIds)
      .eq('organization_id', organizationId)
    if (cats) {
      categoriesMap = new Map(cats.map((c: any) => [c.id as number, c]))
    }
  }

  // Agrupar items por menu_id y construir árbol
  const itemsByMenu = new Map<string, WebsiteMenuItem[]>()
  ;(items as WebsiteMenuItem[]).forEach(item => {
    const existing = itemsByMenu.get(item.menu_id) || []
    existing.push(item)
    itemsByMenu.set(item.menu_id, existing)
  })

  return (menus as WebsiteMenu[]).map(menu => ({
    ...menu,
    items: buildMenuItemTree(itemsByMenu.get(menu.id) || [], pagesMap, categoriesMap),
  }))
}

/**
 * Obtiene menús filtrados por ubicación (header, footer, both).
 * Los menús con location='both' se incluyen en ambos filtros.
 * Filtra en SQL para no traer menús innecesarios.
 */
async function getWebsiteMenusByLocationUncached(
  organizationId: number,
  location: 'header' | 'footer',
  branchId?: number
): Promise<WebsiteMenuWithItems[]> {
  const supabase = getSupabaseForPublicRead()
  if (!supabase) return []

  // Filtrar por location en SQL: incluir 'both' siempre
  let menusQuery = (supabase as any)
    .from('website_menus')
    .select('*')
    .eq('organization_id', organizationId)
    .in('location', [location, 'both'])
  if (sedeValida(branchId)) {
    // Sede: menús del principal + copias de ESTA sede; menusParaSede elige y filtra is_active.
    menusQuery = menusQuery.or(`branch_id.is.null,branch_id.eq.${branchId}`)
  } else {
    // Sitio principal: exactamente la consulta de antes, más branch_id IS NULL.
    menusQuery = menusQuery.is('branch_id', null).eq('is_active', true)
  }
  const { data: menusRaw, error: menusError } = await menusQuery
    .order(location === 'footer' ? 'footer_order' : 'header_order', { ascending: true })

  if (menusError || !menusRaw || menusRaw.length === 0) return []
  const menus = menusParaSede(menusRaw as WebsiteMenu[], sedeValida(branchId) ? branchId : undefined)
  if (menus.length === 0) return []

  const { data: items, error: itemsError } = await (supabase as any)
    .from('website_menu_items')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('display_order', { ascending: true })

  if (itemsError || !items) {
    return (menus as WebsiteMenu[]).map(m => ({ ...m, items: [] }))
  }

  // Cargar páginas relacionadas (para items de tipo 'page' y 'policy')
  const pageIds = (items as WebsiteMenuItem[])
    .filter(i => i.page_id)
    .map(i => i.page_id!) as string[]
  let pagesMap = new Map<string, { id: string; slug: string; title: string }>()
  if (pageIds.length > 0) {
    const { data: pages } = await (supabase as any)
      .from('website_pages')
      .select('id, slug, title')
      .in('id', pageIds)
      .eq('organization_id', organizationId)
      .eq('is_published', true)
    if (pages) {
      pagesMap = new Map(pages.map((p: any) => [p.id as string, p]))
    }
  }

  // Cargar categorías relacionadas (para items de tipo 'category')
  const categoryIds = (items as WebsiteMenuItem[])
    .filter(i => i.category_id)
    .map(i => i.category_id!) as number[]
  let categoriesMap = new Map<number, { id: number; name: string; slug: string }>()
  if (categoryIds.length > 0) {
    const { data: cats } = await (supabase as any)
      .from('categories')
      .select('id, name, slug')
      .in('id', categoryIds)
      .eq('organization_id', organizationId)
    if (cats) {
      categoriesMap = new Map(cats.map((c: any) => [c.id as number, c]))
    }
  }

  // Agrupar items por menu_id y construir árbol
  const itemsByMenu = new Map<string, WebsiteMenuItem[]>()
  ;(items as WebsiteMenuItem[]).forEach(item => {
    const existing = itemsByMenu.get(item.menu_id) || []
    existing.push(item)
    itemsByMenu.set(item.menu_id, existing)
  })

  return (menus as WebsiteMenu[]).map(menu => ({
    ...menu,
    items: buildMenuItemTree(itemsByMenu.get(menu.id) || [], pagesMap, categoriesMap),
  }))
}

/**
 * Obtiene un menú específico por ID con sus items en árbol jerárquico.
 * Útil para cargar el menú asignado a header_menu_id o header_mega_menu_id.
 */
async function getMenuByIdUncached(
  menuId: string,
  organizationId: number,
  branchId?: number
): Promise<WebsiteMenuWithItems | null> {
  const supabase = getSupabaseForPublicRead()
  if (!supabase) return null

  // Service role: sin el filtro por organización, un `header_menu_id` ajeno
  // (la FK no exige que el menú sea de la misma organización) pintaría el
  // menú de otra. Igual con sus ítems, páginas y categorías.
  let menu: WebsiteMenu | null = null
  if (sedeValida(branchId) && UUID_RE.test(menuId)) {
    // Sede: la copia de esta sede del menú pedido si existe; si no, el menú pedido (del principal
    // o, si los ajustes de la sede ya apuntan a su copia, la propia copia). Nunca el de otra sede.
    const { data: filas, error: menuError } = await (supabase as any)
      .from('website_menus')
      .select('*')
      .eq('organization_id', organizationId)
      .or(`id.eq.${menuId},and(source_menu_id.eq.${menuId},branch_id.eq.${branchId})`)
    if (menuError || !filas) return null
    const lista = filas as WebsiteMenu[]
    const copia = lista.find(m => m.branch_id === branchId && m.source_menu_id === menuId)
    const pedido = lista.find(m => m.id === menuId && (m.branch_id === null || m.branch_id === branchId))
    const elegido = copia ?? pedido ?? null
    menu = elegido && elegido.is_active ? elegido : null
  } else {
    // Sitio principal: exactamente la consulta de antes, más branch_id IS NULL.
    const { data, error: menuError } = await (supabase as any)
      .from('website_menus')
      .select('*')
      .eq('id', menuId)
      .eq('organization_id', organizationId)
      .is('branch_id', null)
      .eq('is_active', true)
      .maybeSingle()
    if (menuError) return null
    menu = (data as WebsiteMenu | null) ?? null
  }

  if (!menu) return null

  const { data: items, error: itemsError } = await (supabase as any)
    .from('website_menu_items')
    .select('*')
    .eq('menu_id', menu.id)
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('display_order', { ascending: true })

  if (itemsError || !items) {
    return { ...(menu as WebsiteMenu), items: [] }
  }

  // Cargar páginas relacionadas
  const pageIds = (items as WebsiteMenuItem[])
    .filter(i => i.page_id)
    .map(i => i.page_id!) as string[]
  let pagesMap = new Map<string, { id: string; slug: string; title: string }>()
  if (pageIds.length > 0) {
    const { data: pages } = await (supabase as any)
      .from('website_pages')
      .select('id, slug, title')
      .in('id', pageIds)
      .eq('organization_id', organizationId)
      .eq('is_published', true)
    if (pages) {
      pagesMap = new Map(pages.map((p: any) => [p.id as string, p]))
    }
  }

  // Cargar categorías relacionadas
  const categoryIds = (items as WebsiteMenuItem[])
    .filter(i => i.category_id)
    .map(i => i.category_id!) as number[]
  let categoriesMap = new Map<number, { id: number; name: string; slug: string }>()
  if (categoryIds.length > 0) {
    const { data: cats } = await (supabase as any)
      .from('categories')
      .select('id, name, slug')
      .in('id', categoryIds)
      .eq('organization_id', organizationId)
    if (cats) {
      categoriesMap = new Map(cats.map((c: any) => [c.id as number, c]))
    }
  }

  return {
    ...(menu as WebsiteMenu),
    items: buildMenuItemTree(items as WebsiteMenuItem[], pagesMap, categoriesMap),
  }
}

// ─── Testimonios (FASE 6) ────────────────────────────────────────────────────

export interface TestimonialRow {
  id: string
  organization_id: number
  customer_id: string | null
  author_name: string
  author_role: string | null
  author_company: string | null
  author_avatar: string | null
  content: string
  rating: number
  is_featured: boolean
  is_active: boolean
  source: string
  source_url: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

/**
 * Obtiene los testimonios activos de una organización desde la tabla `testimonials`.
 *
 * Opciones:
 * - `featuredOnly`: filtra `is_featured = true` (data_source = 'featured').
 * - `limit`: cantidad máxima a devolver (default 50).
 *
 * El ordenamiento/aleatorizado se hace en el componente para respetar
 * `randomize_order` y `sort_order` configurados en el editor.
 */
export async function getOrganizationTestimonials(
  organizationId: number,
  options: { featuredOnly?: boolean; limit?: number } = {}
): Promise<TestimonialRow[]> {
  const supabase = getSupabaseForPublicRead()
  const { featuredOnly = false, limit = 50 } = options

  let query = supabase
    .from('testimonials')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('is_active', true)

  if (featuredOnly) {
    query = query.eq('is_featured', true)
  }

  query = query.order('sort_order', { ascending: true }).limit(limit)

  const { data, error } = await query
  if (error || !data) return []
  return data as TestimonialRow[]
}

// ---------------------------------------------------------------------------
// Caché de datos estructurales.
//
// Cada función de arriba conserva su implementación intacta (sufijo
// `Uncached`) y se exporta envuelta, con la MISMA firma pública, así que
// ningún llamador cambia. Solo se cachea lo que no caduca: organización,
// páginas, menús, navegación, categorías, sucursales, impuestos y píxeles.
// Precios, stock y disponibilidad se quedan fuera a propósito.
// ---------------------------------------------------------------------------

export const getOrganizationBySubdomain = cacheStructural('getOrganizationBySubdomain', getOrganizationBySubdomainUncached, SETTINGS_TTL)
export const getOrganizationByCustomDomain = cacheStructural('getOrganizationByCustomDomain', getOrganizationByCustomDomainUncached, SETTINGS_TTL)
export const getOrganizationBranches = cacheStructural('getOrganizationBranches', getOrganizationBranchesUncached, SETTINGS_TTL)
export const getBranchesByOrg = cacheStructural('getBranchesByOrg', getBranchesByOrgUncached, SETTINGS_TTL)
export const getMetaPixelId = cacheStructural('getMetaPixelId', getMetaPixelIdUncached, SETTINGS_TTL)
export const getGoogleAdsConfig = cacheStructural('getGoogleAdsConfig', getGoogleAdsConfigUncached, SETTINGS_TTL)
export const getDefaultTax = cacheStructural('getDefaultTax', getDefaultTaxUncached, SETTINGS_TTL)
export const getOrdenAtributos = cacheStructural('getOrdenAtributos', getOrdenAtributosUncached, CONTENT_TTL)
export const getOrganizationTags = cacheStructural('getOrganizationTags', getOrganizationTagsUncached, SETTINGS_TTL)
export const getOrganizationCategories = cacheStructural('getOrganizationCategories', getOrganizationCategoriesUncached, CONTENT_TTL)
export const getCategoryBySlug = cacheStructural('getCategoryBySlug', getCategoryBySlugUncached, CONTENT_TTL)
export const getSubcategories = cacheStructural('getSubcategories', getSubcategoriesUncached, CONTENT_TTL)
export const getParentCategory = cacheStructural('getParentCategory', getParentCategoryUncached, CONTENT_TTL)
export const getMenuCategories = cacheStructural('getMenuCategories', getMenuCategoriesUncached, CONTENT_TTL)
export const getWebsitePageBySlug = cacheStructural('getWebsitePageBySlug', getWebsitePageBySlugUncached, CONTENT_TTL)
export const getWebsitePageByType = cacheStructural('getWebsitePageByType', getWebsitePageByTypeUncached, CONTENT_TTL)
export const getWebsitePages = cacheStructural('getWebsitePages', getWebsitePagesUncached, CONTENT_TTL)
export const getWebsitePagesByIds = cacheStructural('getWebsitePagesByIds', getWebsitePagesByIdsUncached, CONTENT_TTL)
export const getWebsiteHeaderNav = cacheStructural('getWebsiteHeaderNav', getWebsiteHeaderNavUncached, CONTENT_TTL)
export const getWebsiteHeaderNavTree = cacheStructural('getWebsiteHeaderNavTree', getWebsiteHeaderNavTreeUncached, CONTENT_TTL)
export const getWebsiteFooterNav = cacheStructural('getWebsiteFooterNav', getWebsiteFooterNavUncached, CONTENT_TTL)
export const getWebsiteFooterNavTree = cacheStructural('getWebsiteFooterNavTree', getWebsiteFooterNavTreeUncached, CONTENT_TTL)
export const getWebsiteMenus = cacheStructural('getWebsiteMenus', getWebsiteMenusUncached, CONTENT_TTL)
export const getWebsiteMenusByLocation = cacheStructural('getWebsiteMenusByLocation', getWebsiteMenusByLocationUncached, CONTENT_TTL)
export const getMenuById = cacheStructural('getMenuById', getMenuByIdUncached, CONTENT_TTL)

// ---------------------------------------------------------------------------
// Caché del catálogo (ver lib/supabase/cache.ts, sección "Caché del CATÁLOGO").
//
// Misma firma pública que antes. `cache()` de React sigue deduplicando dentro
// de una misma petición (layout + page + generateMetadata); `cacheCatalog`
// añade la caché ENTRE peticiones con TTL corto y etiqueta por organización,
// que el ERP invalida al editar productos, precios o stock.
// ---------------------------------------------------------------------------

const getOrganizationProductsCached = cache(
  cacheCatalog('getOrganizationProducts', getOrganizationProductsUncached, (...args) => args[0])
)

/**
 * Productos del listado con estado de la consulta (paquete 5-nov E). `error: true` = la consulta
 * falló (ya registrada en el log); `products` vacío NO significa que la tienda no tenga productos.
 */
export async function getOrganizationProductsConEstado(
  organizationId: number,
  limit = 12,
  branchId?: number | null,
): Promise<{ products: any[]; error: boolean }> {
  try {
    return { products: await getOrganizationProductsCached(organizationId, limit, branchId), error: false }
  } catch (e) {
    if (!(e instanceof ErrorConsultaCatalogo)) {
      console.error('[queries] getOrganizationProducts falló', { organizationId, limit, branchId, error: e instanceof Error ? e.message : String(e) })
    }
    return { products: [], error: true }
  }
}

/** Tamaño de página del listado general que se carga por partes (cada página es una entrada de caché < 2 MB). */
export const PAGINA_LISTADO_GENERAL = PRODUCT_LIST_PAGE

/**
 * Una página (500) del listado general a partir de `desde` (paquete 5-nov E, QA 27-oct).
 * Misma consulta, orden por id, stock y carta que `getOrganizationProducts`; cada página se
 * cachea por separado, así ninguna respuesta pasa el tope de 2 MB de unstable_cache.
 */
export async function getOrganizationProductsPagina(
  organizationId: number,
  desde: number,
  branchId?: number | null,
): Promise<{ products: any[]; error: boolean }> {
  const inicio = Math.max(0, Math.floor(desde) || 0)
  if (inicio === 0) return getOrganizationProductsConEstado(organizationId, PRODUCT_LIST_PAGE, branchId)
  try {
    return { products: await getOrganizationProductsCached(organizationId, PRODUCT_LIST_PAGE, branchId ?? null, inicio), error: false }
  } catch (e) {
    if (!(e instanceof ErrorConsultaCatalogo)) {
      console.error('[queries] getOrganizationProductsPagina falló', { organizationId, desde: inicio, branchId, error: e instanceof Error ? e.message : String(e) })
    }
    return { products: [], error: true }
  }
}

/** Misma firma pública que antes: con error devuelve [] (registrado, sin cachear el vacío). */
export const getOrganizationProducts = async (organizationId: number, limit = 12, branchId?: number | null) =>
  (await getOrganizationProductsConEstado(organizationId, limit, branchId)).products

/**
 * Total real de productos del listado general (padres activos, categorías y carta de la sede):
 * `count: 'exact'` sin traer filas. `null` si la consulta falla.
 */
const contarProductosListadoUncached = async (organizationId: number, branchId?: number | null): Promise<number | null> => {
  const supabase = getSupabaseForPublicRead()
  const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
  if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return 0
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  let query = supabase
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .is('parent_product_id', null)
  if (allowedCategoryIds) query = query.in('category_id', allowedCategoryIds)
  query = excluirNoListados(query, cartaSede)
  const { count, error } = await query
  if (error) {
    console.error('[queries] contarProductosListado falló', { organizationId, branchId, error: error.message })
    throw new ErrorConsultaCatalogo(error.message)
  }
  return count ?? 0
}
const contarProductosListadoCached = cache(
  cacheCatalog('contarProductosListado', contarProductosListadoUncached, (...args) => args[0])
)
export async function contarProductosListado(organizationId: number, branchId?: number | null): Promise<number | null> {
  try { return await contarProductosListadoCached(organizationId, branchId) } catch { return null }
}
export const getOrganizationProductsInCategories = cache(
  cacheCatalog('getOrganizationProductsInCategories', getOrganizationProductsInCategoriesUncached, (...args) => args[0])
)
export const getOfferProducts = cache(
  cacheCatalog('getOfferProducts', getOfferProductsUncached, (...args) => args[0])
)
export const getProductsByCategoryIds = cache(
  cacheCatalog('getProductsByCategoryIds', getProductsByCategoryIdsUncached, (...args) => args[0])
)
export const getProductsByCategory = cacheCatalog('getProductsByCategory', getProductsByCategoryUncached, (...args) => args[0])
// Una sola lista de ids para todas las páginas de la categoría. La clave no
// lleva `page`: si cada página cacheara su total, al cargar productos la
// página 1 anunciaría el conteo nuevo y la página 2 seguiría con el corte viejo.
export const getOrdenListadoCategoria = cacheCatalog(
  'getOrdenListadoCategoria',
  getOrdenListadoCategoriaUncached,
  (...args) => args[0],
)
// cache() de React deduplica dentro de la petición. No va en cacheCatalog:
// el resultado incluye el número de página y volvería a separar los totales.
export const getProductsByCategoryPaginated = cache(getProductsByCategoryPaginatedUncached)
export const getFichasListadoCategoria = cacheCatalog(
  'getFichasListadoCategoria',
  getFichasListadoCategoriaUncached,
  (...args) => args[0],
)
export const getMenuProducts = cacheCatalog('getMenuProducts', getMenuProductsUncached, (...args) => args[0])
// Carta completa paginada (menu_full / menu_preview). Solo la piden las páginas con esas secciones.
export const getMenuCatalogProducts = cache(
  cacheCatalog('getMenuCatalogProducts', getMenuCatalogProductsUncached, (...args) => args[0])
)
export const getProductosConEleccion = cache(
  cacheCatalog('getProductosConEleccion', getProductosConEleccionUncached, (...args) => args[0])
)
// Ventas web por producto de una organización («más vendidos»).
//
// Incidente 2026-11-21 (org 358, ~1.700 visitas a la portada en 30 min): con la
// caché del catálogo (30 s y la etiqueta `catalogo-<org>`, que el ERP invalida
// en cada cambio de stock) esta consulta paginada se recalculaba sin parar; al
// lentearse la base, sus fallos no quedaban en caché y cada visita la relanzaba
// completa (10.815 consultas en media hora) y frenó también al ERP.
// Ahora: caché propia de 10 minutos, fuera de la etiqueta del catálogo (el orden
// de «más vendidos» no necesita estar al segundo); si la base falla se sirve el
// último resultado guardado, y sin ninguno, un mapa vacío (la tienda no se cae).
export const VENTAS_WEB_TTL = 600
const getWebSalesByProductCacheada = cacheStructural(
  'getWebSalesByProduct',
  getWebSalesByProductUncached,
  VENTAS_WEB_TTL
)
export const getWebSalesByProduct = cache(async (organizationId: number): Promise<Record<number, number>> => {
  try {
    return await getWebSalesByProductCacheada(organizationId)
  } catch (err) {
    console.error('[queries] getWebSalesByProduct sin datos:', err instanceof Error ? err.message : err)
    return {}
  }
})

// Platos elegidos por id para `signature_dishes` cuando no están entre los
// 500 que precarga getOrganizationProducts (cartas grandes). Misma consulta
// que favoritos/re-pedidos (organización + sede + carta de la sede), con la
// caché del catálogo: la clave incluye los ids, así que una misma sección no
// vuelve a consultar en cada visita.
export const getProductsByIdsCatalog = cache(
  cacheCatalog('getProductsByIds', getProductsByIds, (...args) => args[1])
)
