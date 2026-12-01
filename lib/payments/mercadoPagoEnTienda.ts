/**
 * Mercado Pago DENTRO de la página del checkout (Figma «16 Sitio web» › «Pagar sin salir de la
 * tienda», pantalla 10 = 3345:100820 y ERP 12b = 3349:100363; aprobado por el dueño el 2026-11-30).
 *
 * El comprador paga en el Payment Brick de Checkout Bricks (tarjeta con cuotas, PSE y Efecty:
 * mercadopago.com.co/developers/es/docs/checkout-bricks/payment-brick/introduction) y con el Botón
 * Bancolombia de Checkout API (payment_method_id `boton_bancolombia`, vence a los 12 min:
 * …/checkout-api-payments/integration-configuration/bancolombia-button). El pago lo crea el SERVIDOR
 * de la tienda (`POST /v1/payments`) con el access token de la organización; el monto sale SIEMPRE
 * del pedido, nunca del navegador.
 *
 * Interruptor del ERP: Finanzas › Métodos de pago › Mercado Pago › «Tienda web» › «Cobrar dentro de
 * la tienda» = `organization_payment_methods.settings.cobrar_en_tienda`. AL REVÉS que Bold y Wompi:
 * APAGADO por defecto (decisión del dueño). Solo `true` lo prende; sin fila, sin la clave, con
 * `false` o si alguna fila de Mercado Pago lo tiene en `false`, se redirige a Mercado Pago como hoy.
 *
 * PURO (sin imports): lo usan el servidor, el navegador y scripts/verify-mercadopago-en-tienda.mjs.
 */

/** Códigos de Mercado Pago en `organization_payment_methods` y en el checkout (los del ERP). */
export const CODIGOS_METODO_MERCADOPAGO = ['mp', 'mercadopago', 'mp_checkout'] as const

/** Clave del interruptor en `settings` (la misma de Bold y Wompi). */
export const CLAVE_COBRAR_EN_TIENDA = 'cobrar_en_tienda'

export function esMetodoMercadoPago(codigo: unknown): boolean {
  return typeof codigo === 'string' && (CODIGOS_METODO_MERCADOPAGO as readonly string[]).includes(codigo)
}

/**
 * «Cobrar dentro de la tienda» de Mercado Pago con las filas de la organización: prendido SOLO si
 * alguna fila dice `true` y ninguna dice `false`. Sin filas o sin la clave: apagado (como hoy).
 */
export function mercadoPagoEnTiendaPrendido(filas: readonly { settings?: unknown }[] | null | undefined): boolean {
  if (!Array.isArray(filas) || filas.length === 0) return false
  const valores = filas.map((f) => {
    const s = f?.settings
    return s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, unknown>)[CLAVE_COBRAR_EN_TIENDA] : undefined
  })
  if (valores.some((v) => v === false)) return false
  return valores.some((v) => v === true)
}

// ─── Lo que manda el navegador ────────────────────────────────────────────────

/** Medio que eligió el comprador: los tres del Brick y el Botón Bancolombia. */
export type MedioMercadoPago = 'tarjeta' | 'pse' | 'efecty' | 'bancolombia'

export const MEDIOS_MERCADOPAGO: readonly MedioMercadoPago[] = ['tarjeta', 'pse', 'efecty', 'bancolombia']

/** `selectedPaymentMethod` del Brick → medio. Desconocido (p. ej. la cuenta de Mercado Pago): null. */
export function medioDelBrick(seleccionado: unknown, paymentMethodId: unknown): MedioMercadoPago | null {
  const s = String(seleccionado ?? '')
  const m = String(paymentMethodId ?? '')
  if (s === 'credit_card' || s === 'debit_card' || s === 'prepaid_card') return 'tarjeta'
  if (s === 'bank_transfer' && m === 'pse') return 'pse'
  if (s === 'ticket' && m === 'efecty') return 'efecty'
  return null
}

