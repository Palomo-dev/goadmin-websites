import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'
import { getOrder, organizacionDelPedido } from '@/lib/checkout/pedido-web'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { getInvoice, getParkingPass, getReservation, getTripTicket } from '@/lib/checkout/fuentes-cobro'
import { reservaConDepositoPorCobrar } from '@/lib/restaurant/deposito-servidor'
import { FUENTE_COBRO_MESA, abonoMesaPorCobrar } from '@/lib/restaurant/mesa-servidor'
import { FUENTE_COBRO_DEPOSITO } from '@/lib/restaurant/deposito-modelo'
import { checkRateLimit, getClientIP } from '@/lib/rateLimit'
import { separarTelefonoWompi } from '@/lib/payments/telefonoWompi'
import { resolverCredenciales } from '@/lib/payments/secretosConexion'
import { urlNotificacionMercadoPago } from '@/lib/payments/pasarelasTienda'
import { ESTADOS_SIN_ENTREGA } from '@/lib/orders/estados-pedido'
import { FUENTE_COBRO_ANTICIPO, anticipoPorCobrar, pasarelaPermitidaParaAnticipo } from '@/lib/contraentrega/contraentregaServidor'
import { registrarIntentoPago } from '@/lib/payments/intentosPago'
import { intentoEnlaceCreado } from '@/lib/payments/intentosPagoReglas'
import { customerDataBoldConDocumento, documentoParaPasarela, type DocumentoPagador } from '@/lib/payments/documentoPagador'
import { documentoPagadorDelPedido } from '@/lib/payments/documentoPagadorServidor'
import { urlBoldSegunTienda } from '@/lib/payments/boldVentanaServidor'
import { CODIGOS_METODO_WOMPI, cobrarEnTiendaPasarela } from '@/lib/payments/cobroEnTiendaServidor'

export const dynamic = 'force-dynamic'

// Connector IDs
const CONNECTOR_IDS: Record<string, string> = {
  wompi_co: '39950173-5f7c-48a9-a242-c6fdf5a07aee',
  wompi: '39950173-5f7c-48a9-a242-c6fdf5a07aee',
  mp_checkout: 'b00cfe3f-efa6-4656-93da-f42bf3073ab4',
  // Código del método «Mercado Pago» en payment_methods (el que enlaza el ERP en Métodos de pago).
  mp: 'b00cfe3f-efa6-4656-93da-f42bf3073ab4',
  mercadopago: 'b00cfe3f-efa6-4656-93da-f42bf3073ab4',
  payu_co: 'dc652aa4-5146-45cc-9df7-f58c7098ad00',
  stripe_payments: 'a2b84a76-9557-4fee-88ba-8ee517ed8b88',
  paypal_checkout: '944c6b76-e8bf-49f9-90ea-06f906e152e7',
  bold_link: '6d732ae3-e9ff-41be-9d75-aa29ba86d927',
}

// Mapeo de payment_method_code → gateway code para el switch de pasarela
const GATEWAY_CODE_MAP: Record<string, string> = {
  wompi: 'wompi_co',
  card: 'wompi_co',
  mp: 'mp_checkout',
  mercadopago: 'mp_checkout',
}

/**
 * Obtiene credenciales de una conexión de pasarela.
 * Busca en integration_credentials y opcionalmente en Vault.
 */
async function getCredentials(
  supabase: any,
  connectionId: string
): Promise<Record<string, string>> {
  const { data: crudas } = await supabase
    .from('integration_credentials')
    .select('credential_type, secret_ref, purpose')
    .eq('connection_id', connectionId)
    .eq('status', 'active')

  if (!crudas || crudas.length === 0) return {}

  // Lector dual (lib/payments/secretosConexion.ts): en claro igual que siempre; un uuid se lee de
  // la bóveda con fn_get_provider_secret. La RPC `get_decrypted_secret` que se intentaba antes no
  // existe en la base (siempre caía al valor crudo), así que el resultado de hoy no cambia.
  const credentials = await resolverCredenciales<{ purpose: string; credential_type: string; secret_ref: string }>(
    supabase,
    connectionId,
    crudas
  )
  const result: Record<string, string> = {}

  for (const cred of credentials) {
    const key = cred.purpose || cred.credential_type
    result[key] = cred.secret_ref
  }

  return result
}

/**
 * Genera URL de checkout para Wompi Colombia
 */
