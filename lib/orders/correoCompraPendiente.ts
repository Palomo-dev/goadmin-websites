/**
 * Correo «Tu compra quedó pendiente» de un pedido del sitio que se venció sin pagar (Figma
 * «Analítica en vivo y recuperación de compras», 3336:98648, aprobado por el dueño el 2026-11-30).
 *
 * - Con la plantilla única y la marca de la tienda (`recordatoriosComprador` + `plantillaComprador`,
 *   copias del ERP). Botón «Retomar mi pedido» → `/retomar/<id>` en el dominio de la tienda, que
 *   rearma el carrito con los precios de hoy y omite lo agotado.
 * - Los productos del correo son los MISMOS que arma ese enlace (`cargarRetoma`): precio de hoy,
 *   «quedan N» solo con existencias reales bajas. Si todo se agotó o ya no está, no se envía.
 * - C1 solo si un producto tiene una promoción o un precio con fin real y futuro
 *   (`promocionesConFin`): fecha y hora en la zona de la tienda y cuánto falta, calculado ahora.
 *   Si no, C2 neutro. Nunca urgencia inventada (Ley 1480).
 * - Enlace de baja de recordatorios de la tienda y `List-Unsubscribe` (un clic).
 *
 * Nunca lanza: un fallo del correo no puede tumbar el cron. `reintentar` pide quitar el sello (solo
 * el primero). `omitido` lo deja: ese pedido no se vuelve a evaluar.
 *
 * `segundo` (24 h después del primero, apagado por defecto): la fila `compra_pendiente_2` ya está
 * reclamada en `web_order_email_log` (única por pedido) y aquí solo se cierra.
 */

import { createAdminClient } from '@/lib/supabase/server'
import { cargarMarcaPedido } from '@/lib/email/cargarMarcaPedido'
import { sobreCorreoPedido } from '@/lib/email/marcaCorreoPedido'
import { renderizarCorreoComprador } from '@/lib/email/plantillaComprador'
import { correoCompraPendiente, normalizarRecordatorios, promocionQueTerminaPrimero, type LineaRecordatorio } from '@/lib/email/recordatoriosComprador'
import { cerrarCorreoPedido, registrarCorreoPedido, type EstadoCorreoPedido } from '@/lib/email/registrarCorreoPedido'
import { correoRespaldoTiendas } from '@/lib/email/remitenteRespaldo'
import { enviarPorResend } from '@/lib/resenas/correoPedirResena'
import { esCancelacionManual } from '@/lib/orders/compraPendiente'
import { cargarRetoma } from '@/lib/orders/cargarRetoma'
import { claveResend } from '@/lib/orders/claveResend'
import { origenSitio } from '@/lib/orders/cargarOrigenSitio'
import { enlaceBajaRecordatorios } from '@/lib/orders/firmaRecordatorio'
import { urlFotoEnCorreo } from '@/lib/orders/imagenProducto'
import { promocionesConFin } from '@/lib/orders/promocionRecordatorio'
import { rutaRetomar } from '@/lib/orders/tokenSeguimiento'
import { ZONA_POR_DEFECTO } from '@/lib/restaurant/horario'

export type ResultadoEnvioPendiente =
  | { accion: 'enviado' }
  | { accion: 'omitido' }
  | { accion: 'reintentar' }

