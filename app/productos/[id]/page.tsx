import { urlPublicaStorage } from '@/lib/storage/urlPublica'
import { configResenasSitio } from '@/lib/resenas/ajustesResenas'
import { getOrgContext } from '@/lib/get-org-context'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'
import { OrganizationLayout } from '@/components/site/OrganizationLayout'
import { NotFoundPage } from '@/components/site/NotFoundPage'
import { isValidUUID } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Metadata } from 'next'
import { cache } from 'react'
import Link from '@/components/site/Enlace'
import { permanentRedirect } from 'next/navigation'
import { ShoppingCart, Package, Truck, Shield, Star, Layers } from 'lucide-react'
import { AddToCartButton } from '@/components/site/AddToCartButton'
import { ProductImageGallery } from '@/components/site/ProductImageGallery'
import { StickyAddToCart } from '@/components/site/StickyAddToCart'
import { ProductReviews } from '@/components/site/reviews/ProductReviews'
import { RelatedProducts } from '@/components/site/RelatedProducts'
import { ExpandableDescription } from '@/components/site/ExpandableDescription'
import { ReviewSummaryBadge } from '@/components/site/reviews/ReviewSummaryBadge'
import { getProductVariants, getProductModifierGroups, getProductModifierGroupsDe, getWebStockBranchIds, normalizeProductPrices, getWebsitePageByType, countVariantsByParent, getCartaSedeParaListado, getOrganizationBranches, getOrdenAtributos, getWebSalesByProduct } from '@/lib/supabase/queries'
import { aplicarCartaSede, resolverSedeCarta } from '@/lib/products/carta-sede'
import { exigeEleccion } from '@/lib/products/modificadores'
import { soldOutReturnLabel } from '@/lib/menu/menuFull'
import { getPlantillaPublica } from '@/lib/website/v2/lectorPublico'
import { getAllowedCategoryIds } from '@/lib/outlet/catalog-helpers'
import { filterStockByBranches } from '@/lib/stock'
import { SELECT_PADRE_ESTADO, esProductoVisibleEnWeb } from '@/lib/products/visibilidad-web'
import { ProductDetailActions } from './ProductDetailActions'
import { MetaPixelViewContent } from '@/components/site/MetaPixelEvents'
import { ContadorColumnas } from '@/components/site/ContadorColumnas'
import { soloContador } from '@/lib/website/contadorColumnas'
import { ContadoresDe } from '@/components/site/ContadorPublico'
import { conversionManda, type ConversionSitio } from '@/lib/website/conversion'
import { PrecioFicha } from '@/components/site/PrecioFicha'
import { ProductDetailRenderer, type ExtrasFicha } from '@/components/sections/product-detail/ProductDetailRenderer'
import { TIPO_COMPLETA_EL_LOOK, TIPO_PAGINADOR_FICHA, TIPO_PESTANAS_ANCLA, planPestanasFicha, tieneBloque } from '@/components/sections/product-detail/fichaTienda'
import { normalizarCompletaElLook } from '@/lib/website/v2/contrato/seccionesTienda'
import { barraDeFicha } from '@/components/sections/product-detail/barraFicha'
import { FichaEnVivo } from '@/components/sections/product-detail/FichaEnVivo'
import { getAjustesSitio } from '@/lib/website/ajustesSitio.server'
import { getPaginadorFicha } from '@/lib/queries/tienda/pager'
import { getCompletaElLook } from '@/lib/queries/tienda/look'
import { getZonasEnvioFicha } from '@/lib/queries/tienda/envioFicha'
import { getRelacionadosFicha } from '@/lib/queries/tienda/relacionados'
import { leerOpcionesDescripcion, leerOpcionesEtiquetasFicha, leerOpcionesRelacionados, relacionadosPideDatos } from '@/lib/website/v2/seccionesFicha'
import { conPrefijo } from '@/lib/outlet/rutaSitio'
import { textoPlanoONulo } from '@/lib/texto/textoPlano'
import { caminoCategoria, navegacionFicha } from '@/lib/navegacion/volver'
import { colorCabeceraDe } from '@/lib/navegacion/coloresVolver'
import { BarraVolverMovil } from '@/components/site/volver/BarraVolverMovil'
import { EncabezadoPagina } from '@/components/site/volver/EncabezadoPagina'
import { ProveedorFichaVolumen } from '@/components/site/volumen/EscalonesTiendaContext'

