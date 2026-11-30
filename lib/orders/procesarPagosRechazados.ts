/**
 * Corrida del correo «Tu pago no se aprobó — puedes intentarlo de nuevo» (2026-11-30). La llama el
 * mismo cron que «Termina tu pago» (`/api/cron/recordatorio-pago`, pg_cron cada 5 minutos): sin cola
 * nueva. Reglas puras en `lib/orders/pagoRechazado.ts`.
 *
 * 1. Una consulta: los rechazos de pasarela (`web_order_payment_attempts`, evento `declined`) de hace
 *    10 minutos a 6 horas → pedidos distintos.
 * 2. Por pedido (tope 20 por corrida): el pedido (de su organización, del sitio), TODOS sus intentos y
 *    los correos `pago_rechazado` previos de `web_order_email_log`; `decidirCorreoRechazo`.
 * 3. Reclama la fila del registro ANTES de enviar y comprueba que ganó (la más antigua desde el
 *    rechazo): dos corridas a la vez no mandan dos correos. Envía con la marca de la tienda y cierra.
 *
 * Si la base aún no admite el tipo (CHECK, 23514) se corta sin enviar. Nunca lanza por un pedido.
 */

import { cargarMarcaPedido } from '@/lib/email/cargarMarcaPedido'
import { cerrarCorreoPedido, reclamarCorreoPedido } from '@/lib/email/registrarCorreoPedido'
import { sendOrderConfirmationEmail } from '@/lib/email/send-order-confirmation'
import { origenSitio } from '@/lib/orders/cargarOrigenSitio'
import { apartadoHasta } from '@/lib/orders/consultaPedido'
import { lineasConFoto } from '@/lib/orders/fotosLinea'
import {
  ESPERA_RECHAZO_MS,
  MAX_RECHAZOS_CORRIDA,
  TIPO_PAGO_RECHAZADO,
  VENTANA_RECHAZO_MS,
  decidirCorreoRechazo,
  motivoDelRechazo,
  nombrePasarela,
  type IntentoPago,
} from '@/lib/orders/pagoRechazado'
import { rutaSeguimiento } from '@/lib/orders/tokenSeguimiento'
import { ZONA_POR_DEFECTO } from '@/lib/restaurant/horario'
import { diaPedido, fechaHoraPedido, horaPedido } from '@/lib/restaurant/ventanaPedido'

export interface ResultadoPagosRechazados {
  revisados: number
  enviados: number
  omitidos: number
  errores: number
  motivo?: 'tipo_no_admitido'
}

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const COLUMNAS_PEDIDO =
  'id, order_number, organization_id, branch_id, source, status, payment_status, payment_method, stock_released_at, customer_email, customer_name, subtotal, tax_total, delivery_fee, discount_total, tip_amount, total, coupon_code, created_at, advance_amount, advance_status, advance_due_at, web_order_items ( product_id, product_name, quantity, unit_price, total )'

