/**
 * Carrito guardado en el servidor (Figma 3336:98648, fase 3, y la futura página del ERP
 * «Ventas › Carritos»). Puro: lo usan el navegador (checkout y /carrito), la ruta que guarda y los
 * verify.
 *
 * - Cada visita con productos en el carrito o el checkout deja UNA fila en `carts` por clave de
 *   navegador (`cart_key`), ANÓNIMA: productos con cantidad y precio, total, último paso y el id de
 *   sesión de la analítica.
 * - Correo, celular y nombre SOLO si la persona marcó «Recuérdame mi carrito si no termino» (sin
 *   marcar por defecto, Ley 1581). Si la desmarca, se borran.
 * - Se escribe con debounce (4 s después del último cambio) y al cambiar de paso; nada de una
 *   escritura por clic. Nunca desde el navegador a la base: por `/api/carrito/guardar`.
 */

export const PASOS_CARRITO = ['carrito', 'datos', 'entrega', 'pago'] as const
export type PasoCarrito = (typeof PASOS_CARRITO)[number]

/** Texto de la casilla y versión: se guardan como evidencia del consentimiento. */
export const TEXTO_RECORDAR_CARRITO = 'Recuérdame mi carrito si no termino.'
export const DETALLE_RECORDAR_CARRITO = 'Te escribimos una sola vez; puedes darte de baja.'
export const VERSION_RECORDAR_CARRITO = '2026-11-30'

export const ESPERA_GUARDAR_CARRITO_MS = 4000
export const MAX_LINEAS_CARRITO = 60

/** Clave del carrito en sessionStorage (por tienda). */
export const claveStorageCarrito = (subdomain: string) => `carrito_guardado_${subdomain || 'tienda'}`

/** `<sesión de la analítica>.<aleatorio>`: solo letras, números, `_`, `.` y `-` (8 a 80). */
export function nuevaClaveCarrito(sessionId: string | null, aleatorio: string): string {
  const base = (sessionId || 's').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 's'
  const extra = aleatorio.replace(/[^A-Za-z0-9]/g, '').slice(0, 16).padEnd(8, '0')
  return `${base}.${extra}`
}

export function claveCarritoValida(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_.-]{8,80}$/.test(v)
}

export function pasoCarritoValido(v: unknown): v is PasoCarrito {
  return typeof v === 'string' && (PASOS_CARRITO as readonly string[]).includes(v)
}

export function correoCarritoValido(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const t = v.trim()
  return t.length >= 3 && t.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(t)
}

export function celularCarritoValido(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const d = v.replace(/\D/g, '')
  return d.length >= 7 && d.length <= 15
}

export interface LineaCarritoGuardada {
  id: string | number
  productId: number
  name: string
  price: number
  quantity: number
  modifiers?: unknown[]
  newModifiers?: unknown[]
  notes?: string
  variantAttributes?: Record<string, string>
  imageUrl?: string
}

const texto = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/**
 * Líneas del carrito del navegador → lo que se guarda (la misma forma que manda el checkout a
 * `/api/orders`, para rearmarlo con la misma resolución de precios). Descarta lo ilegible; tope de
 * líneas y de textos. Total = Σ precio × cantidad que mostró la tienda (informativo).
 */
export function lineasParaGuardar(items: unknown): { items: LineaCarritoGuardada[]; cantidad: number; total: number } {
  const salida: LineaCarritoGuardada[] = []
  for (const bruto of Array.isArray(items) ? items.slice(0, MAX_LINEAS_CARRITO) : []) {
    if (!bruto || typeof bruto !== 'object') continue
    const i = bruto as Record<string, unknown>
    const productId = Number(i.productId ?? i.id)
    const price = Number(i.price)
    const quantity = Number(i.quantity)
    if (!Number.isInteger(productId) || productId <= 0) continue
    if (!Number.isFinite(price) || price < 0 || price > 1e10) continue
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) continue
    const id = typeof i.id === 'string' || typeof i.id === 'number' ? String(i.id).slice(0, 80) : String(productId)
    const linea: LineaCarritoGuardada = { id, productId, name: texto(i.name, 200) ?? 'Producto', price, quantity }
    if (Array.isArray(i.modifiers) && i.modifiers.length) linea.modifiers = i.modifiers.slice(0, 30)
    if (Array.isArray(i.newModifiers) && i.newModifiers.length) linea.newModifiers = i.newModifiers.slice(0, 30)
    const notas = texto(i.notes, 300)
    if (notas) linea.notes = notas
    if (i.variantAttributes && typeof i.variantAttributes === 'object') {
      const attrs = Object.entries(i.variantAttributes as Record<string, unknown>)
        .filter(([k, v]) => typeof v === 'string' && k.length <= 40)
        .slice(0, 6)
        .map(([k, v]) => [k, String(v).slice(0, 60)])
      if (attrs.length) linea.variantAttributes = Object.fromEntries(attrs)
    }
    const foto = texto(i.imageUrl, 500)
    if (foto && /^https:\/\//.test(foto)) linea.imageUrl = foto
    salida.push(linea)
  }
  return {
    items: salida,
    cantidad: salida.reduce((n, l) => n + l.quantity, 0),
    total: Math.round(salida.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100,
  }
}

/** Huella del contenido para no reenviar lo mismo (el navegador solo escribe si cambió). */
export function huellaCarrito(entrada: { items: LineaCarritoGuardada[]; paso: string | null; recordar: { email: string; phone: string; nombre: string } | null; branchId: number | null }): string {
  return JSON.stringify([entrada.paso, entrada.branchId, entrada.recordar, entrada.items.map((l) => [l.id, l.quantity, l.price])])
}
