/**
 * Envía email de confirmación de orden al cliente.
 * Usa Resend (https://resend.com) vía fetch directo — no requiere npm package.
 * Si RESEND_API_KEY no está configurada, no hace nada (silent no-op).
 *
 * Plantilla única (2026-11-25, Figma «Correos al comprador — arreglo» C1 y C2): el correo se arma
 * con `plantillaComprador` (copia idéntica del ERP): cabecera de la tienda, línea de tiempo, bloque
 * de pago, productos sin columnas en celular y la versión de texto de los mismos bloques.
 *
 * Con `marca` (el correo de pago confirmado) el mensaje lleva el logo, el color
 * y el nombre de la tienda. El From es el correo de la tienda solo si su dominio
 * ya está autenticado; si no, Reply-To apunta a ese correo y el envío sale por
 * la dirección de respaldo (lib/email/remitenteRespaldo.ts), siempre con el
 * nombre de la tienda.
 */

import { sobreCorreoPedido, type MarcaCorreoPedido, type SobreCorreoPedido } from '@/lib/email/marcaCorreoPedido'
import { correoRespaldoTiendas, remitenteTienda } from '@/lib/email/remitenteRespaldo'
import { correoCompraPendiente } from '@/lib/email/recordatoriosComprador'
import {
  textosCorreoRecibido,
  textosCorreoRecordatorioPago,
  type FaltaAnticipo,
} from '@/lib/email/textosCorreoPedido'
import {
  filasTotales,
  formatoPesos,
  fraseGiro,
  pasosPedido,
  renderizarCorreoComprador,
  type BloqueCorreo,
  type MarcaComprador,
  type TipoEntregaCorreo,
} from '@/lib/email/plantillaComprador'

export interface OrderEmailData {
  orderNumber: string
  customerEmail: string
  customerName: string
  items: { name: string; quantity: number; unitPrice: number; total: number; imageUrl?: string | null }[]
  subtotal: number
  tax: number
  shipping: number
  /** Propina. Entra en el total guardado; si falta, se trata como cero. */
  tip?: number
  /** Descuento total (cupón + promociones). */
  discount?: number
  promotions?: { name: string; discount: number }[]
  couponCode?: string
  couponDiscount?: number
  total: number
  organizationName: string
  trackingUrl: string
  /**
   * `pending`: el pedido se recibió y el pago está pendiente (efectivo, contraentrega, transferencia)
   * → «Recibimos tu pedido». `paid`: lo envía el webhook de la pasarela al confirmarse el pago →
   * «Pago confirmado». Sin valor se trata como `pending`: nunca se anuncia «confirmado» antes de
   * que nadie lo confirme.
   */
  paymentStatus?: 'pending' | 'paid'
  /**
   * Compra que no se pagó (cancelada o expirada). El cron ya no pasa por aquí: usa
   * `lib/orders/correoCompraPendiente.ts` con precios de hoy, promoción real y baja. Este camino arma
   * el MISMO correo (`correoCompraPendiente`, versión sin promoción) con los datos del pedido.
   */
  compraPendiente?: boolean
  /**
   * «Termina tu pago»: pedido por pasarela que sigue sin pagar y aún no vence. Mismo sobre; el
   * botón dice «Pagar ahora» y abre la página del pedido con su token. `hasta` ya viene
   * formateado en la zona de la sede. Con `anticipo` (contraentrega con el anticipo pendiente):
   * el valor del anticipo en vez del total y el botón «Pagar anticipo».
   */
  recordatorioPago?: { hasta: string; mismoDia: boolean; anticipo?: number | null } | null
  /**
   * «Tu pago no se aprobó — puedes intentarlo de nuevo» (2026-11-30): la pasarela rechazó el pago o
   * el anticipo. `pasarela` y `motivo` solo si la pasarela los envió (nunca inventados); `hasta`,
   * la hora real hasta la que se guarda el pedido, ya formateada en la zona de la sede.
   */
  pagoRechazado?: { pasarela: string | null; motivo: string | null; hasta: string | null; mismoDia: boolean; anticipo?: number | null } | null
  /** `organizations.type_id = 1`. Sin valor, el «Recibimos tu pedido» no habla de restaurante. */
  esRestaurante?: boolean
  /** Pago por pasarela aún sin completar: «Recibimos tu pedido» dice que falta el pago. */
  faltaPagoEnLinea?: boolean
  /**
   * Contraentrega con el anticipo aún sin pagar: «Recibimos tu pedido» dice «Falta el anticipo de
   * $ X para confirmarlo», la hora límite y el botón «Pagar anticipo». Sin él, como siempre.
   */
  faltaAnticipo?: FaltaAnticipo | null
  /** «🛵 Domicilio», «🏪 Recoger en el local», «🍽️ Comer aquí · Mesa 4». */
  tipoEntrega?: string | null
  /** Hora programada ya formateada en la zona de la sede («Hoy · 7:30 p. m.»). */
  programadoPara?: string | null
  /** Marca de la tienda. Sin ella el correo sale como antes: remitente de la plataforma y azul fijo. */
  marca?: MarcaCorreoPedido | null
  /**
   * Contraentrega con condiciones (Figma 3019:76125 › 13): bloque «Pagaste hoy / Pagas al recibir» y
   * asunto «… · pagas $ X al recibir». Sin él (o sin condiciones en la tienda), el correo de siempre.
   */
  contraentrega?: {
    anticipoPagado: number
    pasarela: string | null
    alRecibir: number
    medios: string
    /** El anticipo fue el envío: «Pagaste hoy (el envío)», «Envío (pagado)». */
    delEnvio?: boolean
  } | null
}

