/**
 * Wompi en ventana encima de la tienda (ampliación aprobada por el dueño el 2026-11-30: «mismo patrón
 * que Bold en ventana»; Wompi no tiene pantalla propia en Figma).
 *
 * Wompi documenta dos formas de cobrar con la MISMA firma de integridad: el Web Checkout (la página
 * https://checkout.wompi.co/p/?… a la que la tienda redirige hoy) y el Widget (`new
 * WidgetCheckout({...})` + `checkout.open(cb)` del script https://checkout.wompi.co/widget.js), que se
 * abre encima del sitio (docs.wompi.co › Colombia › Widget & Checkout Web). Los parámetros son los
 * mismos con otro nombre: `public-key` → `publicKey`, `amount-in-cents` → `amountInCents`,
 * `signature:integrity` → `signature.integrity`, `redirect-url` → `redirectUrl`,
 * `customer-data:full-name` → `customerData.fullName`…
 *
 * Por eso el servidor sigue armando la URL de siempre (`buildWompiCheckoutUrl`: firma, referencia,
 * monto y URL de retorno sin cambios) y el navegador la traduce al Widget. Si el Widget no carga, la
 * URL sigue sirviendo para redirigir, como antes.
 *
 * PURO (sin imports): lo usan wompiVentanaCliente.ts y scripts/verify-wompi-ventana.mjs.
 */

export const URL_CHECKOUT_WOMPI = 'https://checkout.wompi.co/p/'

export interface ConfigWidgetWompi {
  currency: string
  amountInCents: number
  reference: string
  publicKey: string
  signature: { integrity: string }
  redirectUrl?: string
  customerData?: {
    email?: string
    fullName?: string
    phoneNumber?: string
    phoneNumberPrefix?: string
    legalId?: string
    legalIdType?: string
  }
}

/** Parámetros `customer-data:*` del Web Checkout que el Widget documenta (los demás no van). */
const CLIENTE: Record<string, keyof NonNullable<ConfigWidgetWompi['customerData']>> = {
  'customer-data:email': 'email',
  'customer-data:full-name': 'fullName',
  'customer-data:phone-number': 'phoneNumber',
  'customer-data:phone-number-prefix': 'phoneNumberPrefix',
  'customer-data:legal-id': 'legalId',
  'customer-data:legal-id-type': 'legalIdType',
}

/**
 * Configuración del Widget desde la URL del Web Checkout que arma el servidor. null si no es una URL
 * de checkout.wompi.co o le falta algo obligatorio (llave pública, referencia, monto, moneda o firma):
 * entonces se redirige, como antes.
 */
export function configWompiDesdeUrl(url: unknown): ConfigWidgetWompi | null {
  if (typeof url !== 'string') return null
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (`${u.origin}${u.pathname}` !== URL_CHECKOUT_WOMPI) return null
  const p = u.searchParams
  const publicKey = p.get('public-key') ?? ''
  const reference = p.get('reference') ?? ''
  const currency = p.get('currency') ?? ''
  const integrity = p.get('signature:integrity') ?? ''
  const centavos = p.get('amount-in-cents') ?? ''
  if (!publicKey || !reference || !currency || !integrity || !/^\d+$/.test(centavos)) return null
  const config: ConfigWidgetWompi = {
    currency,
    amountInCents: Number(centavos),
    reference,
    publicKey,
    signature: { integrity },
  }
  const redirectUrl = p.get('redirect-url')
  if (redirectUrl) config.redirectUrl = redirectUrl
  const cliente: NonNullable<ConfigWidgetWompi['customerData']> = {}
  for (const [param, clave] of Object.entries(CLIENTE)) {
    const v = p.get(param)
    if (v) cliente[clave] = v
  }
  if (Object.keys(cliente).length > 0) config.customerData = cliente
  return config
}

/** Referencia que cobra Wompi (el número del pedido o `ANT-<id>`), desde su URL. */
export function referenciaWompi(url: unknown): string | null {
  return configWompiDesdeUrl(url)?.reference ?? null
}

/**
 * A dónde va el comprador cuando el Widget termina: la misma URL de retorno de siempre
 * (/checkout/resultado?ref=…) con el `id` de la transacción, igual que cuando Wompi redirige. Sin
 * `redirectUrl`, null (quien llama no navega).
 */
export function urlResultadoWompi(config: ConfigWidgetWompi, transaccionId: unknown): string | null {
  if (!config.redirectUrl) return null
  const id = typeof transaccionId === 'string' || typeof transaccionId === 'number' ? String(transaccionId) : ''
  if (!id) return config.redirectUrl
  return `${config.redirectUrl}${config.redirectUrl.includes('?') ? '&' : '?'}id=${encodeURIComponent(id)}`
}
