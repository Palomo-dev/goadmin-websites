import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { checkRateLimit, getClientIP } from '@/lib/rateLimit'
import { tokenSeguimientoValido } from '@/lib/orders/tokenSeguimiento'
import { enlaceCarritoValido } from '@/lib/orders/firmaRecordatorio'

export const dynamic = 'force-dynamic'

/**
 * POST /api/recordatorios/clic — el comprador abrió el enlace de un recordatorio («Retomar mi
 * pedido» o «Terminar mi compra»). Lo manda el navegador al montar la página (no el GET de la
 * página: los antivirus del correo abren los enlaces sin ejecutar JavaScript). Primer clic por
 * pedido o carrito en `web_reminder_clicks`: base de «Compras recuperadas» en Reportes.
 *
 * `{ o: 'p' | 'c', id, t }`: el mismo token del enlace; la organización sale del host.
 */
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SIN_CACHE = { 'Cache-Control': 'private, no-store' }

export async function POST(request: NextRequest) {
  if (!checkRateLimit(`recordatorio-clic:${getClientIP(request)}`, 30, 10 * 60 * 1000).allowed) {
    return NextResponse.json({ ok: false }, { status: 429, headers: SIN_CACHE })
  }
  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: SIN_CACHE })
  }
  const org = await getOrgIdDelHost()
  const origen = body.o === 'p' || body.o === 'c' ? body.o : null
  const id = typeof body.id === 'string' ? body.id : ''
  if (!org || !origen || !PATRON_UUID.test(id)) return NextResponse.json({ ok: false }, { status: 400, headers: SIN_CACHE })
  const valido = origen === 'p'
    ? tokenSeguimientoValido(org, id, typeof body.t === 'string' ? body.t : null)
    : enlaceCarritoValido(org, id, body.t)
  if (!valido) return NextResponse.json({ ok: false }, { status: 403, headers: SIN_CACHE })

  const sb = createAdminClient() as any
  if (!sb) return NextResponse.json({ ok: false }, { status: 503, headers: SIN_CACHE })
  let email: string | null = null
  if (origen === 'p') {
    const { data } = await sb.from('web_orders').select('customer_email').eq('id', id).eq('organization_id', org).maybeSingle()
    if (!data) return NextResponse.json({ ok: false }, { status: 404, headers: SIN_CACHE })
    email = typeof data.customer_email === 'string' ? data.customer_email.trim().toLowerCase() || null : null
  } else {
    const { data } = await sb
      .from('carts')
      .update({ reminder_clicked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('organization_id', org)
      .is('reminder_clicked_at', null)
      .select('contact_email')
      .maybeSingle()
    if (!data) return NextResponse.json({ ok: true, repetido: true }, { headers: SIN_CACHE })
    email = typeof data.contact_email === 'string' ? data.contact_email : null
  }
  const { error } = await sb.from('web_reminder_clicks').insert({
    organization_id: org,
    tipo: origen === 'p' ? 'compra_pendiente' : 'carrito',
    web_order_id: origen === 'p' ? id : null,
    cart_id: origen === 'c' ? id : null,
    email,
  })
  if (error && error.code !== '23505') {
    console.error('[recordatorios/clic] No se pudo registrar', { org, error: error.message })
    return NextResponse.json({ ok: false }, { status: 500, headers: SIN_CACHE })
  }
  return NextResponse.json({ ok: true }, { headers: SIN_CACHE })
}