async function buildWompiCheckoutUrl(
  creds: Record<string, string>,
  order: any,
  returnUrl: string,
  environment: string,
  pagador: DocumentoPagador | null = null
): Promise<string> {
  const publicKey = creds.public_key || ''
  const integritySecret = creds.integrity_secret || ''
  const amountInCents = Math.round(Number(order.total) * 100)
  const currency = order.currency || 'COP'
  const reference = order.order_number

  // Generar firma de integridad: SHA256(reference + amountInCents + currency + integritySecret)
  const { createHash } = await import('crypto')
  const signatureString = `${reference}${amountInCents}${currency}${integritySecret}`
  const signature = createHash('sha256').update(signatureString).digest('hex')

  // Wompi checkout URL — construir manualmente para evitar que URLSearchParams
  // codifique el ':' en 'signature:integrity' como %3A
  const baseUrl = 'https://checkout.wompi.co/p/'

  const params = new URLSearchParams({
    'public-key': publicKey,
    'currency': currency,
    'amount-in-cents': String(amountInCents),
    'reference': reference,
    'redirect-url': `${returnUrl}?ref=${reference}`,
  })

  // Pre-llenar datos del cliente (Wompi usa parámetros customer-data:*)
  // Nota: URLSearchParams codifica ':' como %3A, pero Wompi requiere ':' literal.
  // Por eso construimos los parámetros customer-data:* manualmente.
  const fullName = (order.customer_name || '').trim()
  const email = (order.customer_email || '').trim()
  const rawPhone = (order.customer_phone || '').trim()
  const city = (order.customer_city || '').trim()
  const street = (order.customer_address || '').trim()

  // Wompi requiere phone-number y phone-number-prefix por separado (lib/payments/telefonoWompi.ts).
  const { prefijo: phonePrefix, numero: phoneNumber } = separarTelefonoWompi(rawPhone)

  const customerParams: string[] = []
  if (email) customerParams.push(`customer-data:email=${encodeURIComponent(email)}`)
  if (fullName) customerParams.push(`customer-data:full-name=${encodeURIComponent(fullName)}`)
  if (phoneNumber) {
    customerParams.push(`customer-data:phone-number=${phoneNumber}`)
    if (phonePrefix) customerParams.push(`customer-data:phone-number-prefix=${encodeURIComponent(phonePrefix)}`)
  }
  if (city) customerParams.push(`customer-data:city=${encodeURIComponent(city)}`)
  if (street) customerParams.push(`customer-data:street=${encodeURIComponent(street)}`)
  // Documento del pagador (cédula, CE, NIT o pasaporte del checkout o de la cuenta): campos
  // oficiales `legal-id` + `legal-id-type`, siempre juntos (lib/payments/documentoPagador.ts).
  const documento = documentoParaPasarela('wompi_co', pagador)
  if (documento) {
    customerParams.push(`customer-data:legal-id=${encodeURIComponent(documento.numero)}`)
    customerParams.push(`customer-data:legal-id-type=${encodeURIComponent(documento.tipo)}`)
  } else {
    // Sin documento (o tipo que Wompi no admite): Wompi lo pide, como hoy.
  }

  // Agregar signature:integrity y customer-data con ':' literal (Wompi no acepta %3A)
  const customerQuery = customerParams.length > 0 ? '&' + customerParams.join('&') : ''
  const finalUrl = `${baseUrl}?${params.toString()}${customerQuery}&signature:integrity=${signature}`
  // Sin la URL completa: lleva el documento del pagador y no puede quedar en los logs.
  console.log('[Wompi Checkout URL] phone raw:', rawPhone, '| prefix:', phonePrefix, '| number:', phoneNumber, '| documento:', documento ? 'sí' : 'no')
  return finalUrl
}

/**
 * Crea una preferencia de pago en MercadoPago y retorna init_point
 */
async function buildMercadoPagoCheckout(
  creds: Record<string, string>,
  order: any,
  returnUrl: string,
  notificationUrl: string | null,
  pagador: DocumentoPagador | null = null
): Promise<string | null> {
  const accessToken = creds.access_token || ''

  // Construir payer con datos del cliente para pre-llenar el checkout
  const fullName = (order.customer_name || '').trim()
  const nameParts = fullName.split(' ')
  const firstName = nameParts[0] || ''
  const lastName = nameParts.slice(1).join(' ') || ''
  const email = (order.customer_email || '').trim()
  // Celular en dos partes, como Wompi: «+573001234567» → área «57» y número «3001234567».
  // Antes iba el número con el indicativo pegado (12 dígitos) y Mercado Pago no lo usaba para
  // llenar el «Celular» de su formulario (PSE pide 10 dígitos).
  const { prefijo: phonePrefix, numero: phoneNumber } = separarTelefonoWompi(order.customer_phone)

  const payer: any = {}
  if (email) payer.email = email
  if (firstName) payer.name = firstName
  if (lastName) payer.surname = lastName
  if (phoneNumber) {
    payer.phone = { number: phoneNumber }
    if (phonePrefix) payer.phone.area_code = phonePrefix.replace(/\D/g, '')
  }
  // Documento del pagador: `payer.identification { type, number }` (CC, CE o NIT; Mercado Pago no
  // tiene tipo para pasaporte y entonces no se envía). Va servidor → servidor.
  const documento = documentoParaPasarela('mp_checkout', pagador)
  if (documento) {
    payer.identification = { type: documento.tipo, number: documento.numero }
  } else {
    // Sin documento: Mercado Pago lo pide, como hoy.
  }

  const preference: any = {
    items: [{
      title: `Pedido ${order.order_number}`,
      quantity: 1,
      unit_price: Number(order.total),
      currency_id: 'COP',
    }],
    external_reference: order.order_number,
    back_urls: {
      success: `${returnUrl}?ref=${order.order_number}&status=approved`,
      failure: `${returnUrl}?ref=${order.order_number}&status=failed`,
      pending: `${returnUrl}?ref=${order.order_number}&status=pending`,
    },
    auto_return: 'approved',
  }
  // El aviso del pago va a la tienda por la que entró la compra (`/api/webhooks/mercadopago`), no
  // a lo que el comercio tenga pegado en su panel (el ERP muestra allí la URL del ERP, que no
  // confirma pedidos de la tienda). Sin host público, sin notification_url, como antes.
  if (notificationUrl) preference.notification_url = notificationUrl

  // Solo agregar payer si hay al menos un dato
  if (Object.keys(payer).length > 0) {
    preference.payer = payer
  }

  try {
    const res = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(preference),
    })

    const data = await res.json()
    if (!res.ok) {
      console.error('[Checkout Init] MercadoPago rechazó la preferencia:', res.status, data?.message || data?.error || '')
      return null
    }
    return data.init_point || data.sandbox_init_point || null
  } catch (error) {
    console.error('[Checkout Init] MercadoPago error:', error)
    return null
  }
}

