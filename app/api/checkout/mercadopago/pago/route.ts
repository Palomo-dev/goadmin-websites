import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'
import { getOrder, organizacionDelPedido } from '@/lib/checkout/pedido-web'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { checkRateLimit, getClientIP } from '@/lib/rateLimit'
import { ESTADOS_SIN_ENTREGA } from '@/lib/orders/estados-pedido'
import { separarTelefonoWompi } from '@/lib/payments/telefonoWompi'
import { urlNotificacionMercadoPago } from '@/lib/payments/pasarelasTienda'
import { documentoParaPasarela } from '@/lib/payments/documentoPagador'
import { documentoPagadorDelPedido } from '@/lib/payments/documentoPagadorServidor'
import { registrarIntentoPago } from '@/lib/payments/intentosPago'
import { intentoDeMercadoPago, intentoEnlaceCreado } from '@/lib/payments/intentosPagoReglas'
import { configMercadoPagoEnTienda } from '@/lib/payments/mercadoPagoEnTiendaConfig'
import {
  MEDIOS_MERCADOPAGO,
  accionConPagoVivo,
  cuerpoPagoMercadoPago,
  desenlacePago,
  esMetodoMercadoPago,
  hayAprobado,
  llaveIdempotencia,
  montoVistoCoincide,
  origenTienda,
  pagoVivo,
  urlRetornoPedido,
  type MedioMercadoPago,
  type PagoCreado,
} from '@/lib/payments/mercadoPagoEnTienda'
import { buscarPagosMercadoPago, cancelarPagoMercadoPago, crearPagoMercadoPago } from '@/lib/payments/mercadoPagoEnTiendaServidor'
import { venceCodigoEfecty } from '@/lib/payments/apartadoCodigoPago'
import { apartarPedidoPorCodigo } from '@/lib/payments/apartadoCodigoPagoServidor'

export const dynamic = 'force-dynamic'

/**
 * POST /api/checkout/mercadopago/pago — Mercado Pago DENTRO de la página del checkout (Figma «16
 * Sitio web» 3345:100820; aprobado por el dueño el 2026-11-30, APAGADO por defecto).
 *
 * Cuerpo: `{ orderNumber, gateway, medio, intento, montoVisto, formData?, t? }`.
 *  - La organización es la del HOST; el pedido tiene que ser suyo (si no, 403 y se registra).
 *  - Solo pedidos web abiertos y sin pagar (las mismas reglas de /api/checkout/init); sin anticipo.
 *  - Solo con el interruptor «Cobrar dentro de la tienda» prendido y la llave pública y el access
 *    token de Mercado Pago (si no: 409 NO_EN_TIENDA y el navegador redirige como hoy).
 *  - El monto es el del PEDIDO. Si el comprador vio otro total: 409 MONTO_DISTINTO, sin cobrar.
 *  - Un solo intento vivo por pedido: aprobado → 409 YA_PAGADO; Efecty o banco abiertos → se
 *    reutiliza o se espera; un Efecty sin pagar se cancela si el comprador elige otro medio.
 *  - Idempotencia: `X-Idempotency-Key` = referencia del pedido + intento del navegador.
 *  - Efecty pendiente: el pedido queda apartado hasta el vencimiento de su código + 1 h
 *    (`apartarPedidoPorCodigo`); si se cancela por otro medio, vuelve al plazo normal.
 *
 * NO marca el pedido como pagado: eso sigue saliendo del webhook (`/api/webhooks/mercadopago`) y de
 * la consulta de /checkout/resultado, como con la redirección. Aquí solo se registra el intento
 * (historial y correo «Tu pago no se aprobó») y el método elegido, como hace init.
 */
