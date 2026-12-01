/**
 * Arma lo que el enlace «Retomar mi compra» necesita para reabrir el checkout.
 *
 * La organización sale del host. El pedido se lee con service role y se filtra
 * por esa organización. Los precios son los de ahora (la misma resolución que
 * `/api/orders`): si un producto ya no está, se omite. Si el pedido ya se pagó,
 * no hay líneas: la página no arma otro carrito.
 */

import { createAdminClient } from '@/lib/supabase/server'
import { filterStockByBranches, getAvailableStock } from '@/lib/stock'
import { esSede, leerCartaSede, resolverSedeCarta, type CartaSede } from '@/lib/products/carta-sede'
import { leerDatosPrecio } from '@/lib/products/precio-servidor-lectura'
import { resolverLineasPedido, type LineaCliente } from '@/lib/products/precio-servidor'
import { rutaSeguimiento } from '@/lib/orders/tokenSeguimiento'
import { SLUGS_RESERVADOS } from '@/lib/outlet/rutaSitio'
import {
  datosClienteRetomar,
  decisionRetoma,
  destinoRetomar,
  lineaRetoma,
  type DatosClienteRetomar,
  type LineaRetoma,
} from '@/lib/orders/compraPendiente'
import {
  atributosVariante,
  imagenRetoma,
  uuidProducto,
  type FotoProducto,
} from '@/lib/orders/imagenProducto'

export interface ProductoOmitido {
  nombre: string
  detalle: string
}

export type ResultadoRetoma =
  | { tipo: 'no_encontrado' }
  | { tipo: 'error' }
  | { tipo: 'pagado'; numero: string; nombre: string; rutaSeguimiento: string }
  | { tipo: 'en_curso'; numero: string; rutaSeguimiento: string }
  | {
      tipo: 'retomar'
      /** «Volver a comprar» un pedido entregado (no es una compra que quedó pendiente). */
      recompra: boolean
      numero: string
      nombre: string
      lineas: LineaRetoma[]
      omitidos: ProductoOmitido[]
      rutaCheckout: string
      branchId: number | null
      cliente: DatosClienteRetomar
      /**
       * Existencias reales de la sede de la carta por producto de las líneas (2026-11-30,
       * Figma 3336:98648): `null` = no rastrea inventario. Lo agotado ya va en `omitidos`.
       */
      existencias: Record<number, number | null>
      /** Sede con la que se leyeron los precios. */
      sedeCarta: number | null
    }

interface FilaItem {
  product_id: number | null
  product_name: string | null
  product_sku: string | null
  quantity: number | string | null
  unit_price: number | string | null
  modifiers: unknown
  notes: string | null
}

/**
 * `recompra`: «Volver a comprar» desde la consulta de un pedido ENTREGADO (Figma «21 Logística» ›
 * 10). Arma el mismo carrito con los precios de hoy. Sin `recompra`, o si el pedido no está
 * entregado, se decide como siempre (`decisionRetoma`).
 */