export async function enviarCorreoCompraPendiente(
  webOrderId: string,
  opciones: { segundo?: { reclamoId: string } } = {},
): Promise<ResultadoEnvioPendiente> {
  const segundo = opciones.segundo ?? null
  try {
    const supabase = createAdminClient()
    if (!supabase) {
      console.error('[CorreoPendiente] Falta SUPABASE_SERVICE_ROLE_KEY', { webOrderId })
      return { accion: 'reintentar' }
    }
    const sb = supabase as any
    const apiKey = await claveResend(sb)
    if (!apiKey) {
      console.error('[CorreoPendiente] Falta la clave de envío', { webOrderId })
      return { accion: 'reintentar' }
    }
    const { data: pedido, error } = await sb
      .from('web_orders')
      .select('id, order_number, organization_id, branch_id, status, payment_status, cancelled_by, cancellation_reason, customer_email, customer_name')
      .eq('id', webOrderId)
      .maybeSingle()
    if (error || !pedido?.customer_email) {
      if (error) console.error('[CorreoPendiente] No se pudo leer el pedido', { webOrderId, error: error.message })
      return { accion: 'reintentar' }
    }
    const organizationId = Number(pedido.organization_id)
    const email = String(pedido.customer_email)

    /** Deja constancia: el primero inserta su fila; el segundo cierra la que ya reclamó. */
    const cerrar = async (estado: EstadoCorreoPedido, resendId: string | null, motivo: string | null) => {
      if (segundo) {
        await cerrarCorreoPedido(sb, segundo.reclamoId, { estado, resendId, error: motivo })
      } else {
        await registrarCorreoPedido(sb, { webOrderId, organizationId, email, tipo: 'compra_pendiente', resendId, estado, error: motivo })
      }
    }
    const omitir = async (motivo: string): Promise<ResultadoEnvioPendiente> => {
      await cerrar('omitido', null, motivo)
      return { accion: 'omitido' }
    }

    if (pedido.payment_status === 'paid') return omitir('ya pagado')
    if (esCancelacionManual({
      status: String(pedido.status || ''),
      cancelledBy: pedido.cancelled_by ?? null,
      cancellationReason: pedido.cancellation_reason ?? null,
    })) return omitir('cancelacion manual')

    // Lo mismo que arma el botón: precios de hoy, sin lo agotado.
    const retoma = await cargarRetoma(organizationId, webOrderId)
    if (retoma.tipo === 'pagado') return omitir('ya pagado')
    if (retoma.tipo === 'en_curso' || retoma.tipo === 'no_encontrado') return omitir(retoma.tipo === 'en_curso' ? 'en curso' : 'no encontrado')
    if (retoma.tipo === 'error') {
      if (segundo) await cerrar('error', null, 'no se pudo armar el carrito')
      return { accion: 'reintentar' }
    }
    if (retoma.lineas.length === 0) return omitir('agotado')

    const [{ data: org }, { data: sede }, { data: ajustes }, origen] = await Promise.all([
      sb.from('organizations').select('name, timezone').eq('id', organizationId).maybeSingle(),
      pedido.branch_id
        ? sb.from('branches').select('timezone').eq('id', pedido.branch_id).eq('organization_id', organizationId).maybeSingle()
        : Promise.resolve({ data: null }),
      sb.from('web_order_notice_settings').select('reminders').eq('organization_id', organizationId).maybeSingle(),
      origenSitio(sb, organizationId),
    ])
    const ruta = rutaRetomar(organizationId, pedido.id)
    const baja = origen ? enlaceBajaRecordatorios(origen, organizationId, 'p', pedido.id) : null
    if (!origen || !ruta || !baja) {
      console.error('[CorreoPendiente] Sin sitio o sin firma para los enlaces', { webOrderId })
      if (segundo) await cerrar('error', null, 'sin sitio o sin firma')
      return { accion: 'reintentar' }
    }
    const zona: string = sede?.timezone || org?.timezone || ZONA_POR_DEFECTO
    const ahora = new Date()
    const candidatas = await promocionesConFin(
      sb,
      organizationId,
      retoma.lineas.map((l) => ({ productId: l.productId, nombre: l.name })),
      retoma.branchId ?? retoma.sedeCarta,
      zona,
      ahora,
    )
    const promocion = promocionQueTerminaPrimero(candidatas, ahora)
    const etiquetas = new Map(
      candidatas.filter((c) => Date.parse(c.fin) > ahora.getTime()).map((c) => [c.productId, c.etiqueta]),
    )
    const lineas: LineaRecordatorio[] = retoma.lineas.map((l) => ({
      nombre: l.name,
      variante: l.variantAttributes ? Object.values(l.variantAttributes).filter(Boolean).join(' · ') || null : null,
      cantidad: l.quantity,
      // `unitPrice` ya es base + extras de los modificadores (`resolverLineasPedido`).
      unitario: l.unitPrice,
      foto: urlFotoEnCorreo(l.imageUrl ?? null, origen),
      existencias: retoma.existencias[l.productId] ?? null,
      promocion: etiquetas.get(l.productId) ?? null,
    }))

    const marca = await cargarMarcaPedido(sb, organizationId, pedido.branch_id ?? null)
    const nombreTienda = marca.nombre || org?.name || ''
    const sobre = sobreCorreoPedido({
      nombre: nombreTienda,
      correoTienda: marca.correo,
      logoUrl: marca.logoUrl,
      color: marca.color,
      dominios: marca.dominios,
      respaldo: correoRespaldoTiendas(nombreTienda),
    })
    const correo = renderizarCorreoComprador(correoCompraPendiente({
      marca: { nombre: nombreTienda, logoUrl: sobre.logoUrl, color: sobre.color, correo: sobre.correo, sitio: new URL(origen).host },
      nombreCliente: pedido.customer_name || null,
      numero: String(pedido.order_number || ''),
      lineas,
      promocion,
      zona,
      ahora,
      // `o=r`: el clic se cuenta para «Compras recuperadas» (Reportes).
      urlRetomar: `${origen}${ruta}&o=r`,
      urlBaja: baja,
      segundo: !!segundo,
      conSegundo: normalizarRecordatorios(ajustes?.reminders).compra_pendiente.segundo24h,
    }))
    const envio = await enviarPorResend(apiKey, sobre, email, correo, baja)
    await cerrar(envio.ok ? 'enviado' : 'error', envio.id, envio.ok ? null : 'no se pudo enviar')
    return envio.ok ? { accion: 'enviado' } : { accion: 'reintentar' }
  } catch (err) {
    console.error('[CorreoPendiente] Error enviando el correo', { webOrderId, err })
    return { accion: 'reintentar' }
  }
}