export async function POST(request: NextRequest) {
  const supabase = createAdminClient() || createPublicClient()
  try {
    const ip = getClientIP(request)
    if (!checkRateLimit(`mp-en-tienda:ip:${ip}`, 30, 10 * 60 * 1000).allowed) {
      return NextResponse.json({ error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', codigo: 'LIMITE' }, { status: 429 })
    }

    const cuerpo = await request.json().catch(() => null)
    const orderNumber = typeof cuerpo?.orderNumber === 'string' ? cuerpo.orderNumber.trim() : ''
    const gateway = typeof cuerpo?.gateway === 'string' ? cuerpo.gateway : ''
    const medio = (MEDIOS_MERCADOPAGO as readonly string[]).includes(cuerpo?.medio) ? (cuerpo.medio as MedioMercadoPago) : null
    const llave = llaveIdempotencia(orderNumber, cuerpo?.intento)
    if (!orderNumber || !medio || !llave || !esMetodoMercadoPago(gateway)) {
      return NextResponse.json({ error: 'Faltan datos del pago.', codigo: 'DATOS_INCOMPLETOS' }, { status: 400 })
    }

    // 1. Organización del host y pedido suyo.
    const hostOrgId = await getOrgIdDelHost()
    if (hostOrgId === null) {
      // Sin tienda resuelta (localhost): sin cobro en la página; la redirección de siempre.
      return NextResponse.json({ error: 'Pago dentro de la tienda no disponible.', codigo: 'NO_EN_TIENDA' }, { status: 409 })
    }
    if (!checkRateLimit(`mp-en-tienda:pedido:${hostOrgId}:${orderNumber}`, 12, 10 * 60 * 1000).allowed) {
      return NextResponse.json({ error: 'Demasiados intentos con este pedido. Espera unos minutos.', codigo: 'LIMITE' }, { status: 429 })
    }
    const order = await getOrder(supabase, orderNumber, hostOrgId)
    if (!order) {
      const orgDelPedido = await organizacionDelPedido(supabase, orderNumber)
      if (orgDelPedido !== null && orgDelPedido !== hostOrgId) {
        console.warn('[MP en tienda] Pedido de otra organización: rechazado', { hostOrgId, orgDelPedido })
        return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 403 })
      }
      return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
    }
    const organizationId = Number(order.organization_id)

    // 2. Pedido cobrable (mismas reglas que /api/checkout/init) y sin anticipo de contraentrega.
    if (order.payment_status === 'paid') {
      return NextResponse.json({ error: 'Este pedido ya fue pagado.', codigo: 'YA_PAGADO' }, { status: 409 })
    }
    if (ESTADOS_SIN_ENTREGA.has(String(order.status || ''))) {
      return NextResponse.json({ error: 'Este pedido ya no se puede pagar. Retoma tu compra para hacer un pedido nuevo.', codigo: 'PEDIDO_CERRADO' }, { status: 409 })
    }
    if (order.payment_status === 'partial') {
      return NextResponse.json({ error: 'Ya pagaste el anticipo de este pedido: el resto lo pagas al recibirlo.', codigo: 'ANTICIPO_PAGADO' }, { status: 409 })
    }
    const { data: extra } = await (supabase as any)
      .from('web_orders')
      .select('advance_status')
      .eq('id', order.id)
      .eq('organization_id', organizationId)
      .maybeSingle()
    if (extra?.advance_status === 'pending') {
      // Anticipo de contraentrega: se cobra como hoy (redirección).
      return NextResponse.json({ error: 'Pago dentro de la tienda no disponible.', codigo: 'NO_EN_TIENDA' }, { status: 409 })
    }

    // 3. Interruptor y credenciales de la organización del pedido.
    const config = await configMercadoPagoEnTienda(supabase, organizationId)
    if (!config) {
      return NextResponse.json({ error: 'Pago dentro de la tienda no disponible.', codigo: 'NO_EN_TIENDA' }, { status: 409 })
    }

    // 4. El total que vio el comprador tiene que ser el del pedido (se cobra el del pedido).
    if (!montoVistoCoincide(cuerpo?.montoVisto, order.total)) {
      return NextResponse.json(
        { error: 'El total de tu pedido cambió. Revísalo y vuelve a pagar.', codigo: 'MONTO_DISTINTO', total: Number(order.total) },
        { status: 409 }
      )
    }

    // 5. Un solo intento vivo por pedido.
    const ahora = Date.now()
    const previos = await buscarPagosMercadoPago(config.accessToken, order.order_number)
    if (previos === null) {
      return NextResponse.json({ error: 'No pudimos conectar con Mercado Pago. Intenta de nuevo.', codigo: 'SIN_CONEXION' }, { status: 502 })
    }
    if (hayAprobado(previos, order.order_number)) {
      return NextResponse.json({ error: 'Este pedido ya fue pagado.', codigo: 'YA_PAGADO' }, { status: 409 })
    }
    const accion = accionConPagoVivo(pagoVivo(previos, order.order_number, ahora), medio)
    let pago: PagoCreado | null = null
    if (accion.tipo === 'reutilizar') {
      pago = accion.pago
    } else if (accion.tipo === 'esperar') {
      const enBanco = accion.pago.payment_method_id === 'pse' || accion.pago.payment_method_id === 'boton_bancolombia'
      return NextResponse.json(
        {
          error: enBanco
            ? 'Tienes un pago con tu banco sin terminar. Termínalo en la página del banco o espera unos minutos a que venza para intentar de nuevo.'
            : 'Tu pago anterior está en revisión. Te avisamos por correo en cuanto Mercado Pago lo confirme.',
          codigo: 'PAGO_EN_CURSO',
        },
        { status: 409 }
      )
    } else if (accion.tipo === 'cancelar_y_crear') {
      const cancelado = await cancelarPagoMercadoPago(config.accessToken, String(accion.pago.id ?? ''))
      if (!cancelado) {
        return NextResponse.json(
          { error: 'Ya tienes un código de Efecty para este pedido. Págalo en Efecty o espera a que venza para pagar con otro medio.', codigo: 'PAGO_EN_CURSO' },
          { status: 409 }
        )
      }
      // El Efecty se canceló: el pedido vuelve al plazo normal (contado desde ahora si ya pasó).
      await apartarPedidoPorCodigo(supabase, order, null)
    } else {
      // Ninguno vivo: se crea.
    }

    // 6. Crear el pago (monto del pedido).
    if (!pago) {
      const host = request.headers.get('x-forwarded-host') || request.headers.get('host')
      const documento = documentoParaPasarela('mp_checkout', await documentoPagadorDelPedido(supabase, order, typeof cuerpo?.t === 'string' ? cuerpo.t : undefined))
      const armado = cuerpoPagoMercadoPago({
        medio,
        formData: cuerpo?.formData,
        pedido: {
          order_number: order.order_number,
          total: order.total,
          customer_email: order.customer_email,
          customer_name: order.customer_name,
          telefono: separarTelefonoWompi(order.customer_phone),
          direccion: typeof order.delivery_address === 'object' ? order.delivery_address : null,
        },
        documento,
        notificationUrl: urlNotificacionMercadoPago(host, organizationId),
        callbackUrl: urlRetornoPedido(origenTienda(host), order.order_number),
        ip,
      })
      if (!armado.ok) {
        return NextResponse.json(
          armado.codigo === 'MONTO_FUERA_DE_RANGO'
            ? { error: 'Bancolombia acepta pagos entre $ 1.000 y $ 30.000.000. Elige otro medio.', codigo: armado.codigo }
            : { error: 'Faltan datos del pago. Revisa el formulario.', codigo: armado.codigo },
          { status: 400 }
        )
      }
      await registrarIntentoPago(supabase, { organizationId, webOrderId: order.id, concepto: 'order' }, intentoEnlaceCreado('mp_checkout', order.total, order.currency ?? null))
      const creado = await crearPagoMercadoPago(config.accessToken, armado.cuerpo, llave)
      if (!creado.ok) {
        // Mercado Pago no aceptó el pago dentro de la página (p. ej. PSE sin dirección): la
        // redirección de siempre, donde Mercado Pago pide lo que falte.
        return NextResponse.json({ error: 'Te llevamos a Mercado Pago para terminar el pago.', codigo: 'REDIRIGIR' }, { status: 409 })
      }
      pago = creado.pago
    }

    // 7. Historial del intento (aprobado, pendiente o rechazado; la base no lo duplica con el del
    //    webhook) y el método elegido, como /api/checkout/init. El pedido NO se marca pagado aquí.
    await registrarIntentoPago(supabase, { organizationId, webOrderId: order.id, concepto: 'order' }, intentoDeMercadoPago(pago))
    await (supabase as any)
      .from('web_orders')
      .update({ payment_method: gateway, updated_at: new Date().toISOString() })
      .eq('id', order.id)
      .eq('organization_id', organizationId)
      .neq('payment_status', 'paid')

    // 8. Efecty sin pagar: el pedido dura lo mismo que su código y mantiene el stock apartado
    //    (decisión del dueño 2026-11-30, opción B). La base suma 1 h de margen.
    const venceCodigo = venceCodigoEfecty(pago, Date.now())
    if (venceCodigo) await apartarPedidoPorCodigo(supabase, order, venceCodigo)

    const desenlace = desenlacePago(pago)
    return NextResponse.json({
      ok: true,
      orderNumber: order.order_number,
      desenlace: desenlace.tipo,
      ...(desenlace.tipo === 'banco' ? { url: desenlace.url } : {}),
      ...(desenlace.tipo === 'rechazado' ? { detalle: desenlace.detalle } : {}),
    })
  } catch (error) {
    console.error('[MP en tienda] Error:', error instanceof Error ? error.message : 'desconocido')
    return NextResponse.json({ error: 'Error interno al procesar el pago.' }, { status: 500 })
  }
}
