/**
 * «Tu carrito te espera» (Figma 3336:98648, fase 3). Corre en el MISMO cron que «Tu compra quedó
 * pendiente» (`/api/cron/carritos-abandonados`, pg_cron cada 15 min): sin cola ni cron nuevos.
 *
 * 1. `fn_reclamar_carritos_recordatorio` escoge y sella los carritos con correo y la casilla
 *    marcada a los que toca escribir: interruptor, espera (30 min, 1 h o 3 h) y horario de la tienda
 *    (8:00 a 20:00 por defecto); no si ya compró con ese correo o celular, si el carrito se
 *    recuperó, si se dio de baja o si ya recibió un recordatorio de la tienda en 24 h. Uno por correo.
 * 2. Aquí: los productos con los precios de hoy y sin lo agotado (`cargarCarritoGuardado`, lo mismo
 *    que rearma «Terminar mi compra»). Vacío o todo agotado → no sale y el carrito se cierra.
 * 3. Correo con la plantilla única y la marca de la tienda, enlace firmado de 7 días, baja y
 *    `List-Unsubscribe`. Si el envío falla, se quita el sello para el próximo ciclo.
 * 4. Segundo recordatorio a las 24 h solo si la tienda lo prendió (`fn_carritos_segundo` lo sella
 *    antes de enviar: un segundo perdido es mejor que dos).
 *
 * WhatsApp: solo con canal conectado y plantilla aprobada por Meta; hoy ninguna tienda tiene canal,
 * así que sale solo el correo (ver ERP › Avisos al cliente, «sin canal»). Nunca lanza.
 */

import { cargarMarcaPedido } from '@/lib/email/cargarMarcaPedido'
import { sobreCorreoPedido } from '@/lib/email/marcaCorreoPedido'
import { renderizarCorreoComprador } from '@/lib/email/plantillaComprador'
import { correoCarritoSinTerminar, normalizarRecordatorios, type LineaRecordatorio } from '@/lib/email/recordatoriosComprador'
import { correoRespaldoTiendas } from '@/lib/email/remitenteRespaldo'
import { enviarPorResend } from '@/lib/resenas/correoPedirResena'
import { cargarCarritoGuardado } from '@/lib/orders/cargarRetoma'
import { origenSitio } from '@/lib/orders/cargarOrigenSitio'
import { enlaceBajaRecordatorios, rutaCarritoGuardado } from '@/lib/orders/firmaRecordatorio'
import { urlFotoEnCorreo } from '@/lib/orders/imagenProducto'

const LOTE = 20

export interface ResultadoCarritos {
  revisados: number
  enviados: number
  omitidos: number
  reintentos: number
  segundos: number
}