export async function cargarRetoma(organizationId: number, orderId: string, opciones: { recompra?: boolean } = {}): Promise<ResultadoRetoma> {
  const supabase = createAdminClient()
  if (!supabase) {
    console.error('[retomar] Falta SUPABASE_SERVICE_ROLE_KEY')
    return { tipo: 'error' }
  }
  const sb = supabase as any
  const { data: pedido, error } = await sb
    .from('web_orders')
    .select('id, order_number, organization_id, branch_id, status, payment_status, customer_name, customer_email, customer_phone')
    .eq('id', orderId)
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (error) {
    console.error('[retomar] No se pudo leer el pedido', { organizationId, error: error.message })
    return { tipo: 'error' }
  }
  if (!pedido) return { tipo: 'no_encontrado' }
  let decision: ReturnType<typeof decisionRetoma>
  const recompra = opciones.recompra === true && pedido.status === 'delivered'
  if (recompra) {
    decision = 'retomar'
  } else {
    decision = decisionRetoma(pedido.status, pedido.payment_status)
  }
  if (decision === 'pagado') {
    return {
      tipo: 'pagado',
      numero: String(pedido.order_number || ''),
      nombre: String(pedido.customer_name || ''),
      rutaSeguimiento: rutaSeguimiento(organizationId, pedido),
    }
  }
  if (decision === 'en_curso') {
    return {
      tipo: 'en_curso',
      numero: String(pedido.order_number || ''),
      rutaSeguimiento: rutaSeguimiento(organizationId, pedido),
    }
  }

  const { data: sede } = await sb
    .from('branches')
    .select('id, slug, is_web_published')
    .eq('id', pedido.branch_id)
    .eq('organization_id', organizationId)
    .maybeSingle()
  const destino = destinoRetomar(
    sede
      ? { id: Number(sede.id), slug: sede.slug ?? null, publicada: sede.is_web_published === true }
      : null,
    SLUGS_RESERVADOS,
  )
  const cliente = datosClienteRetomar(pedido.customer_name, pedido.customer_email, pedido.customer_phone)
  const base = {
    numero: String(pedido.order_number || ''),
    nombre: String(pedido.customer_name || ''),
    rutaCheckout: destino.ruta,
    branchId: destino.branchId,
    cliente,
  }

  const { data: items, error: errorItems } = await sb
    .from('web_order_items')
    .select('product_id, product_name, product_sku, quantity, unit_price, modifiers, notes')
    .eq('web_order_id', pedido.id)
  if (errorItems) {
    console.error('[retomar] No se pudieron leer las líneas', { organizationId, error: errorItems.message })
    return { tipo: 'error' }
  }

  const omitidos: ProductoOmitido[] = []
  const lineasCliente: {
    productId: number
    name: unknown
    quantity: unknown
    price: unknown
    sku: unknown
    modifiers: unknown
    notes: unknown
  }[] = []
  for (const item of (items || []) as FilaItem[]) {
    const productId = Number(item.product_id)
    if (!Number.isInteger(productId) || productId <= 0) {
      omitidos.push({ nombre: String(item.product_name || 'Producto'), detalle: 'ya no está disponible' })
      continue
    }
    lineasCliente.push({
      productId,
      name: item.product_name,
      quantity: item.quantity,
      price: item.unit_price,
      sku: item.product_sku,
      modifiers: item.modifiers,
      notes: item.notes,
    })
  }
  if (lineasCliente.length === 0) {
    return { tipo: 'retomar', recompra, ...base, lineas: [], omitidos, existencias: {}, sedeCarta: null }
  }

  const hoy = await lineasDeHoy(sb, organizationId, destino.branchId, lineasCliente)
  if (!hoy) return { tipo: 'error' }
  return { tipo: 'retomar', recompra, ...base, lineas: hoy.lineas, omitidos: [...omitidos, ...hoy.omitidos], existencias: hoy.existencias, sedeCarta: hoy.sedeCarta }
}

export interface LineasDeHoy {
  lineas: LineaRetoma[]
  omitidos: ProductoOmitido[]
  existencias: Record<number, number | null>
  sedeCarta: number | null
}

/**
 * Las líneas con los precios de HOY (la misma resolución que `/api/orders`), la foto, la variante
 * y sin lo agotado. La usan «Retomar mi pedido» (pedido vencido) y «Terminar mi compra» (carrito
 * guardado). `null` si no se pudieron leer los precios.
 */
export async function lineasDeHoy(
  sb: any,
  organizationId: number,
  branchIdDestino: number | null,
  lineasCliente: (LineaCliente & { productId: number })[],
): Promise<LineasDeHoy | null> {
  const omitidos: ProductoOmitido[] = []
  if (lineasCliente.length === 0) return { lineas: [], omitidos, existencias: {}, sedeCarta: null }
  const productIds = lineasCliente.map((l) => l.productId)
  const sedeCarta = branchIdDestino ?? await resolverSedeCarta(organizationId, null)
  const lectura = await leerDatosPrecio(sb, organizationId, productIds, sedeCarta)
  if (!lectura.ok) {
    console.error('[retomar] No se pudieron leer los precios', { organizationId, error: lectura.error })
    return null
  }
  let carta: CartaSede | null = null
  if (esSede(sedeCarta)) {
    const lecturaCarta = await leerCartaSede(sb, organizationId, sedeCarta, productIds)
    if (lecturaCarta.ok) carta = lecturaCarta.carta
    else console.error('[retomar] Carta de sede ilegible; se usan los precios vigentes', { organizationId, error: lecturaCarta.error })
  }
  const resuelto = resolverLineasPedido(lineasCliente, lectura.datos, { organizationId, carta })
  const ficha = await fichaDeProductos(sb, organizationId, resuelto.lineas.map((l) => l.productId))
  // Mismas sedes que el catálogo muestra: la sede publicada del enlace o las que surten la web.
  const sedesStock = branchIdDestino ? [branchIdDestino] : await (await import('@/lib/supabase/queries')).getWebStockBranchIds(organizationId)
  const existencias = await existenciasDeProductos(sb, organizationId, resuelto.lineas.map((l) => l.productId), sedesStock)
  const lineas: LineaRetoma[] = []
  for (const l of resuelto.lineas) {
    // Lo agotado no entra al carrito: se avisa (Figma 3336:98648, «omite lo agotado»).
    const stock = existencias[l.productId]
    if (stock !== undefined && stock !== null && stock <= 0) {
      omitidos.push({ nombre: l.nombre, detalle: 'se agotó' })
      continue
    }
    const producto = ficha.get(l.productId)
    const linea = lineaRetoma({
      productId: l.productId,
      nombre: l.nombre,
      precioUnitario: l.precioUnitario,
      cantidad: l.cantidad,
      sku: l.sku,
      modificadores: l.modificadores,
      sinPrecio: l.modificadoresSinPrecio,
      notas: l.notas,
      imageUrl: producto
        ? imagenRetoma(producto.fotos, l.productId, producto.parentId, baseImagen())
        : null,
      uuid: producto?.uuid ?? null,
      variantAttributes: producto?.atributos ?? null,
    })
    if (linea) lineas.push(linea)
    else omitidos.push({ nombre: l.nombre, detalle: 'ya no está disponible' })
  }
  for (const p of resuelto.problemas) {
    omitidos.push({ nombre: p.nombre, detalle: p.detalle })
  }
  return { lineas, omitidos, existencias, sedeCarta: esSede(sedeCarta) ? sedeCarta : null }
}