export interface ResultadoEnvioCorreo {
  ok: boolean
  id: string | null
}

export async function sendOrderConfirmationEmail(
  data: OrderEmailData,
  opciones?: { apiKey?: string | null },
): Promise<ResultadoEnvioCorreo> {
  const apiKey = (opciones?.apiKey && opciones.apiKey.startsWith('re_') ? opciones.apiKey : null) || process.env.RESEND_API_KEY
  if (!apiKey) {
    console.log('[Email] RESEND_API_KEY no configurada — email de confirmación omitido')
    return { ok: false, id: null }
  }

  const nombreTienda = data.marca?.nombre || data.organizationName || ''
  const sobre: SobreCorreoPedido | null = data.marca
    ? sobreCorreoPedido({
        nombre: nombreTienda,
        correoTienda: data.marca.correo,
        logoUrl: data.marca.logoUrl,
        color: data.marca.color,
        dominios: data.marca.dominios,
        respaldo: correoRespaldoTiendas(nombreTienda),
      })
    : null
  const remitente = sobre ? { from: sobre.from, replyTo: sobre.replyTo } : remitenteTienda({ nombre: data.organizationName })
  const correo = armarCorreoConfirmacion(data, sobre)

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: remitente.from,
        to: [data.customerEmail],
        ...(remitente.replyTo ? { reply_to: remitente.replyTo } : {}),
        subject: correo.asunto,
        html: correo.html,
        text: correo.text,
      }),
    })

    if (!res.ok) {
      console.error('[Email] Error enviando email', { orden: data.orderNumber, status: res.status })
      return { ok: false, id: null }
    }

    const cuerpo = await res.json().catch(() => null) as { id?: unknown } | null
    const id = typeof cuerpo?.id === 'string' ? cuerpo.id : null
    console.log(`[Email] ${data.compraPendiente ? 'Compra pendiente enviada' : data.pagoRechazado ? 'Pago rechazado enviado' : data.recordatorioPago ? 'Recordatorio de pago enviado' : 'Confirmación enviada'} para orden ${data.orderNumber}`)
    return { ok: true, id }
  } catch {
    console.error('[Email] Error enviando email', { orden: data.orderNumber })
    return { ok: false, id: null }
  }
}

/** «$248.700». */
function pesos(valor: number): string {
  return formatoPesos(Number.isFinite(valor) ? valor : 0)
}

