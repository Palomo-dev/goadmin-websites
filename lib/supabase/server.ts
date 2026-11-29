import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { Database } from '@/types/database'
import { MARCA_SESION_CORTA, opcionesCookieSesion } from '@/lib/auth/sesionCorta'
import { crearFetchConTiempo } from './fetchConTiempo'

export async function createServerSupabaseClient() {
  const cookieStore = await cookies()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  // «Recordarme» sin marcar: las cookies refrescadas siguen siendo de sesión (lib/auth/sesionCorta.ts).
  const corta = cookieStore.get(MARCA_SESION_CORTA)?.value === '1'

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    key,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, opcionesCookieSesion(value, options, corta))
            )
          } catch {
            // Server Component - ignore
          }
        },
      },
    }
  )
}

/**
 * Cliente para operaciones auth (login/register): usa service role key + escribe cookies en la respuesta.
 * `sesionCorta` («Recordarme» sin marcar): las cookies de sesión van sin vencimiento y el navegador
 * las borra al cerrarse (lib/auth/sesionCorta.ts). Sin la opción, la sesión larga de siempre.
 */
export async function createAuthClient(opciones: { sesionCorta?: boolean } = {}) {
  const cookieStore = await cookies()
  const corta = opciones.sesionCorta === true
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    key,
    {
      cookies: {
        getAll() { return [] },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, opcionesCookieSesion(value, options, corta))
            )
          } catch {}
        },
      },
    }
  )
}

/**
 * Devuelve la service role key o lanza. Las lecturas públicas del sitio
 * corren en el servidor con service role; caer en silencio a la anon key
 * rompería el sitio (RLS ya no abre esas tablas a anon) y ocultaría un
 * error de configuración del despliegue.
 */
function requireServiceRoleKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) {
    throw new Error('Falta SUPABASE_SERVICE_ROLE_KEY: las consultas públicas del sitio requieren el cliente de servidor.')
  }
  return key
}

// Cliente sin cookies para consultas públicas (solo servidor)
export function createPublicClient() {
  const key = requireServiceRoleKey()
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    key,
    {
      cookies: {
        getAll() { return [] },
        setAll() {},
      },
      // Sin esto, en un GET de route handler (aun con `force-dynamic`) Next 14 guarda cada
      // consulta en su Data Cache sin vencimiento: /api/locations/cities devolvía `[]` de
      // cuando la tabla estaba vacía. Lo que debe cachearse va con unstable_cache, que ya
      // corre sus consultas en no-store por dentro.
      global: { fetch: (u, o) => fetch(u, { ...o, cache: 'no-store' }) },
    }
  )
}

export function createAdminClient() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) return null

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    serviceRoleKey,
    {
      cookies: {
        getAll() { return [] },
        setAll() {},
      },
    }
  )
}

/**
 * Tiempo máximo de cada consulta de LECTURA del servidor (páginas y lecturas públicas).
 * Incidente 2026-11-28: sin límite, con el pool de PostgREST saturado, ~410 peticiones del
 * servidor quedaron colgadas ~125 s y nada llegaba a la caché. Con el corte, la consulta falla
 * rápido y quien llama sirve la caché o su respaldo de siempre.
 */
export const SERVIDOR_LECTURA_MS = 10_000

/**
 * Cliente de lectura del servidor: como `createAdminClient()` (service role, sin cookies, `null`
 * sin la clave) pero con `fetch` con tiempo límite. Solo para lecturas de páginas y datos
 * públicos; las escrituras (pedidos, pagos, webhooks) siguen con `createAdminClient()`.
 */
export function createLecturaClient() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) return null
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    serviceRoleKey,
    {
      cookies: {
        getAll() { return [] },
        setAll() {},
      },
      global: { fetch: crearFetchConTiempo({ ms: SERVIDOR_LECTURA_MS, origen: 'servidor' }) },
    }
  )
}