/**
 * Existencias disponibles (`qty_on_hand − qty_reserved`) por producto: `null` si no rastrea
 * inventario (`track_stock` distinto de true), como `getAvailableStock`, con las sedes que el
 * catálogo muestra (`filterStockByBranches`; `null` = todas). Si la lectura falla, `{}`: nada se da
 * por agotado.
 */
async function existenciasDeProductos(
  sb: any,
  organizationId: number,
  productIds: number[],
  sedes: number[] | null,
): Promise<Record<number, number | null>> {
  const salida: Record<number, number | null> = {}
  const ids = Array.from(new Set(productIds.filter((id) => Number.isInteger(id) && id > 0)))
  if (ids.length === 0) return salida
  const { data, error } = await sb
    .from('products')
    .select('id, track_stock, stock_levels ( branch_id, qty_on_hand, qty_reserved )')
    .eq('organization_id', organizationId)
    .in('id', ids)
  if (error) {
    console.error('[retomar] No se pudieron leer las existencias', { organizationId, error: error.message })
    return salida
  }
  const filas = filterStockByBranches(
    ((data || []) as any[]).map((f) => ({ id: Number(f.id), track_stock: f.track_stock === true, stock_levels: Array.isArray(f.stock_levels) ? f.stock_levels : [] })),
    sedes,
  )
  for (const fila of filas) {
    if (!Number.isInteger(fila.id)) continue
    salida[fila.id] = getAvailableStock(fila)
  }
  return salida
}

function baseImagen(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://taqjemqjtumhwptchcxk.supabase.co'
}

interface FichaProducto {
  uuid: string | null
  parentId: number | null
  atributos: Record<string, string> | null
  fotos: FotoProducto[]
}

/** Imagen, uuid y variante. Si la variante no tiene foto, se usa la del padre. */
async function fichaDeProductos(
  sb: any,
  organizationId: number,
  productIds: number[],
): Promise<Map<number, FichaProducto>> {
  const mapa = new Map<number, FichaProducto>()
  if (productIds.length === 0) return mapa
  const { data: productos, error } = await sb
    .from('products')
    .select('id, uuid, parent_product_id, variant_data')
    .eq('organization_id', organizationId)
    .in('id', productIds)
  if (error) {
    console.error('[retomar] No se pudieron leer las fichas', { organizationId, error: error.message })
    return mapa
  }
  const padres: number[] = []
  for (const fila of (productos || []) as any[]) {
    const id = Number(fila.id)
    if (!Number.isInteger(id)) continue
    const parentId = Number(fila.parent_product_id)
    const padre = Number.isInteger(parentId) && parentId > 0 ? parentId : null
    if (padre) padres.push(padre)
    mapa.set(id, {
      uuid: uuidProducto(fila.uuid),
      parentId: padre,
      atributos: atributosVariante(fila.variant_data),
      fotos: [],
    })
  }
  const idsFoto = Array.from(new Set([...mapa.keys(), ...padres]))
  if (idsFoto.length === 0) return mapa
  const { data: imagenes, error: errorImagenes } = await sb
    .from('product_images')
    .select('product_id, storage_path, is_primary, display_order, shared_images(storage_path)')
    .in('product_id', idsFoto)
    .eq('archivo_disponible', true)
    .order('display_order', { ascending: true })
  if (errorImagenes) {
    console.error('[retomar] No se pudieron leer las fotos', { organizationId, error: errorImagenes.message })
    return mapa
  }
  const fotos: FotoProducto[] = ((imagenes || []) as any[]).map((img) => {
    const compartida = img.shared_images
    const sharedPath = Array.isArray(compartida) ? compartida[0]?.storage_path : compartida?.storage_path
    return {
      productId: Number(img.product_id),
      storagePath: typeof img.storage_path === 'string' ? img.storage_path : null,
      sharedPath: typeof sharedPath === 'string' ? sharedPath : null,
      isPrimary: img.is_primary === true,
      displayOrder: Number.isFinite(Number(img.display_order)) ? Number(img.display_order) : 0,
    }
  })
  // imagenRetoma elige la del producto y, si no hay, la del padre.
  for (const ficha of mapa.values()) ficha.fotos = fotos
  return mapa
}