/** El texto de `textosCorreoPedido` viene con `<strong>`: la plantilla escapa, así que va plano. */
function textoPlano(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** «🛵 Domicilio» → tipo de entrega de la línea de tiempo y la etiqueta de la tarjeta. */
function entregaDe(tipo: string | null | undefined): { tipo: TipoEntregaCorreo | null; etiqueta: string | null } {
  const limpio = (tipo || '').replace(/[^A-Za-zÀ-ÿ0-9\s·.,-]/g, '').replace(/\s+/g, ' ').trim()
  if (!limpio) return { tipo: null, etiqueta: null }
  if (/recoger/i.test(limpio)) return { tipo: 'recoger', etiqueta: 'Recoger en tienda' }
  if (/domicilio|env[ií]o/i.test(limpio)) return { tipo: 'domicilio', etiqueta: 'Domicilio' }
  return { tipo: null, etiqueta: limpio }
}

/**
 * Arma «Recibimos tu pedido», «Pago confirmado», «Termina tu pago» y «Compra pendiente» con la
 * plantilla única (`plantillaComprador`, copia idéntica del ERP; Figma C1 y C2). Puro.
 */
export function armarCorreoConfirmacion(data: OrderEmailData, sobre: SobreCorreoPedido | null): { asunto: string; html: string; text: string } {
  const pagado = data.paymentStatus === 'paid'
  const nombreTienda = sobre?.nombre || data.organizationName || ''
  const giro = data.esRestaurante ? 'comida' : 'tienda'
  const entrega = entregaDe(data.tipoEntrega)
  const filas = data.programadoPara ? [{ clave: 'Para', valor: data.programadoPara }] : []
  const ce = !data.compraPendiente && !data.recordatorioPago && !data.pagoRechazado && !pagado ? data.contraentrega ?? null : null
  const montos = filasTotales(
    { subtotal: data.subtotal, impuesto: data.tax, envio: data.shipping, propina: data.tip, descuento: data.discount, total: data.total },
    pesos,
    {
      // Contraentrega con el anticipo del envío ya pagado: «Envío (pagado)».
      envioPagado: !!ce?.delEnvio && (ce?.anticipoPagado ?? 0) > 0,
      promociones: (data.promotions || []).map((p) => ({ nombre: p.name, monto: p.discount })),
      cupon: data.couponCode && (data.couponDiscount || 0) > 0 ? { codigo: data.couponCode, monto: data.couponDiscount || 0 } : null,
    },
  )
  const productos: BloqueCorreo = {
    tipo: 'productos',
    titulo: 'Tu pedido',
    lineas: data.items.map((i) => ({ nombre: i.name, cantidad: i.quantity, unitario: pesos(i.unitPrice), total: pesos(i.total), foto: i.imageUrl ?? null })),
    totales: montos.totales,
    total: montos.total,
  }
  const url = data.trackingUrl.startsWith('https://') ? data.trackingUrl : null
  const marca: MarcaComprador = { nombre: nombreTienda, logoUrl: sobre?.logoUrl ?? null, color: sobre?.color ?? null, correo: sobre?.correo ?? null }
  const pedido = (etapa: 'recibido' | 'preparando' | null) => ({
    numero: data.orderNumber,
    etiqueta: entrega.etiqueta,
    pasos: etapa && entrega.tipo ? pasosPedido(entrega.tipo, etapa) : undefined,
    filas,
  })
  const base = { marca, nombreCliente: data.customerName }

  // Compra pendiente (la compra no se pagó y se canceló o venció).
  if (data.compraPendiente) {
    return renderizarCorreoComprador(correoCompraPendiente({
      marca,
      nombreCliente: data.customerName || null,
      numero: data.orderNumber,
      lineas: data.items.map((i) => ({ nombre: i.name, cantidad: i.quantity, unitario: i.unitPrice, foto: i.imageUrl ?? null })),
      promocion: null,
      zona: 'America/Bogota',
      ahora: new Date(),
      urlRetomar: url ?? '',
      urlBaja: null,
      segundo: false,
      conSegundo: false,
    }))
  }

  // «Tu pago no se aprobó»: el botón lleva al MISMO pedido para pagar con el mismo medio u otro.
  if (data.pagoRechazado) {
    const r = data.pagoRechazado
    const quien = r.pasarela || 'La pasarela de pago'
    const anticipo = Number(r.anticipo) > 0 ? Number(r.anticipo) : null
    const guardado: BloqueCorreo | null = r.hasta
      ? { tipo: 'aviso', titulo: data.esRestaurante ? 'Guardamos tu pedido' : 'Apartamos tus productos', destacado: r.mismoDia ? `Hasta ${/^1:/.test(r.hasta) ? 'la' : 'las'} ${r.hasta}` : `Hasta el ${r.hasta}`, texto: 'Si no se paga a tiempo, el pedido se cancela sin cobro.' }
      : null
    return renderizarCorreoComprador({
      ...base,
      asunto: 'Tu pago no se aprobó — puedes intentarlo de nuevo',
      preencabezado: `${quien} no aprobó el pago. No se te cobró nada.`,
      icono: 'alerta',
      titulo: 'Tu pago no se aprobó',
      mensaje: `${quien} no aprobó el pago. No se te cobró nada.`,
      pedido: pedido(null),
      bloques: [
        { tipo: 'pago', tono: 'neutro', titulo: anticipo ? 'Anticipo sin pagar' : 'Sin pagar', detalle: r.motivo ? `Motivo de ${quien}: ${r.motivo}` : null, monto: pesos(anticipo ?? data.total) },
        ...(guardado ? [guardado] : []),
        productos,
      ],
      boton: url ? { texto: 'Intentar de nuevo', url } : null,
      nota: 'Puedes pagar con el mismo medio o con otro.',
    })
  }

  // «Termina tu pago»: pasarela sin pagar que aún no vence.
  if (data.recordatorioPago) {
    const r = data.recordatorioPago
    const t = textosCorreoRecordatorioPago({
      orderNumber: data.orderNumber,
      nombreTienda,
      total: data.total,
      hasta: r.hasta,
      mismoDia: r.mismoDia,
      esRestaurante: data.esRestaurante,
      anticipo: r.anticipo ?? null,
    })
    const anticipo = Number(r.anticipo) > 0 ? Number(r.anticipo) : null
    return renderizarCorreoComprador({
      ...base,
      asunto: t.asunto,
      preencabezado: textoPlano(t.mensajeHtml),
      icono: 'reloj',
      titulo: t.titulo,
      mensaje: textoPlano(t.mensajeHtml),
      pedido: pedido(null),
      bloques: [{ tipo: 'pago', tono: 'pendiente', titulo: anticipo ? 'Falta el anticipo' : 'Falta tu pago', monto: pesos(anticipo ?? data.total) }, productos],
      boton: url ? { texto: t.boton, url } : null,
    })
  }

  // Pago confirmado (C2): lo manda el webhook de la pasarela. «Preparando» solo en comida.
  if (pagado) {
    const frase = fraseGiro(giro)
    return renderizarCorreoComprador({
      ...base,
      asunto: `Pago confirmado · pedido ${data.orderNumber}`,
      preencabezado: `Recibimos ${pesos(data.total)}. ${frase}`,
      icono: 'pago',
      titulo: '¡Pago confirmado!',
      mensaje: `Recibimos tu pago. ${frase}`,
      pedido: pedido('preparando'),
      bloques: [{ tipo: 'pago', tono: 'pagado', titulo: 'Pagado en línea', monto: pesos(data.total) }, productos],
      boton: url ? { texto: 'Seguir mi pedido', url } : null,
    })
  }

  // Recibimos tu pedido (C1).
  const recibido = textosCorreoRecibido({
    orderNumber: data.orderNumber,
    esRestaurante: data.esRestaurante,
    faltaPagoEnLinea: data.faltaPagoEnLinea,
    faltaAnticipo: data.faltaAnticipo ?? null,
  })
  const falta = data.faltaAnticipo && data.faltaAnticipo.monto > 0 ? data.faltaAnticipo : null
  let pago: BloqueCorreo | null = null
  if (falta) {
    pago = { tipo: 'pago', tono: 'pendiente', titulo: 'Falta el anticipo', detalle: falta.alRecibir > 0 ? `El resto (${pesos(falta.alRecibir)}) lo pagas al recibir.` : null, monto: pesos(falta.monto) }
  } else if (data.faltaPagoEnLinea) {
    pago = { tipo: 'pago', tono: 'pendiente', titulo: 'Falta tu pago', monto: pesos(data.total) }
  } else if (ce) {
    const yaPago = ce.anticipoPagado > 0
      ? `Ya pagaste ${pesos(ce.anticipoPagado)}${ce.delEnvio ? ' (el envío)' : ''}${ce.pasarela ? ` con ${ce.pasarela}` : ''}.`
      : null
    pago = { tipo: 'pago', tono: 'pendiente', titulo: 'Pagas al recibir', detalle: [ce.medios, yaPago].filter(Boolean).join(' '), monto: pesos(ce.alRecibir) }
  } else {
    pago = null
  }
  return renderizarCorreoComprador({
    ...base,
    asunto: ce ? `Recibimos tu pedido ${data.orderNumber} · pagas ${pesos(ce.alRecibir)} al recibir` : `Recibimos tu pedido ${data.orderNumber}`,
    preencabezado: ce ? `Pagas ${pesos(ce.alRecibir)} al recibir. Te avisamos cuando lo confirmemos.` : 'Te avisamos cuando lo confirmemos.',
    icono: 'pedido',
    titulo: 'Recibimos tu pedido',
    mensaje: textoPlano(recibido.mensajeHtml),
    pedido: pedido('recibido'),
    bloques: pago ? [pago, productos] : [productos],
    boton: url ? { texto: recibido.boton, url } : null,
  })
}