/** Llave de idempotencia (`X-Idempotency-Key`): la referencia del pedido más el intento del navegador. */
export function llaveIdempotencia(orderNumber: unknown, intento: unknown): string | null {
  const pedido = typeof orderNumber === 'string' ? orderNumber.trim() : ''
  const id = typeof intento === 'string' ? intento.trim() : ''
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(pedido) || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return null
  return `${pedido}-${id}`.slice(0, 100)
}

/** Id de un intento (cada «Pagar» del Brick): uuid del navegador o, sin él, uno con la hora y azar. */
export function nuevoIntentoPago(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/** Tolerancia entre el total que vio el comprador y el del pedido (redondeo). */
export const TOLERANCIA_MONTO_VISTO = 1

/** ¿El comprador vio el mismo total que tiene el pedido? Si no, no se cobra (se le muestra el real). */
export function montoVistoCoincide(montoVisto: unknown, totalPedido: unknown): boolean {
  const v = Number(montoVisto)
  const t = Number(totalPedido)
  if (!Number.isFinite(v) || !Number.isFinite(t) || t <= 0) return false
  return Math.abs(v - t) <= TOLERANCIA_MONTO_VISTO
}

/** Límites del Botón Bancolombia (documentación: entre 1.000 y 30.000.000 COP). */
export const MONTO_MIN_BANCOLOMBIA = 1000
export const MONTO_MAX_BANCOLOMBIA = 30_000_000

// ─── El cuerpo de POST /v1/payments ───────────────────────────────────────────

export interface PedidoParaPago {
  order_number: string
  total: number | string
  customer_email?: string | null
  customer_name?: string | null
  /** Celular ya separado (separarTelefonoWompi): «+57» y «3001234567». */
  telefono?: { prefijo: string; numero: string } | null
  /** `web_orders.delivery_address` (domicilio): dirección, ciudad, barrio, departamento. */
  direccion?: { address?: unknown; city?: unknown; neighborhood?: unknown; state?: unknown; department?: unknown } | null
}

export interface EntradaPago {
  medio: MedioMercadoPago
  /** `formData` del Brick (vacío para Bancolombia). Solo se leen los campos documentados. */
  formData: unknown
  pedido: PedidoParaPago
  /** Documento del comprador de la factura o de su cuenta (documentoParaPasarela('mp_checkout')). */
  documento?: { tipo: string; numero: string } | null
  /** `https://<host>/api/webhooks/mercadopago?org=<id>` (urlNotificacionMercadoPago). */
  notificationUrl: string | null
  /** `https://<host>/checkout/resultado?ref=<pedido>`: a donde vuelve el banco (PSE, Bancolombia). */
  callbackUrl: string | null
  ip?: string | null
}

export type CuerpoPago = { ok: true; cuerpo: Record<string, unknown> } | { ok: false; codigo: 'DATOS_INCOMPLETOS' | 'MONTO_FUERA_DE_RANGO' }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const txt = (v: unknown, max = 120): string => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')

/** «Cra 7 #45-12, apto 301» → calle «Cra 7» y número «45-12». Sin «#»: toda la dirección como calle. */
export function partirDireccion(direccion: unknown): { calle: string; numero: string } {
  const d = txt(direccion, 200)
  if (!d) return { calle: '', numero: '' }
  const i = d.indexOf('#')
  if (i < 0) return { calle: d, numero: '' }
  const calle = d.slice(0, i).trim()
  const numero = (d.slice(i + 1).trim().split(/[,\s]/)[0] ?? '').trim()
  return { calle: calle || d, numero }
}

function nombres(completo: unknown): { nombre: string; apellido: string } {
  const partes = txt(completo, 120).split(/\s+/).filter(Boolean)
  return { nombre: partes[0] ?? '', apellido: partes.slice(1).join(' ') }
}

function identificacion(formData: Record<string, unknown>, documento: EntradaPago['documento']): { type: string; number: string } | null {
  const id = obj(obj(formData.payer).identification)
  const tipo = txt(id.type, 10)
  const numero = txt(id.number, 30).replace(/[^\dA-Za-z]/g, '')
  if (tipo && numero) return { type: tipo, number: numero }
  if (documento?.tipo && documento.numero) return { type: documento.tipo, number: documento.numero }
  return null
}

/**
 * El cuerpo de `POST /v1/payments`. El monto es el del PEDIDO; del `formData` solo se toman el token,
 * el medio, las cuotas, el emisor, el correo, el documento, el tipo de persona y el banco de PSE.
 */
export function cuerpoPagoMercadoPago(e: EntradaPago): CuerpoPago {
  const total = Number(e.pedido.total)
  if (!Number.isFinite(total) || total <= 0) return { ok: false, codigo: 'DATOS_INCOMPLETOS' }
  const fd = obj(e.formData)
  const payerFd = obj(fd.payer)
  const email = txt(payerFd.email, 120) || txt(e.pedido.customer_email, 120)
  if (!email) return { ok: false, codigo: 'DATOS_INCOMPLETOS' }
  const { nombre, apellido } = nombres(e.pedido.customer_name)
  const doc = identificacion(fd, e.documento ?? null)

  const cuerpo: Record<string, unknown> = {
    transaction_amount: total,
    description: `Pedido ${e.pedido.order_number}`,
    external_reference: e.pedido.order_number,
    metadata: { origen: 'tienda_en_pagina', medio: e.medio },
  }
  if (e.notificationUrl) cuerpo.notification_url = e.notificationUrl
  const payer: Record<string, unknown> = { email }
  if (nombre) payer.first_name = nombre
  if (apellido) payer.last_name = apellido
  if (doc) payer.identification = doc

  switch (e.medio) {
    case 'tarjeta': {
      const token = txt(fd.token, 100)
      const metodo = txt(fd.payment_method_id, 40)
      const cuotas = Number(fd.installments)
      if (!/^[A-Za-z0-9]+$/.test(token) || !/^[a-z_]+$/.test(metodo) || !Number.isInteger(cuotas) || cuotas < 1 || cuotas > 48) {
        return { ok: false, codigo: 'DATOS_INCOMPLETOS' }
      }
      cuerpo.token = token
      cuerpo.payment_method_id = metodo
      cuerpo.installments = cuotas
      const emisor = Number(fd.issuer_id)
      if (Number.isInteger(emisor) && emisor > 0) cuerpo.issuer_id = emisor
      break
    }
    case 'pse': {
      const banco = txt(obj(fd.transaction_details).financial_institution, 20)
      const persona = txt(payerFd.entity_type, 20)
      if (!banco || (persona !== 'individual' && persona !== 'association') || !doc || !e.callbackUrl) {
        return { ok: false, codigo: 'DATOS_INCOMPLETOS' }
      }
      cuerpo.payment_method_id = 'pse'
      cuerpo.transaction_details = { financial_institution: banco }
      cuerpo.callback_url = e.callbackUrl
      payer.entity_type = persona
      // Dirección y celular: obligatorios para PSE desde 2025. Del pedido (domicilio); lo que falte no se inventa.
      const dir = obj(e.pedido.direccion)
      const { calle, numero } = partirDireccion(dir.address)
      const direccion: Record<string, string> = {}
      if (calle) direccion.street_name = calle
      if (numero) direccion.street_number = numero
      if (txt(dir.neighborhood)) direccion.neighborhood = txt(dir.neighborhood)
      if (txt(dir.city)) direccion.city = txt(dir.city)
      const depto = txt(dir.department) || txt(dir.state)
      if (depto) direccion.federal_unit = depto
      if (Object.keys(direccion).length > 0) payer.address = direccion
      if (e.pedido.telefono?.numero) {
        payer.phone = { area_code: e.pedido.telefono.prefijo.replace(/\D/g, '') || '57', number: e.pedido.telefono.numero }
      }
      if (e.ip) cuerpo.additional_info = { ip_address: e.ip }
      break
    }
    case 'efecty': {
      cuerpo.payment_method_id = 'efecty'
      break
    }
    case 'bancolombia': {
      if (!e.callbackUrl) return { ok: false, codigo: 'DATOS_INCOMPLETOS' }
      if (total < MONTO_MIN_BANCOLOMBIA || total > MONTO_MAX_BANCOLOMBIA) return { ok: false, codigo: 'MONTO_FUERA_DE_RANGO' }
      cuerpo.payment_method_id = 'boton_bancolombia'
      cuerpo.point_of_interaction = { type: 'CHECKOUT' }
      cuerpo.callback_url = e.callbackUrl
      break
    }
  }
  cuerpo.payer = payer
  return { ok: true, cuerpo }
}

// ─── Lo que responde Mercado Pago ─────────────────────────────────────────────

export interface PagoCreado {
  id?: number | string
  status?: string
  status_detail?: string | null
  external_reference?: string | null
  payment_method_id?: string | null
  payment_type_id?: string | null
  transaction_amount?: number | null
  date_of_expiration?: string | null
  date_created?: string | null
  transaction_details?: { external_resource_url?: string | null; payment_method_reference_id?: string | null } | null
  payment_method?: { data?: { external_resource_url?: string | null } | null } | null
  barcode?: { content?: string | null } | null
}

export interface DatosEfecty {
  /** Código que el comprador dicta en el punto Efecty. */
  codigo: string
  monto: number
  /** ISO de Mercado Pago (`date_of_expiration`); null si no lo da. */
  venceEn: string | null
  /** Comprobante de Mercado Pago (para imprimir), si lo da. */
  urlComprobante: string | null
}

const httpsOnull = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) return null
  try {
    return new URL(s).protocol === 'https:' ? s : null
  } catch {
    return null
  }
}

