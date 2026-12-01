import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { checkRateLimit, getClientIP } from '@/lib/rateLimit'
import { resolverSedeCarta } from '@/lib/products/carta-sede'
import {
  DETALLE_RECORDAR_CARRITO,
  TEXTO_RECORDAR_CARRITO,
  VERSION_RECORDAR_CARRITO,
  celularCarritoValido,
  claveCarritoValida,
  correoCarritoValido,
  lineasParaGuardar,
  pasoCarritoValido,
} from '@/lib/carrito/carritoGuardado'

export const dynamic = 'force-dynamic'

/**
 * POST /api/carrito/guardar — el carrito del navegador en `carts` (Figma 3336:98648, fase 3).
 *
 * - La organización sale del HOST (nunca del body); la sede se valida contra ella. Escribe con
 *   service role por `fn_guardar_carrito_web` (un solo viaje); la base nunca se abre a anon.
 * - ANÓNIMO por defecto. `recordar` (correo/celular/nombre) solo cuenta con `consentimiento: true`
 *   («Recuérdame mi carrito si no termino», sin marcar por defecto): sin él, la base borra el
 *   contacto que hubiera.
 * - `pedidoId`: el pedido salió de este carrito → queda «recuperado» (`fn_carrito_recuperado`, solo
 *   un pedido de la misma tienda de las últimas 6 h).
 * - El navegador escribe con debounce; aquí además un tope por IP (en memoria por instancia).
 * - Nunca rompe el checkout: cualquier fallo responde sin detalles y se registra.
 */
const SIN_CACHE = { 'Cache-Control': 'private, no-store' }
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: NextRequest) {
  const ip = getClientIP(request)
  if (!checkRateLimit(`carrito-guardar:${ip}`, 60, 10 * 60 * 1000).allowed) {
    return NextResponse.json({ ok: false }, { status: 429, headers: SIN_CACHE })
  }
  const largo = Number(request.headers.get('content-length') || 0)
  if (largo > 64_000) return NextResponse.json({ ok: false }, { status: 413, headers: SIN_CACHE })

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: SIN_CACHE })
  }
  const org = await getOrgIdDelHost()
  if (!org) return NextResponse.json({ ok: false }, { status: 400, headers: SIN_CACHE })
  if (body.organizationId != null && Number(body.organizationId) !== org) {
    console.error('[carrito/guardar] Organización del body distinta a la del host', { org })
    return NextResponse.json({ ok: false }, { status: 403, headers: SIN_CACHE })
  }
  const clave = body.cartKey
  if (!claveCarritoValida(clave)) return NextResponse.json({ ok: false }, { status: 400, headers: SIN_CACHE })

  const sb = createAdminClient() as any
  if (!sb) return NextResponse.json({ ok: false }, { status: 503, headers: SIN_CACHE })

  // El pedido salió de este carrito.
  if (typeof body.pedidoId === 'string') {
    if (!PATRON_UUID.test(body.pedidoId)) return NextResponse.json({ ok: false }, { status: 400, headers: SIN_CACHE })
    const { error } = await sb.rpc('fn_carrito_recuperado', { p_org: org, p_cart_key: clave, p_order: body.pedidoId })
    if (error) console.error('[carrito/guardar] No se pudo marcar recuperado', { org, error: error.message })
    return NextResponse.json({ ok: !error }, { headers: SIN_CACHE })
  }

  const { items, cantidad, total } = lineasParaGuardar(body.items)
  if (items.length === 0) return NextResponse.json({ ok: true, omitido: 'vacio' }, { headers: SIN_CACHE })

  // Sede: la del pedido (la base comprueba que sea de esta tienda); si no hay, la de la carta.
  const sedePedida = Number.isInteger(Number(body.branchId)) && Number(body.branchId) > 0 ? Number(body.branchId) : null
  const sedePorDefecto = async (): Promise<number | null> => {
    const carta = await resolverSedeCarta(org, null)
    if (carta) return carta
    const { data } = await sb.from('branches').select('id').eq('organization_id', org).order('is_main', { ascending: false }).order('id').limit(1).maybeSingle()
    return data?.id ?? null
  }
  const sede = sedePedida ?? (await sedePorDefecto())
  if (!sede) return NextResponse.json({ ok: false }, { status: 422, headers: SIN_CACHE })

  // Sin `consentimiento` en el cuerpo (la página /carrito, que no muestra la casilla) se conserva lo
  // que el checkout ya guardó; con él, manda lo que diga la casilla.
  let recordar = body.consentimiento === true && body.recordar && typeof body.recordar === 'object' ? (body.recordar as Record<string, unknown>) : null
  if (!('consentimiento' in body)) {
    const { data: previo } = await sb
      .from('carts')
      .select('contact_email, contact_phone, contact_name, reminder_consent_at')
      .eq('organization_id', org)
      .eq('cart_key', clave)
      .maybeSingle()
    if (previo?.reminder_consent_at) recordar = { email: previo.contact_email ?? '', phone: previo.contact_phone ?? '', nombre: previo.contact_name ?? '' }
  }
  const email = recordar && correoCarritoValido(recordar.email) ? String(recordar.email).trim().toLowerCase() : null
  const phone = recordar && celularCarritoValido(recordar.phone) ? String(recordar.phone) : null
  const nombre = recordar && typeof recordar.nombre === 'string' ? recordar.nombre.trim().slice(0, 120) || null : null
  const consentimiento = !!recordar && (!!email || !!phone)

  const guardar = (p_branch: number) => sb.rpc('fn_guardar_carrito_web', {
    p_org: org,
    p_branch,
    p_cart_key: clave,
    p_session_id: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 80) : null,
    p_step: pasoCarritoValido(body.paso) ? body.paso : null,
    p_items: items,
    p_item_count: Math.round(cantidad),
    p_total: total,
    p_email: consentimiento ? email : null,
    p_phone: consentimiento ? phone : null,
    p_name: consentimiento ? nombre : null,
    p_consent: consentimiento,
    p_evidence: consentimiento
      ? {
          texto: `${TEXTO_RECORDAR_CARRITO} ${DETALLE_RECORDAR_CARRITO}`,
          version: VERSION_RECORDAR_CARRITO,
          pagina: typeof body.pagina === 'string' ? body.pagina.slice(0, 200) : null,
          marcadoEn: new Date().toISOString(),
        }
      : null,
  })
  let { error } = await guardar(sede)
  // Una sede que no es de esta tienda (o ya no existe): la de por defecto.
  if (error && sedePedida && /sede invalida/.test(String(error.message))) {
    const otra = await sedePorDefecto()
    if (otra && otra !== sedePedida) ({ error } = await guardar(otra))
  }
  if (error) {
    console.error('[carrito/guardar] No se pudo guardar', { org, error: error.message })
    return NextResponse.json({ ok: false }, { status: 500, headers: SIN_CACHE })
  }
  return NextResponse.json({ ok: true }, { headers: SIN_CACHE })
}
