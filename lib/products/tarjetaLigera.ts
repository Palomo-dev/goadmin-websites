/**
 * Productos de los listados de la portada (tarjetas y carruseles) SIN las columnas que ningún
 * componente del navegador lee.
 *
 * Por qué: la portada pasa a sus secciones (componentes cliente) hasta ~1.000 filas completas de
 * `products` (500 del catálogo + 500 de ofertas). Todo eso viaja dos veces en el HTML (el marcado y
 * los datos de hidratación) y el navegador lo tiene que bajar y procesar antes de hidratar: en
 * tiendas grandes eran ~2,5 MB de datos de hidratación (incidente del encabezado lento, 28-nov-2026).
 *
 * Qué se quita (verificado con búsqueda en components/, app/ y lib/: solo lo usan el servidor, la
 * ficha con su propia consulta o nadie):
 *  - Columnas internas: barcode, tax_id, station, is_composite, production_type, product_type,
 *    track_serial, serial_pattern, auto_generate_serial, updated_at, unit_code, warranty_months,
 *    weight_kg, organization_id.
 *  - Imágenes: la tarjeta usa la principal y la primera otra (cambio al pasar el mouse); la vista
 *    rápida, la principal. Se dejan esas dos, en su orden, con `storage_path`, `is_primary`,
 *    `display_order` y `shared_images` cuando trae algo. Sin `id` ni `shared_image_id` (nadie los lee
 *    en un listado).
 *  - Descripción (opcional): en un listado solo se ve en la vista rápida (`line-clamp-5`, ~325
 *    caracteres en su columna más ancha), en tarjetas (`line-clamp-1/2`) y como subtítulo (primera
 *    línea). Se corta en `MAX_DESCRIPCION_TARJETA` caracteres de texto plano. Las páginas con la
 *    carta del restaurante (que abre la hoja del plato con la descripción entera) no se recortan.
 *
 * Todo lo demás (precios, ofertas, stock, variantes, etiquetas, marca, referencia, medidas, ventas,
 * calificación, uuid, sku, created_at…) queda igual: tarjetas, etiquetas, precios por volumen,
 * promociones, tallas y «X vendidos» se pintan con los mismos datos.
 *
 * La vista previa del editor (?preview=1 y el borrador firmado) NO pasa por aquí: sigue con las
 * filas completas para que cualquier ajuste vivo encuentre lo que necesite.
 */
import { textoPlano } from '../texto/textoPlano'

export const COLUMNAS_FUERA_DE_TARJETA = [
  'barcode',
  'tax_id',
  'station',
  'is_composite',
  'production_type',
  'product_type',
  'track_serial',
  'serial_pattern',
  'auto_generate_serial',
  'updated_at',
  'unit_code',
  'warranty_months',
  'weight_kg',
  'organization_id',
] as const

export const MAX_DESCRIPCION_TARJETA = 420

const FUERA = new Set<string>(COLUMNAS_FUERA_DE_TARJETA)

type Imagen = { storage_path?: unknown; is_primary?: unknown; display_order?: unknown; shared_images?: unknown }

function imagenesDeTarjeta(imgs: unknown): unknown {
  if (!Array.isArray(imgs) || imgs.length === 0) return imgs
  const lista = imgs as Imagen[]
  const principal = lista.find((i) => i && i.is_primary) || lista[0]
  const otra = lista.find((i) => i !== principal)
  return lista
    .filter((i) => i === principal || i === otra)
    .map((i) => {
      if (!i || typeof i !== 'object') return i
      const out: Imagen = { storage_path: i.storage_path ?? null, is_primary: i.is_primary ?? false }
      if (i.display_order !== undefined) out.display_order = i.display_order
      if (i.shared_images) out.shared_images = i.shared_images
      return out
    })
}

function descripcionDeTarjeta(d: unknown): unknown {
  if (typeof d !== 'string' || d.length <= MAX_DESCRIPCION_TARJETA) return d
  const plano = textoPlano(d)
  if (plano.length <= MAX_DESCRIPCION_TARJETA) return plano
  return `${plano.slice(0, MAX_DESCRIPCION_TARJETA).trimEnd()}…`
}

export function productoDeTarjeta<T>(p: T, opciones: { recortarDescripcion: boolean }): T {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return p
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
    if (FUERA.has(k)) continue
    if (k === 'product_images') out[k] = imagenesDeTarjeta(v)
    else if (k === 'description' && opciones.recortarDescripcion) out[k] = descripcionDeTarjeta(v)
    else out[k] = v
  }
  return out as T
}

export function productosDeTarjeta<T>(lista: T[] | null | undefined, opciones: { recortarDescripcion: boolean }): T[] | null | undefined {
  if (!Array.isArray(lista)) return lista
  return lista.map((p) => productoDeTarjeta(p, opciones))
}

/** Tipos de sección que abren la descripción completa desde los productos de la página. */
const SECCIONES_CON_DESCRIPCION_COMPLETA = new Set(['menu_preview', 'menu_full', 'specialties', 'signature_dishes'])

/**
 * Aplica `productosDeTarjeta` a las listas de productos de la portada que van a las secciones
 * cliente: `products`, `offerProducts`, `productosCategoria`, `bannerCategoryProducts` y
 * `listados[*].products`. El resto de `data` no se toca. Devuelve un objeto nuevo.
 */
/** Si la portada recorta la descripción de las tarjetas (no hay secciones de carta que la abran). */
export function recortaDescripcionPortada(tiposSeccion: readonly string[]): boolean {
  return !tiposSeccion.some((t) => SECCIONES_CON_DESCRIPCION_COMPLETA.has(t))
}

export function aligerarDatosPortada<D extends Record<string, unknown>>(data: D, tiposSeccion: readonly string[]): D {
  const recortarDescripcion = recortaDescripcionPortada(tiposSeccion)
  const op = { recortarDescripcion }
  const out: Record<string, unknown> = { ...data }
  for (const clave of ['products', 'offerProducts', 'productosCategoria', 'bannerCategoryProducts']) {
    if (Array.isArray(out[clave])) out[clave] = productosDeTarjeta(out[clave] as unknown[], op)
  }
  const listados = out.listados
  if (listados && typeof listados === 'object' && !Array.isArray(listados)) {
    const nuevos: Record<string, unknown> = {}
    for (const [id, l] of Object.entries(listados as Record<string, unknown>)) {
      const lista = l as { products?: unknown[] } | null
      nuevos[id] = lista && Array.isArray(lista.products) ? { ...lista, products: productosDeTarjeta(lista.products, op) } : l
    }
    out.listados = nuevos
  }
  return out as D
}