/** Código, valor y vencimiento REALES de un pago Efecty pendiente. null si no es Efecty o no trae código. */
export function datosEfecty(pago: PagoCreado | null | undefined): DatosEfecty | null {
  if (!pago || pago.payment_method_id !== 'efecty') return null
  const codigo = txt(pago.transaction_details?.payment_method_reference_id, 60) || txt(pago.barcode?.content, 80)
  const monto = Number(pago.transaction_amount)
  if (!codigo || !Number.isFinite(monto)) return null
  return {
    codigo,
    monto,
    venceEn: txt(pago.date_of_expiration, 40) || null,
    urlComprobante: httpsOnull(pago.transaction_details?.external_resource_url),
  }
}

/** URL del banco (PSE: `transaction_details`; Bancolombia: `payment_method.data`). Solo https. */
export function urlBanco(pago: PagoCreado | null | undefined): string | null {
  if (!pago) return null
  return httpsOnull(pago.payment_method?.data?.external_resource_url) ?? httpsOnull(pago.transaction_details?.external_resource_url)
}

export type Desenlace =
  | { tipo: 'aprobado' }
  | { tipo: 'rechazado'; detalle: string | null }
  | { tipo: 'banco'; url: string }
  | { tipo: 'efecty'; efecty: DatosEfecty }
  | { tipo: 'en_proceso' }