export async function procesarPagosRechazados(supabase: object, apiKey: string, ahora: Date = new Date()): Promise<ResultadoPagosRechazados> {
  const sb = supabase as any
  const r: ResultadoPagosRechazados = { revisados: 0, enviados: 0, omitidos: 0, errores: 0 }
  const desde = new Date(ahora.getTime() - VENTANA_RECHAZO_MS).toISOString()
  const hasta = new Date(ahora.getTime() - ESPERA_RECHAZO_MS).toISOString()
  const { data: rechazos, error } = await sb
    .from('web_order_payment_attempts')
    .select('web_order_id, organization_id')
    .eq('event', 'declined')
    .gte('created_at', desde)
    .lte('created_at', hasta)
    .order('created_at', { ascending: false })
    .limit(300)
  if (error) {
    console.error('[pago-rechazado] No se pudieron leer los rechazos', { error: error.message })
    return { ...r, errores: 1 }
  }
  const pedidos = new Map<string, number>()
  for (const f of (rechazos ?? []) as { web_order_id: string; organization_id: number }[]) {
    if (f.web_order_id && !pedidos.has(f.web_order_id)) pedidos.set(f.web_order_id, Number(f.organization_id))
  }

  for (const [webOrderId, organizationId] of Array.from(pedidos).slice(0, MAX_RECHAZOS_CORRIDA)) {
    r.revisados += 1
    try {
      const [{ data: pedido }, { data: intentosFilas }, { data: previosFilas }] = await Promise.all([
        sb.from('web_orders').select(COLUMNAS_PEDIDO).eq('id', webOrderId).eq('organization_id', organizationId).maybeSingle(),
        sb.from('web_order_payment_attempts').select('event, concept, gateway, reason, created_at').eq('web_order_id', webOrderId).eq('organization_id', organizationId),
        sb.from('web_order_email_log').select('id, created_at, estado, error').eq('web_order_id', webOrderId).eq('tipo', TIPO_PAGO_RECHAZADO),
      ])
      if (!pedido || pedido.source !== 'website') {
        r.omitidos += 1
        continue
      }
      const intentos: IntentoPago[] = ((intentosFilas ?? []) as any[]).map((i) => ({
        evento: String(i.event || ''),
        concepto: String(i.concept || 'order'),
        pasarela: i.gateway ?? null,
        motivo: i.reason ?? null,
        creadoEn: String(i.created_at || ''),
      }))
      const decision = decidirCorreoRechazo(
        {
          status: pedido.status ?? null,
          paymentStatus: pedido.payment_status ?? null,
          stockReleasedAt: pedido.stock_released_at ?? null,
          anticipoEstado: pedido.advance_status ?? null,
          email: pedido.customer_email ?? null,
        },
        intentos,
        ((previosFilas ?? []) as any[]).map((p) => ({ createdAt: String(p.created_at || ''), estado: String(p.estado || ''), error: p.error ?? null })),
        ahora,
      )
      if (!decision.enviar) {
        r.omitidos += 1
        continue
      }

      const reclamo = await reclamarCorreoPedido(sb, { webOrderId, organizationId, email: pedido.customer_email, tipo: TIPO_PAGO_RECHAZADO })
      if (!reclamo.ok) {
        if (reclamo.codigo === '23514') {
          console.error('[pago-rechazado] La base aún no admite el tipo pago_rechazado: no se envía nada')
          return { ...r, motivo: 'tipo_no_admitido' }
        }
        r.errores += 1
        continue
      }
      // ¿Ganó el reclamo? La fila más antigua desde el rechazo es la que envía.
      const { data: filas } = await sb
        .from('web_order_email_log')
        .select('id, created_at')
        .eq('web_order_id', webOrderId)
        .eq('tipo', TIPO_PAGO_RECHAZADO)
        .gte('created_at', decision.rechazo.creadoEn)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(1)
      if (!Array.isArray(filas) || String(filas[0]?.id) !== reclamo.id) {
        await cerrarCorreoPedido(sb, reclamo.id, { estado: 'omitido', resendId: null, error: 'duplicado' })
        r.omitidos += 1
        continue
      }

      const [{ data: org }, { data: sede }, origen] = await Promise.all([
        sb.from('organizations').select('name, type_id, timezone').eq('id', organizationId).maybeSingle(),
        pedido.branch_id
          ? sb.from('branches').select('timezone').eq('id', pedido.branch_id).eq('organization_id', organizationId).maybeSingle()
          : Promise.resolve({ data: null }),
        origenSitio(sb, organizationId),
      ])
      if (!origen) {
        await cerrarCorreoPedido(sb, reclamo.id, { estado: 'error', resendId: null, error: 'sin dominio del sitio' })
        r.errores += 1
        continue
      }
      // Hasta cuándo se guarda el pedido: la hora REAL (anticipo: su hora límite; si no, el plazo de
      // la pasarela desde que se creó). Sin dato, el correo no promete ninguna.
      const anticipo = decision.rechazo.concepto === 'advance'
      let vence: string | null = anticipo ? pedido.advance_due_at ?? null : null
      if (!anticipo) {
        const { data: plazo } = await sb.rpc('fn_web_order_plazo_minutos', { p_organization_id: organizationId, p_payment_method: pedido.payment_method ?? '', p_por_defecto: 30 })
        vence = apartadoHasta(pedido.created_at, typeof plazo === 'number' ? plazo : null)
      }
      const zona: string = sede?.timezone || org?.timezone || ZONA_POR_DEFECTO
      const venceVigente = vence && Date.parse(vence) > ahora.getTime() ? vence : null
      const mismoDia = venceVigente ? diaPedido(venceVigente, zona) === 'Hoy' : true
      const marca = await cargarMarcaPedido(sb, organizationId, pedido.branch_id ?? null)

      const envio = await sendOrderConfirmationEmail({
        orderNumber: pedido.order_number,
        customerEmail: pedido.customer_email,
        customerName: pedido.customer_name || '',
        items: await lineasConFoto(sb, organizationId, origen, pedido.web_order_items || []),
        subtotal: num(pedido.subtotal),
        tax: num(pedido.tax_total),
        shipping: num(pedido.delivery_fee),
        tip: num(pedido.tip_amount),
        discount: num(pedido.discount_total),
        ...(pedido.coupon_code ? { couponCode: pedido.coupon_code } : {}),
        total: num(pedido.total),
        organizationName: marca.nombre || org?.name || '',
        marca,
        trackingUrl: `${origen}${rutaSeguimiento(organizationId, pedido)}`,
        paymentStatus: 'pending',
        esRestaurante: Number(org?.type_id) === 1,
        pagoRechazado: {
          pasarela: nombrePasarela(decision.rechazo.pasarela),
          motivo: motivoDelRechazo(decision.rechazo.motivo),
          hasta: venceVigente ? (mismoDia ? horaPedido(venceVigente, zona) : fechaHoraPedido(venceVigente, zona)) : null,
          mismoDia,
          ...(anticipo ? { anticipo: num(pedido.advance_amount) } : {}),
        },
      }, { apiKey })
      await cerrarCorreoPedido(sb, reclamo.id, { estado: envio.ok ? 'enviado' : 'error', resendId: envio.id, error: envio.ok ? null : 'no se pudo enviar' })
      if (envio.ok) r.enviados += 1
      else r.errores += 1
    } catch (err) {
      r.errores += 1
      console.error('[pago-rechazado] Falló un pedido', { webOrderId, err: err instanceof Error ? err.message : String(err) })
    }
  }
  return r
}
