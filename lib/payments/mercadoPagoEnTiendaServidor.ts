/**
 * Servidor: Mercado Pago dentro de la página (mercadoPagoEnTienda.ts). El interruptor del ERP y las
 * llamadas a la API de pagos de Mercado Pago (crear, buscar por referencia y cancelar un Efecty sin
 * pagar). Sin alias `@/`: lo importa scripts/verify-mercadopago-en-tienda.mjs con una base y un
 * `fetch` simulados. Nunca lanza y ninguna credencial sale en los registros.
 */
import { CODIGOS_METODO_MERCADOPAGO, mercadoPagoEnTiendaPrendido, type PagoCreado } from './mercadoPagoEnTienda'

const API = 'https://api.mercadopago.com/v1/payments'
const TIEMPO_LIMITE_MS = 15000

interface ClienteLectura {
  from: (tabla: string) => any
}

type Pedir = (url: string, init?: RequestInit) => Promise<Response>

/** «Cobrar dentro de la tienda» de Mercado Pago para la organización. APAGADO ante cualquier duda. */
export async function interruptorMercadoPagoEnTienda(supabase: ClienteLectura, organizationId: number): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('organization_payment_methods')
      .select('settings')
      .eq('organization_id', organizationId)
      .in('payment_method_code', [...CODIGOS_METODO_MERCADOPAGO])
    if (error || !Array.isArray(data)) return false
    return mercadoPagoEnTiendaPrendido(data)
  } catch {
    return false
  }
}

async function conLimite(pedir: Pedir, url: string, init: RequestInit): Promise<Response | null> {
  const controlador = new AbortController()
  const limite = setTimeout(() => controlador.abort(), TIEMPO_LIMITE_MS)
  try {
    return await pedir(url, { ...init, signal: controlador.signal, cache: 'no-store' })
  } catch {
    console.warn(`[MP en tienda] ${controlador.signal.aborted ? 'sin respuesta a tiempo' : 'error de red'}`)
    return null
  } finally {
    clearTimeout(limite)
  }
}

/** Pagos de esa referencia (los más recientes primero). null si no se pudo consultar. */
export async function buscarPagosMercadoPago(accessToken: string, referencia: string, pedir: Pedir = fetch): Promise<PagoCreado[] | null> {
  const url = `${API}/search?external_reference=${encodeURIComponent(referencia)}&sort=date_created&criteria=desc&limit=20`
  const res = await conLimite(pedir, url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!res || !res.ok) return null
  const json = await res.json().catch(() => null)
  return Array.isArray(json?.results) ? (json.results as PagoCreado[]) : null
}

export type PagoResultado =
  | { ok: true; pago: PagoCreado }
  /** Mercado Pago no lo aceptó (datos, credenciales, medio no disponible): `estado` HTTP. */
  | { ok: false; estado: number | null; mensaje: string | null }

/** `POST /v1/payments` con la llave de idempotencia (un reintento de red no crea un segundo pago). */
export async function crearPagoMercadoPago(accessToken: string, cuerpo: Record<string, unknown>, llave: string, pedir: Pedir = fetch): Promise<PagoResultado> {
  const res = await conLimite(pedir, API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'X-Idempotency-Key': llave,
    },
    body: JSON.stringify(cuerpo),
  })
  if (!res) return { ok: false, estado: null, mensaje: null }
  const json = await res.json().catch(() => null)
  if (!res.ok || !json || json.id == null) {
    const mensaje = typeof json?.message === 'string' ? json.message.slice(0, 200) : null
    console.error('[MP en tienda] Mercado Pago no creó el pago:', res.status, mensaje ?? '')
    return { ok: false, estado: res.status, mensaje }
  }
  return { ok: true, pago: json as PagoCreado }
}

/** Cancela un pago pendiente (Efecty sin pagar) para que no queden dos cobros vivos. */
export async function cancelarPagoMercadoPago(accessToken: string, id: string | number, pedir: Pedir = fetch): Promise<boolean> {
  const res = await conLimite(pedir, `${API}/${encodeURIComponent(String(id))}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ status: 'cancelled' }),
  })
  if (!res || !res.ok) return false
  const json = await res.json().catch(() => null)
  return json?.status === 'cancelled'
}
