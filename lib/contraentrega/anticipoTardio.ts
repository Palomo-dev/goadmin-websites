/**
 * Anticipo pagado con el pedido VENCIDO (Figma «05 POS y ventas» 3181-202769 › 11a / 12a; ERP
 * 20261125121000). Código puro: sin Next, Supabase ni red. Lo prueba scripts/verify-anticipo-tardio.mjs.
 *
 * La base (`fn_web_order_anticipo_resultado`) registra el pago y, si el pedido había vencido, decide:
 * - `pagado_tarde_reactivable`: llegó hasta 24 h después de vencer y había stock de todo; el pedido
 *   volvió a «Pendiente» con el stock apartado. Se pide al ERP la confirmación de siempre y el
 *   cliente recibe «Tu pedido sigue en pie».
 * - `pagado_vencido_sin_stock` / `pagado_vencido_fuera_de_plazo`: queda «Anticipo pagado · vencido»
 *   y decide una persona en el ERP. El cliente recibe «Recibimos tu pago, lo estamos revisando» y el
 *   ERP le manda el WhatsApp (por eso también se le avisa).
 * Nunca se devuelve dinero aquí: la devolución la hace una persona en el ERP.
 */

import { renderizarCorreoComprador } from '@/lib/email/plantillaComprador'

export type CorreoAnticipoTardio = 'reactivado' | 'revisando'

export interface AccionAnticipoTardio {
  correo: CorreoAnticipoTardio
  /** Avisar al ERP (`/api/web-orders/[id]/auto-confirm`): confirma el reactivado o avisa el WhatsApp «revisando». */
  avisarErp: true
}

/** Qué hacer con la respuesta de la base. `null` = nada nuevo (los demás estados siguen como antes). */
export function accionAnticipoTardio(status: string | null | undefined): AccionAnticipoTardio | null {
  if (status === 'pagado_tarde_reactivable') return { correo: 'reactivado', avisarErp: true }
  if (status === 'pagado_vencido_sin_stock' || status === 'pagado_vencido_fuera_de_plazo') {
    return { correo: 'revisando', avisarErp: true }
  }
  return null
}

export interface DatosCorreoAnticipoTardio {
  nombreCliente: string
  numeroPedido: string
  /** Ya formateados en la moneda de la tienda. */
  anticipo: string
  alRecibir: string | null
  /** Hora del pago y del vencimiento en la zona de la sede («10:02 p. m.»). */
  horaPago: string
  horaVencio: string | null
  /** «hoy alrededor de las 10:40 p. m.»; null si aún no hay estimado. */
  listoAprox: string | null
  entregaAprox: string | null
  lineas: string | null
  urlPedido: string | null
  pie: string
}

export interface SobreSimple {
  nombre: string
  logoUrl: string | null
  color: string
  texto: string
}

/**
 * Asunto, HTML y texto del correo (11a «sigue en pie» y 12a «lo estamos revisando») con la
 * plantilla única de los avisos al comprador (Figma 3316:304603): misma cabecera, bloque de pago
 * y pie que los demás. El texto sale de los mismos bloques.
 */
export function armarCorreoAnticipoTardio(
  tipo: CorreoAnticipoTardio,
  d: DatosCorreoAnticipoTardio,
  sobre: SobreSimple,
): { asunto: string; html: string; texto: string } {
  const marca = { nombre: sobre.nombre, logoUrl: sobre.logoUrl, color: sobre.color }
  const razon = d.pie ? `${d.pie}. Te escribimos por tu pedido; si tienes dudas, responde este correo.` : null
  if (tipo === 'reactivado') {
    const horas = [
      d.listoAprox ? `Lo tendremos listo ${d.listoAprox}` : null,
      d.entregaAprox ? `te llega ${d.entregaAprox}` : null,
    ].filter(Boolean).join(' y ')
    const r = renderizarCorreoComprador({
      marca,
      asunto: `Tu pedido ${d.numeroPedido} sigue en pie`,
      preencabezado: `Recibimos tu pago de ${d.anticipo}. Tu pedido sigue en pie.`,
      icono: 'pago',
      titulo: 'Tu pedido sigue en pie',
      nombreCliente: d.nombreCliente,
      mensaje: `Recibimos tu pago de ${d.anticipo} a las ${d.horaPago}. Llegó después del plazo, pero todavía teníamos todo, así que tu pedido sigue en pie. ${horas ? `${horas}.` : 'Te avisamos en cuanto salga para tu dirección.'}`,
      bloques: [
        { tipo: 'pago', tono: 'pagado', titulo: 'Pagaste hoy', detalle: d.lineas, monto: d.anticipo },
        ...(d.alRecibir ? [{ tipo: 'pago' as const, tono: 'pendiente' as const, titulo: 'Pagas al recibir', detalle: 'Efectivo, datáfono o transferencia.', monto: d.alRecibir }] : []),
      ],
      boton: d.urlPedido ? { texto: 'Ver mi pedido', url: d.urlPedido } : null,
      razon,
    })
    return { asunto: r.asunto, html: r.html, texto: r.text }
  }
  const r = renderizarCorreoComprador({
    marca,
    asunto: `Recibimos tu pago del pedido ${d.numeroPedido}`,
    preencabezado: 'Lo estamos revisando. Tu dinero está seguro.',
    icono: 'reloj',
    titulo: 'Recibimos tu pago',
    nombreCliente: d.nombreCliente,
    mensaje: `Recibimos tu pago de ${d.anticipo} a las ${d.horaPago}.${d.horaVencio ? ` Tu pedido había vencido a las ${d.horaVencio} y, mientras tanto, se agotaron algunos productos.` : ' Tu pedido ya había vencido.'}`,
    bloques: [
      { tipo: 'aviso', titulo: 'Lo estamos revisando', texto: 'Reemplazarlos, esperar a que lleguen o devolverte el dinero. Te escribimos en las próximas horas.' },
      { tipo: 'pago', tono: 'neutro', titulo: 'Tu dinero está seguro', detalle: 'Si no podemos atender el pedido, te lo devolvemos completo.', monto: d.anticipo },
    ],
    razon,
  })
  return { asunto: r.asunto, html: r.html, texto: r.text }
}
