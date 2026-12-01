import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { escaparHtml } from '@/lib/email/plantillaComprador'
import { bajaRecordatoriosValida, celularParaBaja, type OrigenRecordatorio } from '@/lib/orders/firmaRecordatorio'

export const dynamic = 'force-dynamic'

/**
 * Baja «No quiero recibir más recordatorios» de ESTA tienda (Figma 3336:98648): «Tu compra quedó
 * pendiente» y «Tu carrito te espera» dejan de salir para ese correo (y ese celular).
 *
 * - GET: página con el botón para confirmar (los antivirus del correo abren los enlaces; un GET no
 *   debe dar de baja a nadie).
 * - POST: guarda la baja en `web_reminder_optouts`. Es también el «un clic» de
 *   `List-Unsubscribe-Post` (RFC 8058).
 *
 * `?p=<pedido>&t=<firma>` (o `?c=<carrito>` desde el carrito sin terminar): la firma incluye la
 * organización, que sale del host. El correo no viaja en el enlace: se lee del pedido o del
 * carrito. Sin la marca de la plataforma: la página dice el nombre de la tienda y lo que pasó.
 */
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function pagina(titulo: string, cuerpo: string, status = 200) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaparHtml(titulo)}</title></head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#F9FAFB;color:#111827;">
<main style="max-width:440px;margin:15vh auto;padding:24px;background:#fff;border:1px solid #E5E7EB;border-radius:16px;">
<h1 style="font-size:20px;margin:0 0 8px 0;">${escaparHtml(titulo)}</h1>${cuerpo}</main></body></html>`
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } })
}

const parrafo = (texto: string) => `<p style="color:#4B5563;font-size:14px;">${escaparHtml(texto)}</p>`

async function validar(request: NextRequest): Promise<{ org: number; origen: OrigenRecordatorio; id: string } | null> {
  const org = await getOrgIdDelHost()
  const p = request.nextUrl.searchParams
  const origen: OrigenRecordatorio | null = p.has('p') ? 'p' : p.has('c') ? 'c' : null
  if (!org || !origen) return null
  const id = p.get(origen) ?? ''
  if (!PATRON_UUID.test(id) || !bajaRecordatoriosValida(org, origen, id, p.get('t'))) return null
  return { org, origen, id }
}

async function nombreTienda(sb: any, org: number): Promise<string> {
  const { data } = await sb.from('organizations').select('name').eq('id', org).maybeSingle()
  return typeof data?.name === 'string' ? data.name : ''
}

/** Correo y celular del pedido o del carrito, siempre de la organización del host. */
async function contacto(sb: any, org: number, origen: OrigenRecordatorio, id: string): Promise<{ email: string | null; phone: string | null } | null> {
  if (origen === 'p') {
    const { data } = await sb.from('web_orders').select('customer_email, customer_phone').eq('id', id).eq('organization_id', org).maybeSingle()
    if (!data) return null
    return { email: typeof data.customer_email === 'string' ? data.customer_email.trim().toLowerCase() || null : null, phone: celularParaBaja(data.customer_phone) }
  }
  const { data } = await sb.from('carts').select('contact_email, contact_phone').eq('id', id).eq('organization_id', org).maybeSingle()
  if (!data) return null
  return { email: typeof data.contact_email === 'string' ? data.contact_email.trim().toLowerCase() || null : null, phone: celularParaBaja(data.contact_phone) }
}

export async function GET(request: NextRequest) {
  const ok = await validar(request)
  if (!ok) return pagina('Enlace no válido', parrafo('Este enlace no es válido o está incompleto.'), 400)
  const sb = createAdminClient() as any
  const tienda = sb ? await nombreTienda(sb, ok.org) : ''
  const accion = `${request.nextUrl.pathname}?${request.nextUrl.searchParams.toString()}`
  return pagina(
    '¿Dejar de recibir recordatorios?',
    `${parrafo(`No te volveremos a escribir${tienda ? ` desde ${tienda}` : ''} para recordarte una compra pendiente o un carrito sin terminar. Seguirás recibiendo los correos de tus pedidos.`)}
<form method="post" action="${escaparHtml(accion)}"><button type="submit" style="margin-top:12px;height:44px;padding:0 20px;border:0;border-radius:8px;background:#111827;color:#fff;font-size:15px;font-weight:600;cursor:pointer;">Sí, no quiero recibirlos</button></form>`,
  )
}

export async function POST(request: NextRequest) {
  const ok = await validar(request)
  if (!ok) return pagina('Enlace no válido', parrafo('Este enlace no es válido o está incompleto.'), 400)
  const sb = createAdminClient() as any
  if (!sb) return pagina('No pudimos completar la baja', parrafo('Intenta de nuevo más tarde.'), 500)
  const datos = await contacto(sb, ok.org, ok.origen, ok.id)
  if (!datos || (!datos.email && !datos.phone)) return pagina('Enlace no válido', parrafo('No encontramos este recordatorio.'), 404)
  const comun = {
    organization_id: ok.org,
    source: ok.origen === 'p' ? 'compra_pendiente' : 'carrito',
    web_order_id: ok.origen === 'p' ? ok.id : null,
    cart_id: ok.origen === 'c' ? ok.id : null,
  }
  // Una fila por correo y otra por celular: cada una tiene su índice único (repetir la baja no falla).
  const filas = [
    ...(datos.email ? [{ ...comun, email: datos.email, phone: null }] : []),
    ...(datos.phone ? [{ ...comun, email: null, phone: datos.phone }] : []),
  ]
  for (const fila of filas) {
    const { error } = await sb.from('web_reminder_optouts').insert(fila)
    if (error && error.code !== '23505') {
      console.error('[recordatorios/baja] No se pudo dar de baja', { org: ok.org, error: error.message })
      return pagina('No pudimos completar la baja', parrafo('Intenta de nuevo más tarde.'), 500)
    }
  }
  const tienda = await nombreTienda(sb, ok.org)
  return pagina('Listo, no te escribiremos más', parrafo(`No recibirás más recordatorios${tienda ? ` de ${tienda}` : ''}. Los correos de tus pedidos siguen llegando.`))
}