/**
 * Crea un Checkout Session en Stripe y retorna la URL
 */
async function buildStripeCheckout(
  creds: Record<string, string>,
  order: any,
  returnUrl: string
): Promise<string | null> {
  const secretKey = creds.secret_key || ''

  try {
    const params = new URLSearchParams()
    params.append('payment_method_types[0]', 'card')
    params.append('line_items[0][price_data][currency]', 'cop')
    params.append('line_items[0][price_data][unit_amount]', String(Math.round(Number(order.total) * 100)))
    params.append('line_items[0][price_data][product_data][name]', `Pedido ${order.order_number}`)
    params.append('line_items[0][quantity]', '1')
    params.append('mode', 'payment')
    params.append('success_url', `${returnUrl}?ref=${order.order_number}&status=approved`)
    params.append('cancel_url', `${returnUrl}?ref=${order.order_number}&status=cancelled`)
    params.append('metadata[order_number]', order.order_number)
    params.append('customer_email', order.customer_email || '')

    // Pre-llenar datos del cliente en metadata (Stripe usa customer_email para email)
    const fullName = (order.customer_name || '').trim()
    const phone = (order.customer_phone || '').trim()
    if (fullName) params.append('metadata[customer_name]', fullName)
    if (phone) {
      params.append('metadata[customer_phone]', phone)
      params.append('phone', phone)
    }

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    })

    const data = await res.json()
    return data.url || null
  } catch (error) {
    console.error('[Checkout Init] Stripe error:', error)
    return null
  }
}

/**
 * Genera form data para PayU WebCheckout
 */
function buildPayUCheckoutUrl(
  creds: Record<string, string>,
  order: any,
  returnUrl: string,
  environment: string,
  pagador: DocumentoPagador | null = null
): string {
  const merchantId = creds.merchant_id || ''
  const accountId = creds.account_id || ''
  const apiKey = creds.api_key || ''
  const amount = String(Number(order.total).toFixed(2))
  const reference = order.order_number
  const currency = 'COP'

  // PayU WebCheckout URL
  const baseUrl = environment === 'sandbox'
    ? 'https://sandbox.checkout.payulatam.com/ppp-web-gateway-payu/'
    : 'https://checkout.payulatam.com/ppp-web-gateway-payu/'

  // Firma MD5: apiKey~merchantId~referenceCode~amount~currency
  // Se genera en el cliente o servidor. Para redirect, construimos la URL con parámetros.
  const signatureString = `${apiKey}~${merchantId}~${reference}~${amount}~${currency}`

  // MD5 usando Web Crypto no está disponible directamente; usamos simple hash
  // Para PayU, el form se auto-submits desde el frontend
  const params = new URLSearchParams({
    merchantId,
    accountId,
    description: `Pedido ${reference}`,
    referenceCode: reference,
    amount,
    currency,
    buyerEmail: order.customer_email || '',
    responseUrl: `${returnUrl}?ref=${reference}`,
    confirmationUrl: `${new URL(returnUrl).origin}/api/webhooks/payu`,
  })

  // Pre-llenar datos del comprador en PayU WebCheckout
  const fullName = (order.customer_name || '').trim()
  const phone = (order.customer_phone || '').trim()
  if (fullName) params.append('buyerFullName', fullName)
  if (phone) params.append('telephone', phone)
  if (order.customer_address) params.append('shippingAddress', order.customer_address)
  if (order.customer_city) params.append('shippingCity', order.customer_city)
  if (order.customer_city) params.append('buyerCity', order.customer_city)
  // Documento del pagador (WebCheckout: payerDocument/payerDocumentType y buyerDocument/
  // buyerDocumentType). CC, CE o NIT; el pasaporte no (la documentación no da su código).
  const documento = documentoParaPasarela('payu_co', pagador)
  if (documento) {
    params.append('payerDocument', documento.numero)
    params.append('payerDocumentType', documento.tipo)
    params.append('buyerDocument', documento.numero)
    params.append('buyerDocumentType', documento.tipo)
  } else {
    // Sin documento: PayU lo pide, como hoy.
  }

  return `${baseUrl}?${params.toString()}`
}

