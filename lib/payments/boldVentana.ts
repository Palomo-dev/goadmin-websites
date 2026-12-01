/**
 * Bold en ventana encima de la tienda (Figma «16 Sitio web» › «Pagar sin salir de la tienda»,
 * pantalla 11, 3345:100916; aprobado por el dueño el 2026-11-30, solo el punto 1).
 *
 * El Botón de pagos de Bold tiene un modo documentado que abre su pasarela en un `<iframe>` dentro de
 * una ventana encima del sitio: `data-render-mode="embedded"` en el botón HTML y `renderMode:
 * 'embedded'` en `new BoldCheckout({...})` (developers.bold.co › Botón de pagos › Integración manual,
 * sección 7 «Embedded Checkout», e Integración personalizada). Sin esa opción, `open()` lleva al
 * comprador a la página de Bold (lo de antes). Bold no publica eventos de «ventana cerrada» ni un
 * `close()`: al terminar, lleva al comprador a la `redirectionUrl` de siempre (/checkout/resultado).
 *
 * Este módulo es PURO (sin imports): lo usan el servidor (`/api/checkout/init`, vía
 * boldVentanaServidor.ts), el navegador (boldCheckoutCliente.ts, el checkout y la consulta del
 * pedido) y scripts/verify-bold-ventana.mjs.
 *
 * Interruptor del ERP: Finanzas › Métodos de pago › Bold › «Tienda web» › «Cobrar dentro de la
 * tienda» = `organization_payment_methods.settings.cobrar_en_tienda` (fila `bold_link`). Prendido
 * por defecto: solo `false` lo apaga (y entonces se redirige a Bold, como antes).
 */

/** Valor documentado por Bold para la ventana encima del sitio. */
export const MODO_VENTANA_BOLD = 'embedded'

/** Clave del interruptor en `organization_payment_methods.settings` (fila `bold_link`). */
export const CLAVE_COBRAR_EN_TIENDA = 'cobrar_en_tienda'

/**
 * Un pedido web pendiente vence a los 30 min (`expire_pending_web_orders`). La ventana que el
 * comprador cerró sin pagar se reabre sobre el MISMO pedido solo hasta 25 min después de crearlo:
 * pasado eso, el siguiente «Pagar» arma un pedido nuevo (el viejo vence solo, como hoy).
 */
export const VIGENCIA_PEDIDO_EN_VENTANA_MS = 25 * 60 * 1000

/**
 * «Cobrar dentro de la tienda» de la fila de la pasarela: APAGADO salvo `true` explícito.
 * Decisión del dueño (2026-12-01): la ventana no sale sola en ninguna tienda; él la prende
 * en Finanzas › Métodos de pago cuando la pruebe. Sin valor, el checkout redirige como antes.
 */
export function cobrarEnTiendaPrendido(settings: unknown): boolean {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    return (settings as Record<string, unknown>)[CLAVE_COBRAR_EN_TIENDA] === true
  } else {
    return false
  }
}

function parametros(url: string): URLSearchParams | null {
  try {
    const u = new URL(url, 'https://tienda.invalid')
    return u.pathname.endsWith('/checkout/bold') ? u.searchParams : null
  } catch {
    return null
  }
}

/**
 * La URL de `/checkout/bold?…` con `renderMode=embedded` si el interruptor está prendido. Apagado,
 * o cualquier otra URL, sale igual (byte a byte).
 */
export function conVentanaBold(url: string, prendido: boolean): string {
  if (!prendido) return url
  const p = parametros(url)
  if (!p) return url
  if (p.get('renderMode') === MODO_VENTANA_BOLD) return url
  return `${url}${url.includes('?') ? '&' : '?'}renderMode=${MODO_VENTANA_BOLD}`
}

/** ¿Esta URL de `/checkout/bold` abre Bold en la ventana encima de la tienda? */
export function abreEnVentana(url: unknown): boolean {
  if (typeof url !== 'string') return false
  return parametros(url)?.get('renderMode') === MODO_VENTANA_BOLD
}

/** La referencia que cobra Bold (`orderId` de la URL): el número del pedido o `ANT-<id>`. */
export function referenciaBold(url: unknown): string | null {
  if (typeof url !== 'string') return null
  return parametros(url)?.get('orderId') || null
}

// ─── El pedido que quedó abierto en la ventana ──────────────────────────────

/** Lo que el checkout recuerda del pedido cuya ventana de Bold abrió. */
export interface PedidoEnVentana {
  /** Datos del pedido sin el método de pago: si cambian, ya es otro pedido. */
  huella: string
  /** `paymentMethod` con el que se creó (o se cobró por última vez). */
  metodo: string
  /** Contraentrega con anticipo: la pasarela del anticipo. */
  anticipoPasarela: string | null
  anticipo: boolean
  orderNumber: string
  /** Id (uuid) del pedido: lo necesita el cobro del anticipo. */
  orderId: string | null
  trackingToken: string | null
  /** Referencia que cobra Bold (para reabrir la MISMA ventana). */
  referencia: string | null
  /** Cuándo se creó el pedido (la vigencia cuenta desde ahí, no desde el enlace). */
  creadoEn: number
}

/** Ordena las claves de los objetos para que la huella no dependa del orden. */
function estable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(estable)
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, estable(o[k])]))
  }
  return v
}

