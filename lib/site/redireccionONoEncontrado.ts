import { notFound, permanentRedirect } from 'next/navigation'
import { createLecturaClient, createPublicClient } from '@/lib/supabase/server'
import { cacheStructural, CONTENT_TTL } from '@/lib/supabase/cache'
import { conPrefijo } from '@/lib/outlet/rutaSitio'
import { destinoConConsulta, elegirRedireccion, normalizarRutaRedireccion, type FilaRedireccion } from '@/lib/site/rutasRedireccion'

/**
 * «Si hay destino configurado, redirección permanente; si no, el 404 de la tienda.»
 *
 * Lo llaman las páginas del sitio cuando lo pedido no existe (categoría inactiva o borrada,
 * producto, página del constructor, ruta suelta). El destino sale SOLO de `website_redirects`
 * (editable en el ERP, por organización y opcionalmente por sede). Sin fila → `notFound()`, que
 * pinta `app/not-found.tsx`: el 404 con la cabecera y el pie de la tienda, en español, noindex.
 *
 * Tabla o columna ausente (migración sin aplicar), base lenta o cualquier error: sin destino.
 * La tienda nunca deja de cargar por esta lectura.
 *
 * Código HTTP: `permanentRedirect` de Next responde 308 (equivalente permanente del 301 para
 * los buscadores; el mismo que ya usan `/productos/<id numérico>` y el middleware).
 */

const avisados = new Set<string>()

async function leerRedireccionUncached(organizationId: number, ruta: string, branchId: number | null): Promise<string | null> {
  try {
    const supabase = createLecturaClient() || createPublicClient()
    let query = supabase
      .from('website_redirects')
      .select('to_path, branch_id')
      .eq('organization_id', organizationId)
      .eq('from_path', ruta)
      .eq('is_active', true)
    query = branchId === null ? query.is('branch_id', null) : query.or(`branch_id.eq.${branchId},branch_id.is.null`)
    const { data, error } = await query.limit(5)
    if (error) {
      // 42P01 / PGRST205: la tabla aún no existe (migración pendiente). Se avisa una vez.
      const clave = String(error.code ?? error.message ?? 'error')
      if (!avisados.has(clave)) {
        avisados.add(clave)
        console.warn('[redirecciones] sin lectura de website_redirects; se responde 404 de la tienda:', clave)
      }
      return null
    }
    return elegirRedireccion((data ?? []) as FilaRedireccion[], ruta, branchId)
  } catch {
    return null
  }
}

const leerRedireccion = cacheStructural('getWebsiteRedirect', leerRedireccionUncached, CONTENT_TTL)

/** Destino configurado para `ruta` (sin prefijo de sede) o null. Nunca lanza. */
export async function destinoRedireccion(organizationId: number, ruta: string, branchId?: number | null): Promise<string | null> {
  const r = normalizarRutaRedireccion(ruta)
  if (!r) return null
  try {
    return await leerRedireccion(organizationId, r, branchId ?? null)
  } catch {
    return null
  }
}

export interface PeticionNoEncontrada {
  organizationId: number
  /** Ruta pedida, sin host ni prefijo de sede: `/categorias/slug`. */
  ruta: string
  branchId?: number | null
  /** `ctx.prefijoSede`: el destino se queda en la sede de la visita. */
  prefijoSede?: string | null
  /** `searchParams` de la página: se conserva en el destino si este no trae query. */
  consulta?: Record<string, string | string[] | undefined> | null
}

/** Redirige (permanente) si hay destino; si no, 404 de la tienda. No vuelve. */
export async function redirigirONoEncontrado(p: PeticionNoEncontrada): Promise<never> {
  const destino = await destinoRedireccion(p.organizationId, p.ruta, p.branchId)
  if (destino) permanentRedirect(destinoConConsulta(conPrefijo(destino, p.prefijoSede ?? ''), p.consulta))
  notFound()
}