type Cliente = {
  from: (tabla: string) => any
  rpc: (nombre: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>
}

type Envio = 'enviado' | 'omitido' | 'reintentar'

async function enviarCorreoCarrito(sb: Cliente, apiKey: string, cartId: string, organizationId: number, segundo: boolean): Promise<Envio> {
  try {
    const carrito = await cargarCarritoGuardado(organizationId, cartId)
    if (carrito.tipo === 'error') return 'reintentar'
    if (carrito.tipo !== 'retomar') return 'omitido'
    const email = carrito.contacto.email
    if (!email) return 'omitido'
    if (carrito.lineas.length === 0) {
      await sb.from('carts').update({ closed_reason: carrito.omitidos.length ? 'agotado' : 'vacio' }).eq('id', cartId).eq('organization_id', organizationId)
      return 'omitido'
    }
    const [origen, { data: ajustes }, { data: org }] = await Promise.all([
      origenSitio(sb, organizationId),
      sb.from('web_order_notice_settings').select('reminders').eq('organization_id', organizationId).maybeSingle(),
      sb.from('organizations').select('name').eq('id', organizationId).maybeSingle(),
    ])
    const ruta = rutaCarritoGuardado(organizationId, cartId)
    const baja = origen ? enlaceBajaRecordatorios(origen, organizationId, 'c', cartId) : null
    if (!origen || !ruta || !baja) {
      console.error('[carrito-sin-terminar] Sin sitio o sin firma para los enlaces', { organizationId })
      return 'reintentar'
    }
    const lineas: LineaRecordatorio[] = carrito.lineas.map((l) => ({
      nombre: l.name,
      variante: l.variantAttributes ? Object.values(l.variantAttributes).filter(Boolean).join(' · ') || null : null,
      cantidad: l.quantity,
      unitario: l.unitPrice,
      foto: urlFotoEnCorreo(l.imageUrl ?? null, origen),
      existencias: carrito.existencias[l.productId] ?? null,
    }))
    const marca = await cargarMarcaPedido(sb, organizationId, carrito.branchId)
    const nombreTienda = marca.nombre || org?.name || ''
    const sobre = sobreCorreoPedido({
      nombre: nombreTienda,
      correoTienda: marca.correo,
      logoUrl: marca.logoUrl,
      color: marca.color,
      dominios: marca.dominios,
      respaldo: correoRespaldoTiendas(nombreTienda),
    })
    const correo = renderizarCorreoComprador(correoCarritoSinTerminar({
      marca: { nombre: nombreTienda, logoUrl: sobre.logoUrl, color: sobre.color, correo: sobre.correo, sitio: new URL(origen).host },
      nombreCliente: carrito.contacto.nombre,
      lineas,
      urlTerminar: `${origen}${ruta}`,
      urlBaja: baja,
      segundo,
      conSegundo: normalizarRecordatorios(ajustes?.reminders).carrito.segundo24h,
    }))
    const envio = await enviarPorResend(apiKey, sobre, email, correo, baja)
    return envio.ok ? 'enviado' : 'reintentar'
  } catch (err) {
    console.error('[carrito-sin-terminar] Falló un carrito', { organizationId, err: err instanceof Error ? err.message : String(err) })
    return 'reintentar'
  }
}

export async function procesarCarritosRecordatorio(supabase: object, apiKey: string): Promise<ResultadoCarritos> {
  const sb = supabase as Cliente
  const r: ResultadoCarritos = { revisados: 0, enviados: 0, omitidos: 0, reintentos: 0, segundos: 0 }
  const { data, error } = await sb.rpc('fn_reclamar_carritos_recordatorio', { p_lote: LOTE })
  if (error) {
    console.error('[carrito-sin-terminar] No se pudo reclamar la cola', { mensaje: error.message })
    return r
  }
  for (const fila of (Array.isArray(data) ? data : []) as { cart_id: string; organization_id: number; accion: string }[]) {
    r.revisados += 1
    if (fila.accion !== 'enviar') {
      r.omitidos += 1
      continue
    }
    const envio = await enviarCorreoCarrito(sb, apiKey, fila.cart_id, Number(fila.organization_id), false)
    if (envio === 'enviado') r.enviados += 1
    else if (envio === 'omitido') r.omitidos += 1
    else {
      // Se quita el sello: el próximo ciclo lo intenta otra vez (dentro de las 24 h del carrito).
      await sb.from('carts').update({ reminder_sent_at: null }).eq('id', fila.cart_id).eq('organization_id', fila.organization_id)
      r.reintentos += 1
    }
  }
  const { data: segundos, error: errorSegundo } = await sb.rpc('fn_carritos_segundo', { p_lote: LOTE })
  if (errorSegundo) {
    console.error('[carrito-sin-terminar] No se pudo leer el segundo recordatorio', { mensaje: errorSegundo.message })
    return r
  }
  for (const fila of (Array.isArray(segundos) ? segundos : []) as { cart_id: string; organization_id: number }[]) {
    if ((await enviarCorreoCarrito(sb, apiKey, fila.cart_id, Number(fila.organization_id), true)) === 'enviado') r.segundos += 1
  }
  return r
}