/** Huella del pedido que se enviaría a /api/orders, sin el método de pago ni la pasarela del anticipo. */
export function huellaPedido(payload: Record<string, unknown>): string {
  const { paymentMethod: _m, anticipoPasarela: _a, ...resto } = payload
  return JSON.stringify(estable(resto))
}

/**
 * Lo que se recuerda tras crear el pedido y abrir la pasarela en ventana (Bold o Wompi:
 * ventanaPasarela.ts → `ventana`). null si no abre en ventana (redirección de antes: la página se va
 * y no hay nada que recordar).
 */
export function pedidoEnVentana(d: {
  ventana: { referencia: string | null } | null
  payload: Record<string, unknown>
  orderNumber: string
  orderId?: unknown
  trackingToken?: unknown
  anticipo: boolean
  ahora: number
}): PedidoEnVentana | null {
  if (!d.ventana) return null
  const anticipoPasarela = d.payload.anticipoPasarela
  return {
    huella: huellaPedido(d.payload),
    metodo: String(d.payload.paymentMethod ?? ''),
    anticipoPasarela: typeof anticipoPasarela === 'string' && anticipoPasarela ? anticipoPasarela : null,
    anticipo: d.anticipo,
    orderNumber: d.orderNumber,
    orderId: typeof d.orderId === 'string' && d.orderId ? d.orderId : null,
    trackingToken: typeof d.trackingToken === 'string' && d.trackingToken ? d.trackingToken : null,
    referencia: d.ventana.referencia,
    creadoEn: d.ahora,
  }
}

/** Cuerpo de /api/checkout/init para cobrar OTRA VEZ el mismo pedido (sin returnUrl ni token). */
export type CuerpoCobro =
  | { orderNumber: string; gateway: string }
  | { source: 'anticipo_pedido'; sourceId: string; gateway: string }

export type AccionPagarOtraVez =
  /** Nada cambió: la MISMA ventana de Bold (sin enlace nuevo). `cuerpo`: respaldo si no hay ventana. */
  | { tipo: 'reabrir'; referencia: string | null; cuerpo: CuerpoCobro }
  /** Mismo pedido, otra pasarela en línea: /api/checkout/init sobre ese pedido. */
  | { tipo: 'cobrar'; cuerpo: CuerpoCobro }
  /** Sin pedido abierto, vencido, datos cambiados o un método que no es pasarela: pedido nuevo (lo de siempre). */
  | { tipo: 'nuevo' }

/**
 * El comprador cerró la ventana de Bold sin pagar y vuelve a tocar «Pagar». Decide si se cobra el
 * MISMO pedido o se arma uno nuevo.
 *
 * @param esPasarela el método elegido ahora es una pasarela en línea (`type === 'gateway'`).
 */
export function accionAlPagarOtraVez(
  previo: PedidoEnVentana | null,
  payload: Record<string, unknown>,
  esPasarela: boolean,
  ahora: number,
): AccionPagarOtraVez {
  if (!previo) return { tipo: 'nuevo' }
  if (ahora - previo.creadoEn > VIGENCIA_PEDIDO_EN_VENTANA_MS || ahora < previo.creadoEn) return { tipo: 'nuevo' }
  if (huellaPedido(payload) !== previo.huella) return { tipo: 'nuevo' }
  const metodo = String(payload.paymentMethod ?? '')

  if (previo.anticipo) {
    // Contraentrega con anticipo: el pedido sigue en efectivo; lo que se cobra es el anticipo.
    const pasarela = typeof payload.anticipoPasarela === 'string' ? payload.anticipoPasarela : ''
    if (metodo !== previo.metodo || !pasarela || !previo.orderId) return { tipo: 'nuevo' }
    const cuerpo: CuerpoCobro = { source: 'anticipo_pedido', sourceId: previo.orderId, gateway: pasarela }
    return pasarela === previo.anticipoPasarela ? { tipo: 'reabrir', referencia: previo.referencia, cuerpo } : { tipo: 'cobrar', cuerpo }
  } else {
    const cuerpo: CuerpoCobro = { orderNumber: previo.orderNumber, gateway: metodo }
    if (metodo === previo.metodo) return { tipo: 'reabrir', referencia: previo.referencia, cuerpo }
    // Otra pasarela: el MISMO pedido (el servidor valida y cambia el método). Efectivo o
    // transferencia: pedido nuevo, como «Haz el pedido con otro método» del pago rechazado.
    return esPasarela ? { tipo: 'cobrar', cuerpo } : { tipo: 'nuevo' }
  }
}

/**
 * Si Bold lleva al comprador a /checkout/resultado DENTRO de su ventana (el iframe), la página se
 * sale del marco y se abre en la pestaña de la tienda. Solo cuando la ventana de arriba es de la
 * MISMA tienda: dentro de otro sitio (p. ej. la vista previa del ERP) el acceso lanza y no hace nada.
 * Va como `<script>` en línea en app/checkout/resultado/layout.tsx: corre antes de que la página
 * se hidrate.
 */
export const SCRIPT_SALIR_DEL_MARCO =
  '(function(){try{var t=window.top;if(t&&t!==window.self&&t.location.origin===window.location.origin){t.location.replace(window.location.href)}}catch(e){}})()'