// ─── Carrito guardado («Terminar mi compra», Figma 3336:98648 fase 3) ────────────────────────

export type ResultadoCarritoGuardado =
  | { tipo: 'no_encontrado' }
  | { tipo: 'error' }
  /** El enlace pasó sus 7 días. */
  | { tipo: 'vencido' }
  /** Ya terminó la compra con este carrito. */
  | { tipo: 'recuperado' }
  | {
      tipo: 'retomar'
      lineas: LineaRetoma[]
      omitidos: ProductoOmitido[]
      rutaCheckout: string
      branchId: number | null
      cliente: DatosClienteRetomar
      existencias: Record<number, number | null>
      contacto: { email: string | null; nombre: string | null }
      recordatorioEnviado: string | null
      clicPrevio: string | null
      claveCarrito: string | null
    }

/**
 * Lo que «Terminar mi compra» rearma desde un carrito guardado: las mismas líneas que el checkout
 * mandaría (`lineasDeHoy`, precios de hoy y sin lo agotado) y el contacto SOLO si la persona marcó
 * «Recuérdame mi carrito». Organización del host; service role filtrado por ella.
 */
export async function cargarCarritoGuardado(organizationId: number, cartId: string, ahora: Date = new Date()): Promise<ResultadoCarritoGuardado> {
  const supabase = createAdminClient()
  if (!supabase) return { tipo: 'error' }
  const sb = supabase as any
  const { data: carrito, error } = await sb
    .from('carts')
    .select('id, cart_key, branch_id, cart_data, contact_email, contact_phone, contact_name, reminder_consent_at, reminder_sent_at, reminder_clicked_at, recovered_order_id, expires_at')
    .eq('id', cartId)
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (error) {
    console.error('[carrito-guardado] No se pudo leer el carrito', { organizationId, error: error.message })
    return { tipo: 'error' }
  }
  if (!carrito) return { tipo: 'no_encontrado' }
  if (carrito.recovered_order_id) return { tipo: 'recuperado' }
  if (carrito.expires_at && Date.parse(carrito.expires_at) < ahora.getTime()) return { tipo: 'vencido' }

  const { data: sede } = await sb
    .from('branches')
    .select('id, slug, is_web_published')
    .eq('id', carrito.branch_id)
    .eq('organization_id', organizationId)
    .maybeSingle()
  const destino = destinoRetomar(
    sede ? { id: Number(sede.id), slug: sede.slug ?? null, publicada: sede.is_web_published === true } : null,
    SLUGS_RESERVADOS,
  )
  const items = Array.isArray(carrito.cart_data?.items) ? (carrito.cart_data.items as any[]) : []
  const lineasCliente = items
    .map((i) => ({ ...i, productId: Number(i?.productId ?? i?.id) }))
    .filter((i) => Number.isInteger(i.productId) && i.productId > 0) as (LineaCliente & { productId: number })[]
  const hoy = await lineasDeHoy(sb, organizationId, destino.branchId, lineasCliente)
  if (!hoy) return { tipo: 'error' }
  const conContacto = !!carrito.reminder_consent_at
  return {
    tipo: 'retomar',
    lineas: hoy.lineas,
    omitidos: hoy.omitidos,
    rutaCheckout: destino.ruta,
    branchId: destino.branchId,
    cliente: datosClienteRetomar(
      conContacto ? carrito.contact_name ?? null : null,
      conContacto ? carrito.contact_email ?? null : null,
      conContacto ? carrito.contact_phone ?? null : null,
    ),
    existencias: hoy.existencias,
    contacto: { email: conContacto ? carrito.contact_email ?? null : null, nombre: conContacto ? carrito.contact_name ?? null : null },
    recordatorioEnviado: carrito.reminder_sent_at ?? null,
    clicPrevio: carrito.reminder_clicked_at ?? null,
    claveCarrito: typeof carrito.cart_key === 'string' ? carrito.cart_key : null,
  }
}