/**
 * Crea una orden en PayPal y retorna el approve link
 */
async function buildPayPalCheckout(
  creds: Record<string, string>,
  order: any,
  returnUrl: string,
  environment: string
): Promise<string | null> {
  const clientId = creds.client_id || ''
  const clientSecret = creds.client_secret || ''

  const baseUrl = environment === 'sandbox'
    ? 'https://api-m.sandbox.paypal.com'
    : 'https://api-m.paypal.com'

  try {
    // 1. Obtener access token
    const authRes = await fetch(`${baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })

    const authData = await authRes.json()
    const accessToken = authData.access_token

    if (!accessToken) return null

    // 2. Crear orden (PayPal usa USD, convertir si es COP)
    // Por ahora pasamos el total como está — la org debe configurar USD
    const totalStr = Number(order.total).toFixed(2)

    // Pre-llenar datos del pagador
    const fullName = (order.customer_name || '').trim()
    const nameParts = fullName.split(' ')
    const givenName = nameParts[0] || ''
    const surname = nameParts.slice(1).join(' ') || ''
    const email = (order.customer_email || '').trim()
    const phone = (order.customer_phone || '').replace(/\D/g, '')

    const payer: any = {}
    if (email) payer.email_address = email
    if (givenName || surname) {
      payer.name = {}
      if (givenName) payer.name.given_name = givenName
      if (surname) payer.name.surname = surname
    }
    if (phone) {
      payer.phone = { phone_number: { national_number: phone } }
    }
    if (order.customer_address || order.customer_city) {
      payer.address = {}
      if (order.customer_address) payer.address.address_line_1 = order.customer_address
      if (order.customer_city) payer.address.admin_area_2 = order.customer_city
      payer.address.country_code = 'CO'
    }

    const orderPayload: any = {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: order.order_number,
        custom_id: order.order_number,
        amount: {
          currency_code: 'USD',
          value: totalStr,
        },
        description: `Pedido ${order.order_number}`,
      }],
      application_context: {
        return_url: `${returnUrl}?ref=${order.order_number}&status=approved`,
        cancel_url: `${returnUrl}?ref=${order.order_number}&status=cancelled`,
        brand_name: order.customer_name || 'Tienda',
        user_action: 'PAY_NOW',
      },
    }

    // Solo agregar payer si hay al menos un dato
    if (Object.keys(payer).length > 0) {
      orderPayload.payer = payer
    }

    const orderRes = await fetch(`${baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(orderPayload),
    })

    const orderData = await orderRes.json()
    const approveLink = orderData.links?.find((l: any) => l.rel === 'approve')
    return approveLink?.href || null
  } catch (error) {
    console.error('[Checkout Init] PayPal error:', error)
    return null
  }
}

/**
 * Crea los parámetros para el Botón de Pagos de Bold (checkout hosted).
 * Genera la firma de integridad server-side y devuelve una URL a /checkout/bold
 * con todos los parámetros necesarios, incluyendo datos del cliente pre-llenados.
 */
async function buildBoldCheckout(
  creds: Record<string, string>,
  order: any,
  returnUrl: string
): Promise<string | null> {
  const identityKey = creds.identity_key || ''
  const secretKey = creds.secret_key || ''

  const amount = Math.round(Number(order.total))
  const reference = order.order_number
  const currency = order.currency || 'COP'
  const description = `Pedido ${reference}`

  // Generar firma de integridad: SHA256(reference + amount + currency + secretKey)
  const { createHash } = await import('crypto')
  const signatureString = `${reference}${amount}${currency}${secretKey}`
  const integritySignature = createHash('sha256').update(signatureString).digest('hex')

  // Datos del cliente para pre-llenar el formulario de Bold
  const fullName = (order.customer_name || '').trim()
  const email = (order.customer_email || '').trim()
  const phone = (order.customer_phone || '').replace(/\D/g, '')

  const customerData: Record<string, string> = {}
  if (email) customerData.email = email
  if (fullName) customerData.fullName = fullName
  if (phone) {
    customerData.phone = phone
    customerData.dialCode = '+57'
  }

  // Datos de facturación/dirección
  const billingAddress: Record<string, string> = {}
  if (order.customer_address) billingAddress.address = order.customer_address
  if (order.customer_city) billingAddress.city = order.customer_city
  billingAddress.country = 'CO'

  // Construir URL a nuestra página intermedia /checkout/bold
  const params = new URLSearchParams({
    apiKey: identityKey,
    orderId: reference,
    amount: String(amount),
    currency,
    description,
    integritySignature,
    redirectionUrl: `${returnUrl}?ref=${reference}`,
  })

  if (Object.keys(customerData).length > 0) {
    params.append('customerData', JSON.stringify(customerData))
  }
  if (Object.keys(billingAddress).length > 0) {
    params.append('billingAddress', JSON.stringify(billingAddress))
  }

  return `/checkout/bold?${params.toString()}`
}

