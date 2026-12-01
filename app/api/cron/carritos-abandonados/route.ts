import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { cronAutorizado } from '@/lib/orders/cronAutorizado'
import { ErrorReclamoCola, procesarColaCompraPendiente } from '@/lib/orders/procesarColaCompraPendiente'
import { procesarCarritosRecordatorio } from '@/lib/carrito/procesarCarritos'
import { claveResend } from '@/lib/orders/claveResend'
// Proyecto `goadmin-websites` (alias 8fs1). El otro proyecto no envía.
import { otroProyecto } from '@/lib/orders/proyectoCola'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Un correo por pedido, unas dos horas después de quedar cancelado o expirado. Desde el
 * 2026-11-30 también «Tu carrito te espera» (Figma 3336:98648): carritos con la casilla marcada,
 * en la misma corrida y con su propio reclamo en la base (`procesarCarritosRecordatorio`).
 *
 * Lo llama pg_cron cada 15 minutos, al proyecto que tiene la clave de
 * servicio. El otro proyecto de Vercel comparte el repositorio y no debe
 * reclamar la cola. El cron de cada minuto solo vacía la bandeja de
 * publicación.
 *
 * Autenticación igual que `/api/revalidate/sitios-v2`: falla cerrado.
 * La base llama con el secreto del vault.
 */

async function procesar(request: NextRequest) {
  const supabase = createAdminClient()
  if (!(await cronAutorizado(request, supabase))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  if (!supabase) {
    console.error('[carritos-abandonados] Sin SUPABASE_SERVICE_ROLE_KEY')
    return NextResponse.json({ error: 'Servicio no configurado' }, { status: 500 })
  }
  if (otroProyecto()) {
    return NextResponse.json({ ok: true, omitido: 'otro_proyecto' })
  }
  // El carrito sin terminar va aparte: un fallo de una cola no frena la otra.
  const carritos = async () => {
    try {
      const apiKey = await claveResend(supabase)
      return apiKey ? await procesarCarritosRecordatorio(supabase, apiKey) : null
    } catch (err) {
      console.error('[carritos-abandonados] Falló el carrito sin terminar', { err: err instanceof Error ? err.message : String(err) })
      return null
    }
  }
  try {
    const resultado = await procesarColaCompraPendiente(supabase)
    return NextResponse.json({ ok: true, ...resultado, carritos: await carritos() })
  } catch (err) {
    await carritos()
    if (err instanceof ErrorReclamoCola) {
      console.error('[carritos-abandonados] No se pudo reclamar la cola', {
        sqlstate: err.sqlstate,
        mensajePostgres: err.mensajePostgres,
      })
      return NextResponse.json(
        { error: err.message, sqlstate: err.sqlstate, mensaje: err.mensajePostgres },
        { status: 500 },
      )
    }
    const mensaje = err instanceof Error ? err.message : 'No se pudo leer la cola'
    return NextResponse.json({ error: mensaje }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  return procesar(request)
}

/** Vercel Cron invoca con GET. */
export async function GET(request: NextRequest) {
  return procesar(request)
}