/** Qué hace la página con el pago que creó (o encontró vivo) el servidor. */
export function desenlacePago(pago: PagoCreado | null | undefined): Desenlace {
  const estado = String(pago?.status ?? '')
  if (estado === 'approved') return { tipo: 'aprobado' }
  if (estado === 'rejected' || estado === 'cancelled') return { tipo: 'rechazado', detalle: txt(pago?.status_detail, 80) || null }
  if (estado === 'pending' || estado === 'in_process' || estado === 'authorized') {
    const efecty = datosEfecty(pago)
    if (efecty) return { tipo: 'efecty', efecty }
    const url = urlBanco(pago)
    if (url && (pago?.payment_method_id === 'pse' || pago?.payment_method_id === 'boton_bancolombia')) return { tipo: 'banco', url }
    return { tipo: 'en_proceso' }
  }
  return { tipo: 'en_proceso' }
}

// ─── Un solo intento vivo por pedido ──────────────────────────────────────────

const ESTADOS_VIVOS = new Set(['pending', 'in_process', 'authorized'])
/** Sin `date_of_expiration`, un pago pendiente se da por vivo hasta 30 min (lo que vive el pedido). */
export const VIDA_PAGO_SIN_VENCIMIENTO_MS = 30 * 60 * 1000

/** El pago de ESA referencia que sigue esperando (Efecty sin pagar, banco abierto, tarjeta en revisión). */
export function pagoVivo(pagos: readonly PagoCreado[] | null | undefined, referencia: string, ahora: number): PagoCreado | null {
  const vivos = (pagos ?? []).filter((p) => {
    if (!p || p.external_reference !== referencia || !ESTADOS_VIVOS.has(String(p.status ?? ''))) return false
    const vence = p.date_of_expiration ? Date.parse(p.date_of_expiration) : NaN
    if (Number.isFinite(vence)) return vence > ahora
    const creado = p.date_created ? Date.parse(p.date_created) : NaN
    return Number.isFinite(creado) ? ahora - creado < VIDA_PAGO_SIN_VENCIMIENTO_MS : true
  })
  return [...vivos].sort((a, b) => String(b.date_created ?? '').localeCompare(String(a.date_created ?? '')))[0] ?? null
}

