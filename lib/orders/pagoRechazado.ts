/**
 * Reglas del correo «Tu pago no se aprobó — puedes intentarlo de nuevo» (aprobado por el dueño,
 * 2026-11-30). Puro: sin red ni base. Lo prueba scripts/verify-pago-rechazado.mjs.
 *
 * Cuándo sale (para UN pedido del sitio):
 * - La pasarela (Bold, Wompi, Mercado Pago) rechazó el pago o el anticipo de la contraentrega
 *   (`web_order_payment_attempts.event = 'declined'`) hace al menos 10 minutos y como mucho 6 horas.
 * - El pedido sigue sin pagar: pendiente, sin stock liberado y con el pago (o el anticipo) pendiente.
 *   Si ya pagó o se canceló, no sale nada.
 * - Después de ese rechazo no hubo otro intento aprobado ni pendiente.
 * - Tope para no hacer spam: uno cada 6 horas y dos por pedido; nunca dos veces por el mismo rechazo.
 * Después siguen los de siempre: «Termina tu pago» antes de vencer y «Tu compra quedó pendiente».
 */

export const TIPO_PAGO_RECHAZADO = 'pago_rechazado'
export const ESPERA_RECHAZO_MS = 10 * 60 * 1000
export const VENTANA_RECHAZO_MS = 6 * 60 * 60 * 1000
export const ENTRE_CORREOS_RECHAZO_MS = 6 * 60 * 60 * 1000
export const MAX_CORREOS_RECHAZO = 2
/** Pedidos por corrida (el proveedor limita por segundo). */
export const MAX_RECHAZOS_CORRIDA = 20

export interface IntentoPago {
  evento: string
  concepto: 'order' | 'advance' | string
  pasarela: string | null
  motivo: string | null
  creadoEn: string
}

export interface CorreoRechazoPrevio {
  createdAt: string
  /** `enviado`, `omitido` (con «en curso» mientras se manda) o `error`. */
  estado: string
  error?: string | null
}

export interface PedidoRechazo {
  status: string | null
  paymentStatus: string | null
  stockReleasedAt: string | null
  anticipoEstado: string | null
  email: string | null
}

export type DecisionRechazo =
  | { enviar: true; rechazo: IntentoPago }
  | { enviar: false; motivo: 'sin_rechazo' | 'espera' | 'viejo' | 'pagado_o_cerrado' | 'reintento' | 'tope' | 'reciente' | 'ya_avisado' | 'sin_correo' }

const t = (v: string | null | undefined): number => {
  const n = v ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : NaN
}

/** ¿El correo previo cuenta para el tope? Enviado o en curso; un error no. */
function cuenta(c: CorreoRechazoPrevio): boolean {
  return c.estado === 'enviado' || (c.estado === 'omitido' && c.error === 'en curso')
}

/** ¿El pedido (o su anticipo) sigue esperando el pago? */
export function sigueSinPagar(p: PedidoRechazo, concepto: string): boolean {
  if (p.status !== 'pending' || p.stockReleasedAt) return false
  if (concepto === 'advance') return p.anticipoEstado === 'pending' && p.paymentStatus === 'pending'
  return p.paymentStatus === 'pending' || p.paymentStatus === 'failed'
}

export function decidirCorreoRechazo(
  pedido: PedidoRechazo,
  intentos: readonly IntentoPago[],
  previos: readonly CorreoRechazoPrevio[],
  ahora: Date,
): DecisionRechazo {
  if (!pedido.email) return { enviar: false, motivo: 'sin_correo' }
  const rechazos = intentos.filter((i) => i.evento === 'declined' && Number.isFinite(t(i.creadoEn)))
  if (rechazos.length === 0) return { enviar: false, motivo: 'sin_rechazo' }
  const ultimo = rechazos.reduce((a, b) => (t(b.creadoEn) > t(a.creadoEn) ? b : a))
  const desde = ahora.getTime() - t(ultimo.creadoEn)
  if (desde < ESPERA_RECHAZO_MS) return { enviar: false, motivo: 'espera' }
  if (desde > VENTANA_RECHAZO_MS) return { enviar: false, motivo: 'viejo' }
  if (!sigueSinPagar(pedido, ultimo.concepto)) return { enviar: false, motivo: 'pagado_o_cerrado' }
  const despues = intentos.some((i) => (i.evento === 'approved' || i.evento === 'pending') && t(i.creadoEn) > t(ultimo.creadoEn))
  if (despues) return { enviar: false, motivo: 'reintento' }
  const contados = previos.filter(cuenta)
  if (contados.length >= MAX_CORREOS_RECHAZO) return { enviar: false, motivo: 'tope' }
  const masReciente = contados.reduce((m, c) => Math.max(m, t(c.createdAt) || 0), 0)
  if (masReciente >= t(ultimo.creadoEn)) return { enviar: false, motivo: 'ya_avisado' }
  if (masReciente && ahora.getTime() - masReciente < ENTRE_CORREOS_RECHAZO_MS) return { enviar: false, motivo: 'reciente' }
  return { enviar: true, rechazo: ultimo }
}

/** Nombre de la pasarela para el comprador. Desconocida: null (el correo dice «La pasarela de pago»). */
export function nombrePasarela(codigo: string | null | undefined): string | null {
  switch ((codigo || '').trim().toLowerCase()) {
    case 'bold':
    case 'bold_link':
      return 'Bold'
    case 'wompi':
    case 'wompi_co':
      return 'Wompi'
    case 'mercadopago':
    case 'mp':
      return 'Mercado Pago'
    default:
      return null
  }
}

/** El motivo, solo si la pasarela lo envió (nunca uno inventado), en una línea y corto. */
export function motivoDelRechazo(motivo: string | null | undefined): string | null {
  const limpio = String(motivo ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  return limpio ? limpio.slice(0, 140) : null
}