export const dynamic = 'force-dynamic'
// Tope de la función (incidente 2026-11-28): con la base lenta las lecturas se cortan a los 10 s
// (createLecturaClient) y la página responde con caché o respaldo; nunca colgada minutos.
export const maxDuration = 30

// cache() deduplica la llamada a getProduct dentro del mismo request
// (generateMetadata + page la llaman con los mismos argumentos)
const getProduct = cache(async (productUuid: string, organizationId: number, branchId?: number | null): Promise<any | null> => {
  const supabase = createAdminClient() || createPublicClient()
  
  // `as any` se conserva: hoy `Database` (types/database.ts) resuelve a `never` para
  // supabase-js y quitarlo aquí rompe el tipo de `data` (ver el AVISO de ese archivo).
  const { data, error } = await (supabase as any)
    .from('products')
    .select(`
      *,
      product_prices (id, price, compare_price, effective_to),
      product_images (*),
      stock_levels ( branch_id, qty_on_hand, qty_reserved ),
      ${SELECT_PADRE_ESTADO}
    `)
    .eq('product_images.archivo_disponible', true)
    .is('product_prices.effective_to', null)
    .eq('uuid', productUuid)
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .single()
  
  if (error || !data) return null
  // Variante de un padre eliminado: responde como no encontrado (misma consulta, sin
  // lecturas extra por render).
  if (!esProductoVisibleEnWeb(data, organizationId)) return null

  // F3-R3: si hay outlet activo, validar que la categoría del producto sea visible
  if (Number.isFinite(branchId)) {
    const allowedCategoryIds = await getAllowedCategoryIds(organizationId, branchId)
    if (allowedCategoryIds !== null && allowedCategoryIds.length === 0) return null
    if (allowedCategoryIds !== null && !allowedCategoryIds.includes(data.category_id)) return null
  }

  const webBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  const [filtered] = filterStockByBranches(normalizeProductPrices([data as any]), webBranchIds)
  // Carta por sede (sin sede: null, sin cambios). Oculto en la sede → no encontrado.
  const cartaSede = await getCartaSedeParaListado(organizationId, branchId)
  if (!cartaSede) return filtered
  const [conCarta] = aplicarCartaSede([filtered], cartaSede)
  return conCarta ?? null
})

/**
 * Relacionados de siempre: misma categoría, luego misma etiqueta, luego al azar. Con
 * `prioridadEtiqueta` (fuente «Misma etiqueta» de la sección), la etiqueta va primero.
 * `sku` y `tag_id` viajan para «Comprados juntos» (línea del carrito) y el orden por etiqueta.
 */
async function getRelatedProducts(organizationId: number, categoryId: number | null, tagId: number | null, currentProductId: number, limit: number = 8, branchId?: number | null, prioridadEtiqueta = false): Promise<any[]> {
  const supabase = createAdminClient() || createPublicClient()
  const selectFields = `
    id, uuid, name, sku, tag_id, is_parent, track_stock,
    product_prices (id, price, compare_price, effective_to),
    product_images (
      id, storage_path, is_primary, display_order,
      shared_image_id,
      shared_images ( storage_path )
    ),
    stock_levels ( branch_id, qty_on_hand, qty_reserved )
  `
  const collected = new Map<number, any>()

  // F3-R3: categorías permitidas para el outlet
  const allowedCategoryIds = Number.isFinite(branchId)
    ? await getAllowedCategoryIds(organizationId, branchId)
    : null

  // 1. Por categoría (con «Misma etiqueta», la etiqueta primero)
  const porEtiqueta = async () => {
    let q = (supabase as any)
      .from('products')
      .select(selectFields)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('tag_id', tagId)
      .eq('status', 'active')
      .is('parent_product_id', null)
      .neq('id', currentProductId)
      .limit(limit)
    if (allowedCategoryIds) q = q.in('category_id', allowedCategoryIds)
    const { data } = await q
    if (data) data.forEach((p: any) => collected.set(p.id, p))
  }
  if (prioridadEtiqueta && tagId) await porEtiqueta()
  if (categoryId && collected.size < limit) {
    let q = (supabase as any)
      .from('products')
      .select(selectFields)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('category_id', categoryId)
      .eq('status', 'active')
      .is('parent_product_id', null)
      .neq('id', currentProductId)
      .limit(limit)
    if (allowedCategoryIds) q = q.in('category_id', allowedCategoryIds)
    const { data } = await q
    if (data) data.forEach((p: any) => collected.set(p.id, p))
  }

  // 2. Por tag (si no fue primero)
  if (!prioridadEtiqueta && tagId && collected.size < limit) {
    let q = (supabase as any)
      .from('products')
      .select(selectFields)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('tag_id', tagId)
      .eq('status', 'active')
      .is('parent_product_id', null)
      .neq('id', currentProductId)
      .limit(limit)
    if (allowedCategoryIds) q = q.in('category_id', allowedCategoryIds)
    const { data } = await q
    if (data) data.forEach((p: any) => collected.set(p.id, p))
  }

  // 3. Fallback: productos aleatorios de la misma organización
  if (collected.size < limit) {
    let q = (supabase as any)
      .from('products')
      .select(selectFields)
      .eq('product_images.archivo_disponible', true)
      .is('product_prices.effective_to', null)
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .is('parent_product_id', null)
      .neq('id', currentProductId)
      .limit(limit * 2)
    if (allowedCategoryIds) q = q.in('category_id', allowedCategoryIds)
    const { data } = await q
    if (data) data.forEach((p: any) => collected.set(p.id, p))
  }

  // Filtrar stock por sucursales web (o por outlet activo)
  const stockBranchIds = (branchId !== undefined && branchId !== null)
    ? [branchId]
    : await getWebStockBranchIds(organizationId)
  const all = aplicarCartaSede(
    filterStockByBranches(normalizeProductPrices(Array.from(collected.values())), stockBranchIds),
    await getCartaSedeParaListado(organizationId, branchId)
  )

  // Contar variantes para productos padre (necesario para que ProductCard
  // muestre "Elegir" en vez de "Agregar" en productos con variantes).
  const parentIds = all.filter((p: any) => p.is_parent).map((p: any) => p.id)
  const variantCountMap = await countVariantsByParent(supabase as any, parentIds)
  all.forEach((p: any) => {
    if (p.is_parent) p.variant_count = variantCountMap[p.id] || 0
  })

  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]]
  }
  return all.slice(0, limit)
}

