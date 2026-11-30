/**
 * Correo «¿Qué te pareció tu compra?» (Figma 3A, 3131-92123).
 *
 * Regla del dueño: el comprador NUNCA recibe un correo con la marca de la plataforma. Marca,
 * colores, logo y remitente son los de la tienda (`cargarMarcaPedido` + `sobreCorreoPedido`, con el
 * respaldo único de `remitenteRespaldo.ts`). Cada estrella es un enlace firmado que abre el
 * formulario con esas estrellas marcadas (`/opinar/<pedido>`); la baja va en el pie y en
 * `List-Unsubscribe` (un clic, RFC 8058).
 *
 * `armarCorreoPedirResena` es puro (lo prueba `scripts/verify-resenas.mjs`).
 */

import type { SobreCorreoPedido } from '@/lib/email/marcaCorreoPedido'
import { renderizarCorreoComprador } from '@/lib/email/plantillaComprador'

export interface ProductoCorreo {
  nombre: string
  foto: string | null
  /** Cinco enlaces: estrella 1 a 5. */
  estrellas: string[]
}

export interface DatosCorreoPedirResena {
  sobre: Pick<SobreCorreoPedido, 'nombre' | 'logoUrl' | 'color' | 'texto'>
  nombreCliente: string
  numeroPedido: string
  /** «14 de noviembre» en la zona de la tienda; vacío si no se sabe. */
  entregado: string
  productos: ProductoCorreo[]
  enlaceEscribir: string
  enlaceBaja: string
  /** Dominio de la tienda para el pie («compraste en tienda.co»). */
  host: string
  recordatorio: boolean
}

/**
 * Plantilla única (Figma «Correos al comprador — arreglo» C9, 2026-11-25): misma cabecera, ícono,
 * botón y pie que los demás avisos del pedido; las estrellas abren el formulario ya lleno. La baja
 * va bajo el botón y en `List-Unsubscribe`. Versión de texto de los mismos bloques.
 */
export function armarCorreoPedirResena(d: DatosCorreoPedirResena): { asunto: string; html: string; text: string } {
  const tienda = d.sobre.nombre || 'Tienda'
  const asunto = d.recordatorio
    ? `${d.nombreCliente ? `${d.nombreCliente}, ¿` : '¿'}nos cuentas qué te pareció tu pedido ${d.numeroPedido}?`
    : `${d.nombreCliente ? `${d.nombreCliente}, ¿` : '¿'}qué te pareció tu pedido ${d.numeroPedido}?`
  const llego = d.entregado ? `Tu pedido ${d.numeroPedido} llegó el ${d.entregado}. ` : ''
  return renderizarCorreoComprador({
    marca: { nombre: tienda, logoUrl: d.sobre.logoUrl, color: d.sobre.color, sitio: d.host || null },
    asunto,
    preencabezado: 'Califica tus productos: toma menos de un minuto.',
    icono: 'estrella',
    titulo: '¿Qué te pareció tu compra?',
    nombreCliente: d.nombreCliente || null,
    mensaje: `${llego}Tu opinión ayuda a otros compradores de ${tienda}. Toca las estrellas: toma menos de un minuto.`,
    bloques: [{ tipo: 'calificar', productos: d.productos.map((p) => ({ nombre: p.nombre, foto: p.foto, estrellas: p.estrellas })) }],
    boton: { texto: 'Escribir mi opinión', url: d.enlaceEscribir },
    nota: 'Tu opinión sale con «Compra verificada». Te escribimos una sola vez por este pedido.',
    baja: { texto: 'No quiero recibir estas encuestas', url: d.enlaceBaja },
    razon: `Te escribimos porque compraste en ${d.host || tienda}.`,
  })
}

/** Envía por Resend. Nunca lanza. */
export async function enviarPorResend(
  apiKey: string,
  sobre: { from: string; replyTo: string | null },
  para: string,
  correo: { asunto: string; html: string; text?: string },
  enlaceBaja: string,
): Promise<{ ok: boolean; id: string | null }> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        from: sobre.from,
        to: [para],
        ...(sobre.replyTo ? { reply_to: sobre.replyTo } : {}),
        subject: correo.asunto,
        html: correo.html,
        ...(correo.text ? { text: correo.text } : {}),
        headers: { 'List-Unsubscribe': `<${enlaceBaja}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
    })
    if (!res.ok) {
      console.error('[pedir-resena] Resend respondió con error', { status: res.status })
      return { ok: false, id: null }
    }
    const cuerpo = (await res.json().catch(() => null)) as { id?: unknown } | null
    return { ok: true, id: typeof cuerpo?.id === 'string' ? cuerpo.id : null }
  } catch {
    console.error('[pedir-resena] No se pudo enviar el correo')
    return { ok: false, id: null }
  }
}