/** ¿Algún pago aprobado de esa referencia? (Entonces no se cobra otra vez.) */
export function hayAprobado(pagos: readonly PagoCreado[] | null | undefined, referencia: string): boolean {
  return (pagos ?? []).some((p) => p && p.external_reference === referencia && p.status === 'approved')
}

export type AccionPagoVivo =
  /** Ninguno vivo: se crea el pago. */
  | { tipo: 'crear' }
  /** El mismo medio sigue vivo (Efecty o el banco): se muestra ESE, sin crear otro. */
  | { tipo: 'reutilizar'; pago: PagoCreado }
  /** Un Efecty sin pagar y el comprador eligió otro medio: se cancela el Efecty y se crea el nuevo. */
  | { tipo: 'cancelar_y_crear'; pago: PagoCreado }
  /** Banco abierto o tarjeta en revisión: se espera (cobrar otra vez podría cobrar dos veces). */
  | { tipo: 'esperar'; pago: PagoCreado }

export function medioDePago(pago: PagoCreado | null | undefined): MedioMercadoPago | null {
  const m = String(pago?.payment_method_id ?? '')
  if (m === 'efecty') return 'efecty'
  if (m === 'pse') return 'pse'
  if (m === 'boton_bancolombia') return 'bancolombia'
  const t = String(pago?.payment_type_id ?? '')
  if (t === 'credit_card' || t === 'debit_card' || t === 'prepaid_card') return 'tarjeta'
  return null
}

export function accionConPagoVivo(vivo: PagoCreado | null, medioNuevo: MedioMercadoPago): AccionPagoVivo {
  if (!vivo) return { tipo: 'crear' }
  const medioVivo = medioDePago(vivo)
  if (medioVivo === 'efecty') {
    return medioNuevo === 'efecty' ? { tipo: 'reutilizar', pago: vivo } : { tipo: 'cancelar_y_crear', pago: vivo }
  }
  if (medioVivo === 'pse' && medioNuevo === 'pse' && urlBanco(vivo)) {
    // PSE: la dirección del banco se puede volver a abrir. (La de Bancolombia admite un solo acceso.)
    return { tipo: 'reutilizar', pago: vivo }
  }
  return { tipo: 'esperar', pago: vivo }
}

// ─── Origen de la tienda (host público) ───────────────────────────────────────