/** Respuesta 429 de esta ruta (mismo criterio que /api/orders). */
function demasiadosIntentos() {
  return NextResponse.json(
    { error: 'Recibimos demasiados intentos de pago seguidos. Espera unos minutos e inténtalo de nuevo.', code: 'DEMASIADOS_INTENTOS' },
    { status: 429 }
  )
}

/** 403 cuando el host pide cobrar algo de otra organización. Se registra. */
function organizacionAjena(detalle: Record<string, unknown>) {
  console.warn('[Checkout Init] El cobro pedido es de otra organización que la del host', detalle)
  return NextResponse.json(
    { error: 'Este pago no corresponde a este sitio' },
    { status: 403 }
  )
}

/**
 * POST /api/checkout/init
 *
 * Recibe orderNumber + gateway code → genera URL de checkout de la pasarela.
 *
 * La organización sale del HOST (CLAUDE.md, multi-tenancy): si el host resuelve
 * una organización, el pedido (o reserva, boleto, pase, factura) tiene que ser
 * suyo; si no, 403 y se registra. Si el host no resuelve (localhost sin
 * subdominio) se conserva el comportamiento anterior.
 * Límite por IP (60 / 10 min) y por correo del pedido (10 / 10 min), en memoria
 * por instancia, como /api/orders.
 */