/**
 * Enlaces antiguos o externos con el id numérico (`/productos/133972`): la ficha solo se sirve
 * por UUID. Devuelve el UUID del producto activo de la organización, o null.
 */
async function uuidDeIdNumerico(id: string, organizationId: number): Promise<string | null> {
  if (!/^\d{1,12}$/.test(id)) return null
  const supabase = createAdminClient() || createPublicClient()
  const { data } = await (supabase as any)
    .from('products')
    .select('uuid')
    .eq('id', Number(id))
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .maybeSingle()
  return data?.uuid && isValidUUID(data.uuid) ? data.uuid : null
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const ctx = await getOrgContext()
  if (!ctx) return { title: 'Producto' }
  const { id } = await params
  if (!isValidUUID(id)) return { title: 'Producto' }
  const product = await getProduct(id, ctx.organization.id, ctx.branchId)
  return {
    title: product ? `${product.name} | ${ctx.organization.name}` : `Producto | ${ctx.organization.name}`,
    description: textoPlanoONulo(product?.description) ?? undefined
  }
}

export default async function ProductoDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const ctx = await getOrgContext()
  if (!ctx) return <NotFoundPage />

  const { id } = await params
  // Lienzo del editor del ERP (`?preview=1`): la ficha se pinta con el puente en vivo
  // (FichaEnVivo). Fuera del lienzo, la ficha de servidor de siempre.
  const enLienzo = (await searchParams)?.preview === '1'
  if (!isValidUUID(id)) {
    // Id numérico: redirigir a la URL canónica por UUID. Lo demás, como antes.
    const uuid = await uuidDeIdNumerico(id, ctx.organization.id)
    if (uuid) permanentRedirect(conPrefijo(`/productos/${uuid}`, ctx.prefijoSede ?? ''))
    return <NotFoundPage />
  }
  const { organization, primaryColor, template, headerNav, footerNav, frozenReason, branchId } = ctx
  // Sede servida por prefijo de ruta: los enlaces de la ficha se quedan en la sede (otra carta,
  // otro precio y otro carrito en la principal). Sin sede, `''` y todo queda igual.
  const prefijo = ctx.prefijoSede ?? ''

  const product = await getProduct(id, organization.id, branchId)
  if (!product) {
    return (
      <OrganizationLayout organization={organization} template={template} primaryColor={primaryColor} headerNav={headerNav} footerNav={footerNav} frozenReason={frozenReason} branchId={branchId} menuCategories={ctx.menuCategories}>
        <div className="min-h-[60vh] flex items-center justify-center">
          <div className="text-center">
            <p className="text-4xl mb-3">📦</p>
            <h1 className="text-xl font-bold text-gray-800 dark:text-gray-200 mb-2">Producto no encontrado</h1>
            <Link href={conPrefijo('/productos', prefijo)} className="text-sm hover:underline" style={{ color: primaryColor }}>Ver todos los productos</Link>
          </div>
        </div>
      </OrganizationLayout>
    )
  }

  const price = product.product_prices?.[0]
  const comparePrice = price?.compare_price ? Number(price.compare_price) : null
  const isParent = product.is_parent === true

  // Obtener variantes si es producto padre. El orden del catálogo viaja en paralelo:
  // es una lectura cacheada y no depende de las variantes.
  let variants: any[] = []
  let ordenAtributos: Awaited<ReturnType<typeof getOrdenAtributos>> | null = null
  if (isParent) {
    const [variantes, orden] = await Promise.all([
      getProductVariants(product.id, organization.id, branchId),
      getOrdenAtributos(organization.id),
    ])
    variants = variantes
    ordenAtributos = orden
    // Grupos propios de cada variante (si tiene): el selector los usa en vez de los del padre,
    // como el cobro (`gruposDeProducto`). Hoy ninguna variante tiene grupos propios.
    if (variants.length > 0) {
      const propiosVariantes = await getProductModifierGroupsDe(variants.map((v) => Number(v.id)), organization.id)
      if (propiosVariantes.size > 0) {
        variants = variants.map((v) => (propiosVariantes.has(Number(v.id)) ? { ...v, modifier_groups: propiosVariantes.get(Number(v.id)) } : v))
      }
    }
  }

  // Obtener grupos de modificadores del producto (nuevo sistema ERP). Una variante sin grupos
  // propios usa los de su padre: es la regla del cobro (lib/products/modificadores.ts).
  const propios = await getProductModifierGroups(product.id, organization.id)
  const modifierGroups = propios.length === 0 && product.parent_product_id
    ? await getProductModifierGroups(Number(product.parent_product_id), organization.id)
    : propios

  // Modo restaurante (type_id = 1, el criterio de las plantillas): ficha de plato, no de
  // e-commerce. El pedido en línea apagado oculta la compra, como en la carta.
  const esRestaurante = organization.type_id === 1
  const puedePedir = !esRestaurante || organization.website_settings?.enable_online_ordering === true
  let restaurante: { textoAgotado: string | null } | null = null
  if (esRestaurante) {
    let textoAgotado: string | null = null
    if (product.carta_sede?.agotado) {
      const [sedeCarta, sedes] = await Promise.all([
        resolverSedeCarta(organization.id, branchId),
        getOrganizationBranches(organization.id),
      ])
      const sede = (sedes as { id: number; name: string | null }[]).find((b) => Number(b.id) === sedeCarta)
      const vuelve = soldOutReturnLabel(product.carta_sede.agotado_hasta, organization.timezone || 'America/Bogota')
      textoAgotado = [`Agotado hoy${sede?.name ? ` en ${sede.name}` : ''}`, vuelve ? vuelve.charAt(0).toLowerCase() + vuelve.slice(1) : null]
        .filter(Boolean)
        .join(' · ')
    }
    restaurante = { textoAgotado }
  }
  // La barra fija del celular agrega sin opciones: no se ofrece si hay un grupo obligatorio.
  const stickyPermitido = puedePedir && !exigeEleccion(modifierGroups)

  // F9.2 — Buscar plantilla de detalle de producto editable
  // Sitio V2: `plantillas/product-detail` de la revisión publicada; legacy: igual que antes.
  const productDetailTemplate = await getPlantillaPublica(organization.id, 'product_detail', branchId,
    () => getWebsitePageByType(organization.id, 'product_detail'))

  // Obtener productos relacionados por categoría, tag y aleatorio. Fuente «Misma etiqueta» de la
  // sección (Figma 2989:74523): la etiqueta primero. Sin sección o sin fuente, como siempre.
  const bloqueRelacionados = (productDetailTemplate?.website_page_sections ?? [])
    .find((s) => s.section_type === 'related_products' && s.is_visible !== false)
  const opcionesRelacionados = leerOpcionesRelacionados(bloqueRelacionados?.content as Record<string, unknown> | null)
  // «Cantidad máxima» 12 traía 8: se piden los que la sección muestra (8 como mínimo, lo de siempre).
  // En el lienzo, el máximo del panel (12), para que cambiar la cantidad se vea sin recargar.
  const cantidadRelacionados = enLienzo ? 12 : Math.max(8, opcionesRelacionados.cantidad)
  const relatedProducts = await getRelatedProducts(organization.id, product.category_id || null, product.tag_id || null, product.id, cantidadRelacionados, branchId,
    opcionesRelacionados.fuente === 'tag')

  // Construir URLs de imágenes
  const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://taqjemqjtumhwptchcxk.supabase.co'
  const sortedImages = (product.product_images || [])
    .sort((a: any, b: any) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || a.display_order - b.display_order)
  const allImageUrls: string[] = sortedImages
    .map((img: any) => {
      const path = img.storage_path || img.shared_images?.storage_path
      return path ? urlPublicaStorage(path, 'product-images', SUPABASE_URL) : null
    })
    .filter(Boolean) as string[]
  const imageUrl = allImageUrls[0] || null

  // --- JSON-LD: Product + Offer (+ AggregateRating solo si hay datos reales, F10.6) ---
  const reviewsConfig = configResenasSitio(organization.website_settings) ?? {}
  const reviewsSource = reviewsConfig.reviews_source || 'generated'
  const ratingSource = reviewsConfig.rating_source || 'same_as_reviews'
  const realCount = product.reviews_count || 0
  const realAvg = product.rating_avg ? Number(product.rating_avg) : 0
  const hasRealData = realCount > 0 && realAvg > 0
  // F10.6: AggregateRating solo cuando rating_source resuelve a datos reales
  const emitAggregateRating =
    (ratingSource === 'real_only' && hasRealData) ||
    (ratingSource === 'same_as_reviews' && reviewsSource !== 'generated' && hasRealData)

  const productJsonLd: Record<string, any> = {
    '@context': 'https://schema.org/',
    '@type': 'Product',
    name: product.name,
    description: textoPlanoONulo(product.description) ?? undefined,
    sku: product.sku || undefined,
    image: imageUrl || undefined,
  }
  if (price) {
    productJsonLd.offers = {
      '@type': 'Offer',
      price: Number(price.price),
      priceCurrency: (organization.website_settings as any)?.currency || 'COP',
      availability: product.track_stock ? 'https://schema.org/InStock' : 'https://schema.org/InStock',
    }
  }
  if (emitAggregateRating) {
    productJsonLd.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: realAvg.toFixed(1),
      reviewCount: realCount,
    }
  }

  // F9.5 — BreadcrumbList JSON-LD. Base del sitio que se sirve: la de la sede si la hay
  // (`ctx.urlBase`, lib/seo/sede.ts); sin sede, la del principal como siempre.
  const baseUrl = ctx.urlBase
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org/',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: baseUrl },
      esRestaurante
        ? { '@type': 'ListItem', position: 2, name: 'Carta', item: `${baseUrl}/menu` }
        : { '@type': 'ListItem', position: 2, name: 'Productos', item: `${baseUrl}/productos` },
      { '@type': 'ListItem', position: 3, name: product.name, item: `${baseUrl}/productos/${id}` },
    ],
  }

  const hasTemplateSections = productDetailTemplate && productDetailTemplate.website_page_sections.length > 0

  // Plantillas de tienda: datos de los bloques nuevos de la ficha. Cada consulta corre SOLO si la
  // plantilla trae su bloque visible, una vez por render y con la caché del catálogo por org.
  let extrasFicha: ExtrasFicha | null = null
  const seccionesFicha = hasTemplateSections ? productDetailTemplate.website_page_sections : []
  // En el lienzo del editor, el paginador y la fila «Categoría» de la ficha técnica se consultan
  // siempre: así, añadir o cambiar esos bloques se ve en vivo sin recargar. «Completa el look»
  // depende de su contenido (fuente, productos, límite): ese recarga el lienzo al guardarse (ERP).
  const conPaginador = enLienzo || tieneBloque(seccionesFicha, TIPO_PAGINADOR_FICHA)
  const bloqueLook = seccionesFicha.find((s) => s.section_type === TIPO_COMPLETA_EL_LOOK && s.is_visible !== false)
  // Pestañas de la ficha (Figma 3255-99475): la fila Marca · Referencia · Categoría de la pestaña
  // «Descripción» lleva la categoría (en memoria) y la línea corta de envío, las zonas de envío
  // (una lectura cacheada, solo si hay pestaña «Envío y devoluciones»).
  const conPestanasFicha = tieneBloque(seccionesFicha, TIPO_PESTANAS_ANCLA)
  const conEnvioEnPestana = conPestanasFicha
    && (planPestanasFicha(seccionesFicha.filter((s) => s.is_visible !== false))?.items.some((i) => i.target === 'product_shipping') ?? false)
  // «Envío y devoluciones» visible (bloque 2): sus líneas usan el tiempo de entrega real de las
  // zonas de envío (una lectura cacheada) cuando lo hay.
  const conBloqueEnvio = conEnvioEnPestana || tieneBloque(seccionesFicha, 'product_shipping')
  // Especificaciones en cualquier variante: «Por defecto» también lee la ficha técnica (bloque 5).
  const conFichaTecnica = enLienzo || conPestanasFicha || seccionesFicha.some((s) => (s.section_type === 'product_specs' && s.is_visible !== false)
    // Descripción con opciones (Figma 2990:74500): su ficha técnica también lleva «Categoría».
    || (s.section_type === 'product_description' && s.is_visible !== false && leerOpcionesDescripcion(s.content as Record<string, unknown> | null).conOpciones))
  // Relacionados elegidos a mano y comprados juntos (Figma 2988:73769): solo si la sección los
  // pide; en el lienzo, siempre (así cambiar la fuente o el estilo se ve en vivo).
  const pideRelacionados = bloqueRelacionados ? relacionadosPideDatos(bloqueRelacionados.content as Record<string, unknown> | null) : { manual: false, juntos: false }
  const conRelacionados = enLienzo || pideRelacionados.manual || pideRelacionados.juntos
  if (conPaginador || bloqueLook || conFichaTecnica || conRelacionados || opcionesRelacionados.verTodos || conBloqueEnvio) {
    const look = bloqueLook ? normalizarCompletaElLook(bloqueLook.content as Record<string, unknown> | null) : null
    const [paginador, productosLook, relacionados, zonasEnvio] = await Promise.all([
      conPaginador ? getPaginadorFicha(organization.id, product.category_id ?? null, Number(product.id), branchId) : Promise.resolve(null),
      look
        ? getCompletaElLook(organization.id, Number(product.id), product.tag_id ?? null, look.source, look.productIds, look.limit, branchId)
        : Promise.resolve(null),
      conRelacionados
        ? getRelacionadosFicha(organization.id, Number(product.id), enLienzo || pideRelacionados.juntos, branchId)
        : Promise.resolve(null),
      conBloqueEnvio || enLienzo ? getZonasEnvioFicha(organization.id) : Promise.resolve(null),
    ])
    // «Categoría» de la ficha técnica y «Ver todos» de los relacionados (en memoria, sin consulta).
    const categoria = (conFichaTecnica || conRelacionados || opcionesRelacionados.verTodos) && product.category_id
      ? (ctx.categoriasTienda ?? []).find((c) => Number(c.id) === Number(product.category_id)) ?? null
      : null
    extrasFicha = {
      paginador,
      look: productosLook,
      categoria: categoria ? { name: categoria.name, slug: categoria.slug } : null,
      relacionados,
      zonasEnvio,
    }
  } else {
    // Sin bloques nuevos: ninguna consulta extra, la ficha de siempre.
  }

  // Botones de compra (Figma 2779:65038). WhatsApp: el número del sitio (Configuración › Contacto),
  // de la misma lectura en caché que usa el botón flotante (sin consulta nueva). La barra fija del
  // celular respeta «Barra fija en el celular» (`sticky_mobile`) y «Precio dentro del botón».
  const whatsappFicha = (await getAjustesSitio(organization.id)).whatsapp?.numero ?? null
  // Barra fija al bajar (Figma 2836:69391, propuesta 9): opciones del celular y barra del
  // computador (`sticky`). Sin claves, la de hoy en el celular y ninguna en el computador.
  const { barraFija, barraEscritorio, precioEnBarra, opciones: opcionesBarra, selector: selectorFicha } = barraDeFicha(seccionesFicha)
  // Lo que la barra no toma de la plantilla (en el lienzo, FichaEnVivo le pone las opciones en
  // vivo). Un padre sin variantes no tiene nada que agregar: sin barra fija.
  const barraBase = price && stickyPermitido && !(isParent && variants.length === 0)
    ? {
        productId: product.id,
        productName: product.name,
        price: Number(price.price),
        comparePrice,
        imageUrl,
        primaryColor,
        isParent,
        variants,
        organizationSubdomain: organization.subdomain || '',
        trackStock: product.track_stock,
        stockLevels: product.stock_levels,
        branchId,
        ordenAtributos,
        conFavorito: !esRestaurante,
      }
    : null
  // «Volver» (Figma 2992:74856): padre = la categoría del producto (o la carta / Productos) y migas
  // del árbol de categorías que el contexto ya cargó: sin consultas nuevas.
  const navegacion = navegacionFicha({
    camino: esRestaurante ? [] : caminoCategoria(ctx.categoriasTienda, product.category_id ?? null),
    esRestaurante,
    producto: product.name,
  })
  const barraVolver = (
    <BarraVolverMovil
      soloRegistrar
      padre={navegacion.padre}
      etiquetaActual={product.name}
      primaryColor={primaryColor}
      colorCabecera={colorCabeceraDe(organization.website_settings)}
      acciones={{ buscar: true, carrito: { subdominio: organization.subdomain || '', branchId } }}
    />
  )
  // Etiquetas de la ficha › «Unidades vendidas»: las mismas ventas web que la tarjeta (las propias y
  // las de sus variantes), de la lectura por organización que ya cachea el catálogo. Solo con las
  // etiquetas encendidas o en el lienzo (allí se encienden en vivo). Antes la ficha no las tenía y
  // «776 vendidos» salía en la tarjeta pero nunca en la ficha.
  const conEtiquetasFicha = enLienzo || seccionesFicha.some((s) => s.section_type === 'product_info' && s.is_visible !== false
    && leerOpcionesEtiquetasFicha(s.content as Record<string, unknown> | null).mostrar)
  let productoFicha = product
  if (conEtiquetasFicha) {
    const ventas = await getWebSalesByProduct(organization.id)
    const vendidos = (ventas[Number(product.id)] || 0)
      + variants.reduce((suma: number, v: { id: number }) => suma + (ventas[Number(v.id)] || 0), 0)
    productoFicha = { ...product, sales_count: vendidos }
  }
  const propsFicha = {
    navegacion,
    organization,
    primaryColor,
    templatePage: productDetailTemplate,
    product: productoFicha,
    variants,
    modifierGroups,
    relatedProducts,
    imageUrls: allImageUrls,
    imageUrl,
    price,
    comparePrice,
    isParent,
    branchId,
    restaurante,
    puedePedir,
    prefijoSede: prefijo,
    ordenAtributos,
    extrasFicha,
    whatsapp: whatsappFicha,
  }

  if (enLienzo) {
    // El lienzo no es una visita real: sin JSON-LD ni evento del píxel, solo la ficha con el
    // puente en vivo.
    return (
      <OrganizationLayout organization={organization} template={template} primaryColor={primaryColor} headerNav={headerNav} footerNav={footerNav} frozenReason={frozenReason} branchId={branchId} menuCategories={ctx.menuCategories}>
        {barraVolver}
        <FichaEnVivo ficha={propsFicha} barra={barraBase} />
      </OrganizationLayout>
    )
  }

  // «Compra más, paga menos» (Figma «16 Sitio web» S1/S2): qué producto es, para que el precio, la
  // galería y la cantidad pinten su escalón. Las promociones ya vienen del layout: sin consultas.
  const productoVolumen = { id: Number(product.id), parent_product_id: product.parent_product_id ?? null, category_id: product.category_id ?? null, brand: product.brand ?? null }
  const variantesVolumen = variants.map((v: { id: number }) => Number(v.id))

  return (
    <OrganizationLayout organization={organization} template={template} primaryColor={primaryColor} headerNav={headerNav} footerNav={footerNav} frozenReason={frozenReason} branchId={branchId} menuCategories={ctx.menuCategories}>
      <ProveedorFichaVolumen producto={productoVolumen} variantes={variantesVolumen}>
      {/* JSON-LD Product */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }}
      />
      {/* F9.5 — JSON-LD BreadcrumbList */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      {/* Meta Pixel ViewContent */}
      <MetaPixelViewContent
        contentId={product.sku || String(product.id)}
        contentName={product.name}
        value={price?.price ? Number(price.price) : undefined}
      />
      {barraVolver}
      {hasTemplateSections ? (
        <ProductDetailRenderer {...propsFicha} />
      ) : (
      <div className="container mx-auto px-4 py-12">
        {/* Migas y ← (escritorio y celular: ruta completa en una línea, pegada a la foto). */}
        <EncabezadoPagina tipo="ficha" enCelular migas={navegacion.migas} padre={navegacion.padre} primaryColor={primaryColor} className="-mt-7 mb-5 md:-mt-6 md:mb-8" />
        
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
          {/* Galería de imágenes */}
          <ProductImageGallery
            images={allImageUrls}
            productName={product.name}
            primaryColor={primaryColor}
          />
          
          {/* Información del producto */}
          <div className="space-y-6 lg:sticky lg:top-4 lg:self-start">
            <div>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-2">SKU: {product.sku || 'N/A'}</p>
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">{product.name}</h1>
              <ReviewSummaryBadge
                primaryColor={primaryColor}
                productId={product.id}
                reviewsConfig={configResenasSitio(organization.website_settings)}
                productStats={{ rating_avg: product.rating_avg, reviews_count: product.reviews_count }}
              />
              
              {price && (
                <PrecioFicha price={Number(price.price)} comparePrice={comparePrice} variants={isParent ? variants : []} primaryColor={primaryColor} />
              )}
            </div>
            
            {/* Countdown */}
            {conversionManda(organization.website_settings as { conversion?: ConversionSitio }, 'producto') ? (
              <ContadoresDe settings={organization.website_settings as { conversion?: ConversionSitio }} ubicacion="producto" primaryColor={primaryColor} variante="inline" />
            ) : (
              <ContadorColumnas settings={soloContador(organization.website_settings)} columna="countdown_show_in_product" primaryColor={primaryColor} variant="inline" />
            )}

            {product.description && (
              <div>
                <h3 className="font-semibold text-gray-900 dark:text-white mb-2">Descripción</h3>
                <ExpandableDescription text={product.description} maxLength={180} />
              </div>
            )}
            
            {/* Acciones */}
            <div id="product-actions">
              <ProductDetailActions
                product={product}
                variants={variants}
                price={Number(price?.price || 0)}
                comparePrice={comparePrice}
                imageUrl={imageUrl}
                primaryColor={primaryColor}
                isParent={isParent}
                organizationSubdomain={organization.subdomain || ''}
                modifierGroups={modifierGroups}
                trackStock={product.track_stock}
                stockLevels={product.stock_levels}
                branchId={branchId}
                restaurante={restaurante}
                puedePedir={puedePedir}
                ordenAtributos={ordenAtributos}
                whatsapp={whatsappFicha}
              />
            </div>
            
            {/* Beneficios de e-commerce (envío, garantía, empaque): no aplican a un plato. */}
            {!esRestaurante && (
            <div className="grid grid-cols-2 gap-4 pt-6 border-t dark:border-gray-700">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                  <Truck className="h-5 w-5 text-green-600 dark:text-green-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">Envío rápido</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">24-48 horas</p>
                </div>
              </div>
              
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
                  <Shield className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">Garantía</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">30 días</p>
                </div>
              </div>
              
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-purple-100 dark:bg-purple-900/30 flex items-center justify-center">
                  <Package className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">Empaque seguro</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Protección total</p>
                </div>
              </div>
              
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-yellow-100 dark:bg-yellow-900/30 flex items-center justify-center">
                  <Star className="h-5 w-5 text-yellow-600 dark:text-yellow-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">Calidad</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">100% original</p>
                </div>
              </div>
            </div>
            )}
          </div>
        </div>

        {/* Productos relacionados */}
        <RelatedProducts
          products={relatedProducts}
          primaryColor={primaryColor}
          currentProductId={product.id}
          organizationSubdomain={organization.subdomain || ''}
          branchId={branchId}
        />

        {/* Reviews */}
        <div id="product-reviews">
          <ProductReviews
            productId={product.id}
            productName={product.name}
            primaryColor={primaryColor}
            reviewsConfig={configResenasSitio(organization.website_settings)}
            productStats={{ rating_avg: product.rating_avg, reviews_count: product.reviews_count }}
          />
        </div>
      </div>
      )}

      {/* Barra fija de compra: la del celular (hoy) y, si se encendió, la del computador. */}
      {barraBase && (barraFija || barraEscritorio) && (
        <StickyAddToCart
          {...barraBase}
          precioEnBoton={precioEnBarra}
          clienteElige={selectorFicha.inicial === 'customer'}
          textoElegir={selectorFicha.textoElegir}
          celular={opcionesBarra.celular}
          escritorio={opcionesBarra.escritorio}
          organization={barraEscritorio && opcionesBarra.escritorio.posicion === 'replace' ? organization : null}
        />
      )}
      </ProveedorFichaVolumen>
    </OrganizationLayout>
  )
}