/**
 * `https://<host>` de la tienda por la que entró la compra, para la URL de retorno del banco. Sin host
 * público (localhost, IP, vacío o raro): null (PSE y Bancolombia no se ofrecen sin vuelta segura).
 */
export function origenTienda(host: string | null | undefined): string | null {
  const limpio = (host ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')
  if (!limpio || !/^[a-z0-9.-]+$/.test(limpio) || !limpio.includes('.')) return null
  if (limpio === 'localhost' || limpio.endsWith('.localhost') || /^\d+(\.\d+){3}$/.test(limpio)) return null
  return `https://${limpio}`
}

/** URL de retorno de siempre: `/checkout/resultado?ref=<pedido>`. */
export function urlRetornoPedido(origen: string | null, orderNumber: string): string | null {
  if (!origen) return null
  return `${origen}/checkout/resultado?ref=${encodeURIComponent(orderNumber)}`
}

// ─── Lo que hace el navegador con la respuesta de la ruta ─────────────────────

export type RespuestaRuta = Record<string, unknown> | null | undefined

export type PasoSiguiente =
  /** A la página de resultado de siempre (aprobado, Efecty, en revisión). */
  | { tipo: 'resultado'; status: 'approved' | 'pending'; efecty: boolean }
  /** Al banco (PSE o Bancolombia); vuelve a /checkout/resultado. */
  | { tipo: 'banco'; url: string }
  /** El aviso de pago rechazado del checkout, sobre el MISMO pedido. */
  | { tipo: 'rechazado' }
  /** El total del pedido es otro: se muestra el real y se vuelve a pagar. */
  | { tipo: 'monto'; total: number }
  /** Algo no cuadra con el cobro dentro de la página: la redirección de siempre. */
  | { tipo: 'redirigir' }
  /** Error para mostrar; el comprador puede intentar otra vez. */
  | { tipo: 'error'; mensaje: string }

const MENSAJE_GENERICO = 'No pudimos procesar el pago. Intenta de nuevo o elige otro medio.'

export function pasoTrasRespuesta(ok: boolean, datos: RespuestaRuta): PasoSiguiente {
  const d = obj(datos)
  const codigo = typeof d.codigo === 'string' ? d.codigo : ''
  if (!ok) {
    if (codigo === 'MONTO_DISTINTO' && Number.isFinite(Number(d.total)) && Number(d.total) > 0) return { tipo: 'monto', total: Number(d.total) }
    if (codigo === 'NO_EN_TIENDA' || codigo === 'REDIRIGIR') return { tipo: 'redirigir' }
    if (codigo === 'YA_PAGADO') return { tipo: 'resultado', status: 'approved', efecty: false }
    return { tipo: 'error', mensaje: typeof d.error === 'string' && d.error ? d.error : MENSAJE_GENERICO }
  }
  switch (d.desenlace) {
    case 'aprobado':
      return { tipo: 'resultado', status: 'approved', efecty: false }
    case 'efecty':
      return { tipo: 'resultado', status: 'pending', efecty: true }
    case 'en_proceso':
      return { tipo: 'resultado', status: 'pending', efecty: false }
    case 'banco': {
      const url = httpsOnull(d.url)
      return url ? { tipo: 'banco', url } : { tipo: 'error', mensaje: MENSAJE_GENERICO }
    }
    case 'rechazado':
      return { tipo: 'rechazado' }
    default:
      return { tipo: 'error', mensaje: MENSAJE_GENERICO }
  }
}

/** `/checkout/resultado?ref=…&status=…` (con `medio=efecty` para mostrar el código). Relativa a la tienda. */
export function rutaResultado(orderNumber: string, paso: { status: 'approved' | 'pending'; efecty: boolean }): string {
  return `/checkout/resultado?ref=${encodeURIComponent(orderNumber)}&status=${paso.status}${paso.efecty ? '&medio=efecty' : ''}`
}