export async function POST(request: NextRequest) {
  const supabase = createAdminClient() || createPublicClient()

  try {
    const ip = getClientIP(request)
    if (!checkRateLimit(`checkout-init:ip:${ip}`, 60, 10 * 60 * 1000).allowed) {
      console.warn('[Checkout Init] Límite de intentos por IP alcanzado', { ip })
      return demasiadosIntentos()
    }

    // `t`: token de seguimiento del pedido (lo mandan el checkout y la consulta del pedido). Solo
    // sirve para pasarle a la pasarela el documento del comprador; sin él, el cobro de siempre.
    const { orderNumber, gateway, returnUrl, source, sourceId, t: tokenPedido } = await request.json()
    const hostOrgId = await getOrgIdDelHost()

    if (!gateway || !returnUrl) {
      return NextResponse.json(
        { error: 'Faltan parámetros: gateway, returnUrl' },
        { status: 400 }
      )
    }

    // 1. Obtener la orden, reservación, membresía, ticket, pase o factura según source
    let order: any = null
    const isReservation = source === 'reservation' && sourceId
    const isMembership = source === 'membership' && sourceId
    const isTripTicket = source === 'trip_ticket' && sourceId
    const isParkingPass = source === 'parking_pass' && sourceId
    const isInvoice = source === 'invoice' && sourceId
    // Depósito de una reserva de mesa (ERP D7): se lee por id Y por la organización del host.
    const isDepositoMesa = source === FUENTE_COBRO_DEPOSITO && typeof sourceId === 'string'
    // Abono en línea a la cuenta de una mesa (Carta QR): se lee por id Y por la organización del host.
    const isAbonoMesa = source === FUENTE_COBRO_MESA && typeof sourceId === 'string'
    // Anticipo de un pedido contraentrega (sourceId = id del pedido): se lee por id Y por la
    // organización del host; el monto es el que guardó /api/orders, nunca el del navegador.
    const isAnticipo = source === FUENTE_COBRO_ANTICIPO && typeof sourceId === 'string'
    let pasarelaAnticipo: string | null = null

    if (isDepositoMesa) {
      const reserva = await reservaConDepositoPorCobrar(supabase, sourceId, hostOrgId)
      if (reserva && reserva.gateway && reserva.gateway !== gateway) {
        // Solo la pasarela con la que se creó el cobro sabe confirmarlo (su webhook).
        return NextResponse.json({ error: 'Este depósito se paga con otra pasarela', code: 'PASARELA_DISTINTA' }, { status: 400 })
      } else if (reserva && reserva.vencida) {
        return NextResponse.json(
          { error: 'El plazo para pagar el depósito terminó o la reserva ya no lo espera. Haz una reserva nueva.', code: 'DEPOSITO_NO_PENDIENTE' },
          { status: 409 }
        )
      } else {
        order = reserva
      }
    } else if (isAbonoMesa) {
      const abono = await abonoMesaPorCobrar(supabase, sourceId, hostOrgId)
      if (abono && abono.gateway !== (GATEWAY_CODE_MAP[gateway] || gateway)) {
        // Solo la pasarela con la que la base dejó el abono sabe confirmarlo (su webhook).
        return NextResponse.json({ error: 'Este pago se hace con otra pasarela', code: 'PASARELA_DISTINTA' }, { status: 400 })
      } else if (abono && abono.vencido) {
        return NextResponse.json(
          { error: 'Este intento de pago ya no está vigente. Vuelve a la cuenta de la mesa e inténtalo de nuevo.', code: 'ABONO_NO_PENDIENTE' },
          { status: 409 }
        )
      } else {
        order = abono
      }
    } else if (isAnticipo) {
      const anticipo = await anticipoPorCobrar(supabase, sourceId, hostOrgId)
      if (anticipo && anticipo.payment_status !== 'paid' && anticipo.vencido) {
        return NextResponse.json(
          { error: 'El plazo para pagar el anticipo terminó y el pedido se canceló. Retoma tu compra para hacer un pedido nuevo.', code: 'ANTICIPO_NO_PENDIENTE' },
          { status: 409 }
        )
      } else if (anticipo && anticipo.payment_status !== 'paid') {
        // La pasarela tiene que estar activa en la sede y permitida por las condiciones de la tienda.
        pasarelaAnticipo = await pasarelaPermitidaParaAnticipo(supabase, anticipo, gateway)
        if (!pasarelaAnticipo) {
          return NextResponse.json({ error: 'Este anticipo no se puede pagar con esa pasarela', code: 'PASARELA_DISTINTA' }, { status: 400 })
        } else {
          order = anticipo
        }
      } else {
        order = anticipo
      }
    } else if (isInvoice) {
      order = await getInvoice(supabase, sourceId)
    } else if (isParkingPass) {
      order = await getParkingPass(supabase, sourceId)
    } else if (isTripTicket) {
      order = await getTripTicket(supabase, sourceId)
    } else if (isMembership) {
      // Flujo retirado: la membresía se compra como su producto en un pedido web normal y la
      // activa el ERP al confirmarse el pago (`fn_membresias_activar_venta`). Este ramal leía
      // `memberships` por id sin filtrar organización y cobraba `membership_plans.price`
      // (obsoleto). No existe ninguna membresía cobrable por aquí (la compra directa nunca
      // pudo crear filas: la base rechaza `pending_payment`).
      return NextResponse.json(
        {
          error: 'La compra de membresías se hace desde la página de planes: agrega el plan al carrito y paga el pedido.',
          codigo: 'membresia_por_pedido_web',
        },
        { status: 410 }
      )
    } else if (isReservation) {
      order = await getReservation(supabase, sourceId)
    } else if (orderNumber) {
      if (hostOrgId !== null) {
        order = await getOrder(supabase, orderNumber, hostOrgId)
        if (!order) {
          const orgDelPedido = await organizacionDelPedido(supabase, orderNumber)
          if (orgDelPedido !== null && orgDelPedido !== hostOrgId) {
            return organizacionAjena({ fuente: 'web_order', orderNumber, hostOrgId, orgDelPedido })
          }
        }
      } else {
        order = await getOrder(supabase, orderNumber)
      }
    }

    if (!order) {
      const label = isDepositoMesa ? 'Reserva' : isAbonoMesa ? 'Pago de la mesa' : isAnticipo ? 'Pedido' : isInvoice ? 'Factura' : isParkingPass ? 'Pase' : isTripTicket ? 'Boleto' : isMembership ? 'Membresía' : isReservation ? 'Reservación' : 'Orden'
      return NextResponse.json(
        { error: `${label} no encontrado` },
        { status: 404 }
      )
    }

    // Reservas, boletos, pases y facturas se leen por id: también tienen que
    // ser de la organización del host.
    if (hostOrgId !== null && Number(order.organization_id) !== hostOrgId) {
      return organizacionAjena({ fuente: source || 'web_order', sourceId: sourceId ?? null, hostOrgId, orgDelPedido: order.organization_id })
    } else {
      // Host sin organización o cobro de la misma organización: sigue como antes.
    }

    const correo = typeof order.customer_email === 'string' ? order.customer_email.trim().toLowerCase() : ''
    if (correo && !checkRateLimit(`checkout-init:email:${correo}`, 10, 10 * 60 * 1000).allowed) {
      console.warn('[Checkout Init] Límite de intentos por correo alcanzado', { organizationId: order.organization_id })
      return demasiadosIntentos()
    }

    if (order.payment_status === 'paid') {
      const label = isInvoice ? 'Esta factura' : isParkingPass ? 'Este pase' : isTripTicket ? 'Este boleto' : isMembership ? 'Esta membresía' : isReservation ? 'Esta reservación' : 'Esta orden'
      return NextResponse.json(
        { error: `${label} ya fue pagado` },
        { status: 400 }
      )
    }

    // Pedido web cerrado (vencido por falta de pago, cancelado, rechazado o reembolsado): no se
    // cobra. La consulta del pedido ofrece «Pagar» y «Retomar mi compra»; un pedido vencido ya
    // liberó su stock y se retoma en un pedido nuevo (`/retomar/<id>`), nunca se cobra este.
    const esPedidoWeb = !isDepositoMesa && !isAbonoMesa && !isAnticipo && !isInvoice && !isParkingPass && !isTripTicket && !isMembership && !isReservation
    if (esPedidoWeb && ESTADOS_SIN_ENTREGA.has(String(order.status || ''))) {
      return NextResponse.json(
        { error: 'Este pedido ya no se puede pagar. Retoma tu compra para hacer un pedido nuevo.', code: 'PEDIDO_CERRADO' },
        { status: 409 }
      )
    } else if (esPedidoWeb && order.payment_status === 'partial') {
      // Contraentrega con el anticipo ya pagado: el resto se paga al recibir. Cobrar aquí el total
      // en línea lo cobraría dos veces.
      return NextResponse.json(
        { error: 'Ya pagaste el anticipo de este pedido: el resto lo pagas al recibirlo.', code: 'ANTICIPO_PAGADO' },
        { status: 409 }
      )
    } else {
      // Pedido abierto u otra fuente de cobro: sigue como antes.
    }

    // 2. Obtener conexión de la pasarela
    const connectorId = CONNECTOR_IDS[gateway]
    if (!connectorId) {
      return NextResponse.json({ error: `Pasarela no soportada: ${gateway}` }, { status: 400 })
    }

    const { data: connection } = await (supabase as any)
      .from('integration_connections')
      .select('id, environment, settings')
      .eq('organization_id', order.organization_id)
      .eq('connector_id', connectorId)
      .in('status', ['active', 'connected'])
      .limit(1)
      .single()

    if (!connection) {
      return NextResponse.json(
        { error: `La pasarela ${gateway} no está configurada para esta organización` },
        { status: 400 }
      )
    }

    // 3. Obtener credenciales
    const creds = await getCredentials(supabase, connection.id)
    const environment = connection.environment || 'production'

    // 4. Generar URL según pasarela
    let checkoutUrl: string | null = null

    // Resolver el gateway code real para el switch
    const resolvedGateway = GATEWAY_CODE_MAP[gateway] || gateway

    // Documento del pagador (cédula, CE, NIT o pasaporte) para que la pasarela no lo pida otra vez:
    // el de la factura del pedido o, con sesión del cliente del pedido, el de su ficha. Solo si
    // quien paga demostró ser el comprador (token o sesión). Nunca va a los logs.
    let pagador: DocumentoPagador | null = null
    if (esPedidoWeb || isAnticipo) {
      pagador = await documentoPagadorDelPedido(supabase, order, tokenPedido)
    } else {
      // Reservas, mesas, facturas, pases y boletos: sin documento, como hoy.
    }

    switch (resolvedGateway) {
      case 'wompi_co':
        checkoutUrl = await buildWompiCheckoutUrl(creds, order, returnUrl, environment, pagador)
        break

      case 'mp_checkout':
        checkoutUrl = await buildMercadoPagoCheckout(
          creds,
          order,
          returnUrl,
          urlNotificacionMercadoPago(
            request.headers.get('x-forwarded-host') || request.headers.get('host'),
            Number(order.organization_id)
          ),
          pagador
        )
        break

      case 'stripe_payments':
        checkoutUrl = await buildStripeCheckout(creds, order, returnUrl)
        break

      case 'payu_co':
        checkoutUrl = buildPayUCheckoutUrl(creds, order, returnUrl, environment, pagador)
        break

      case 'paypal_checkout':
        checkoutUrl = await buildPayPalCheckout(creds, order, returnUrl, environment)
        break

      case 'bold_link':
        checkoutUrl = await buildBoldCheckout(creds, order, returnUrl)
        break

      default:
        return NextResponse.json({ error: `Gateway no implementado: ${gateway}` }, { status: 400 })
    }

    if (!checkoutUrl) {
      return NextResponse.json(
        { error: 'No se pudo generar la URL de pago. Verifica las credenciales de la pasarela.' },
        { status: 500 }
      )
    }

    // Bold en ventana encima de la tienda (`renderMode=embedded`, developers.bold.co › Integración
    // manual › 7), salvo que el ERP apague «Cobrar dentro de la tienda» (lib/payments/
    // boldVentanaServidor.ts; organización del pedido, ya validada contra el host). Solo agrega ese
    // parámetro a la URL: no toca el monto, la referencia, la firma ni las llaves.
    if (resolvedGateway === 'bold_link') {
      checkoutUrl = await urlBoldSegunTienda(supabase, Number(order.organization_id), checkoutUrl)
    } else {
      // Otra pasarela: la URL de siempre.
    }

    // Wompi en su Widget encima de la tienda (docs.wompi.co › Widget & Checkout Web), salvo que el ERP
    // apague «Cobrar dentro de la tienda». La URL del Web Checkout NO cambia (misma firma, referencia,
    // monto y URL de retorno): el navegador la traduce al Widget y, si no puede, redirige con ella.
    let ventanaWompi = false
    if (resolvedGateway === 'wompi_co') {
      ventanaWompi = await cobrarEnTiendaPasarela(supabase, Number(order.organization_id), CODIGOS_METODO_WOMPI)
    } else {
      // Otra pasarela: sin la marca (redirige o abre su propia ventana, como hasta hoy).
    }

    // Bold: el documento NO va en la URL de /checkout/bold (es una URL de la tienda). Viaja aparte,
    // en la respuesta, y el navegador lo pone en la configuración del botón de Bold.
    let boldCustomerData: string | null = null
    if (resolvedGateway === 'bold_link' && pagador) {
      boldCustomerData = customerDataBoldConDocumento(new URL(checkoutUrl, 'https://tienda.invalid').searchParams.get('customerData'), pagador)
    } else {
      // Otra pasarela, o sin documento: la respuesta de siempre.
    }

    // 4b. «Enlace de pago creado» en el historial de intentos del pedido (ninguna pasarela lo
    //     avisa). Pedido web y anticipo de contraentrega, de la organización ya validada contra el
    //     host; nunca bloquea el cobro.
    if (esPedidoWeb || isAnticipo) {
      await registrarIntentoPago(
        supabase,
        { organizationId: Number(order.organization_id), webOrderId: order.id, concepto: isAnticipo ? 'advance' : 'order' },
        intentoEnlaceCreado(resolvedGateway, order.total, order.currency ?? null)
      )
    } else {
      // Reservas, mesas, facturas, pases y boletos: sin historial de intentos.
    }

    // 5. Actualizar orden/reservación/membresía/ticket/pase con el gateway seleccionado
    if (isDepositoMesa) {
      // Depósito de mesa: la referencia y la pasarela ya quedaron en la reserva
      // (`fn_reserva_mesa_crear_web`). No se escribe nada aquí.
    } else if (isAbonoMesa) {
      // Abono de la mesa: la referencia, el monto y la pasarela ya quedaron en
      // table_online_payments (`fn_mesa_abono_iniciar`). No se escribe nada aquí.
    } else if (isAnticipo) {
      // Anticipo: solo la pasarela elegida. El pedido sigue en efectivo (`payment_method` no se
      // toca): no pasa a ser de pasarela y el resto se cobra en la puerta.
      await (supabase as any)
        .from('web_orders')
        .update({ advance_gateway: pasarelaAnticipo, updated_at: new Date().toISOString() })
        .eq('id', order.id)
        .eq('organization_id', order.organization_id)
        .eq('advance_status', 'pending')
    } else if (isParkingPass) {
      await (supabase as any)
        .from('parking_passes')
        .update({
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
    } else if (isTripTicket) {
      await (supabase as any)
        .from('trip_tickets')
        .update({
          metadata: {
            ...(order.metadata || {}),
            payment_gateway: gateway,
            payment_reference: order.order_number,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
    } else if (isReservation) {
      const currentMetadata = (await (supabase as any)
        .from('reservations')
        .select('metadata')
        .eq('id', order.id)
        .single())?.data?.metadata || {}

      await (supabase as any)
        .from('reservations')
        .update({
          metadata: {
            ...currentMetadata,
            payment_gateway: gateway,
            payment_reference: order.order_number,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
    } else {
      await (supabase as any)
        .from('web_orders')
        .update({
          payment_method: gateway,
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
    }

    const resolvedSource = isDepositoMesa ? FUENTE_COBRO_DEPOSITO : isAbonoMesa ? FUENTE_COBRO_MESA : isAnticipo ? FUENTE_COBRO_ANTICIPO : isParkingPass ? 'parking_pass' : isTripTicket ? 'trip_ticket' : isMembership ? 'membership' : isReservation ? 'reservation' : 'web_order'

    return NextResponse.json({
      success: true,
      gateway,
      checkoutUrl,
      orderNumber: order.order_number,
      source: resolvedSource,
      sourceId: isDepositoMesa || isAbonoMesa || isAnticipo ? sourceId : isParkingPass ? sourceId : isTripTicket ? sourceId : isMembership ? sourceId : isReservation ? sourceId : order.id,
      ...(boldCustomerData ? { boldCustomerData } : {}),
      ...(ventanaWompi ? { ventanaWompi: true } : {}),
    })
  } catch (error: any) {
    console.error('[Checkout Init] Error:', error)
    return NextResponse.json(
      { error: 'Error interno al iniciar el pago' },
      { status: 500 }
    )
  }
}
