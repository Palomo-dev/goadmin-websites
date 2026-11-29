/**
 * `fetch` con tiempo límite para los clientes de Supabase (middleware y servidor).
 *
 * POR QUÉ (incidente 2026-11-28, 19:47–19:58 COT)
 * -----------------------------------------------
 * El pool de PostgREST se saturó (PGRST003, p95 de 30 a 125 s). Los clientes de Supabase de la
 * tienda no tenían tiempo límite: el middleware se quedaba esperando hasta que Vercel lo mataba a
 * los 25 s (504 MIDDLEWARE_INVOCATION_TIMEOUT) y las páginas del servidor quedaban colgadas ~2 min.
 * Como ninguna consulta terminaba, nada llegaba a la caché y cada visita volvía a lanzar todo.
 *
 * Aquí cada petición a Supabase se corta a los `ms` (o antes, si se acaba el presupuesto de la
 * petición) y se registra una línea corta, sin datos sensibles:
 *   [middleware] timeout supabase <tabla> <ms>
 * El cliente de Supabase recibe el error como una petición abortada (sin los reintentos automáticos
 * de postgrest-js): quien llama decide (fail open, valor viejo de la caché…). Cero reintentos. Modelo: go-admin-erp/src/lib/supabase/edge-rest.ts.
 */

/** Presupuesto compartido por varias consultas de una misma petición (como MW_DB_BUDGET_MS del ERP). */
export interface PresupuestoBase {
  /** Momento (Date.now()) en que se acaba el presupuesto. */
  fechaLimite: number
}

export function crearPresupuesto(ms: number): PresupuestoBase {
  return { fechaLimite: Date.now() + ms }
}

/** Milisegundos que quedan del presupuesto (0 si se agotó). Sin presupuesto, Infinity. */
export function restante(presupuesto?: PresupuestoBase | null): number {
  if (!presupuesto) return Infinity
  return Math.max(0, presupuesto.fechaLimite - Date.now())
}

/**
 * Error de tiempo agotado. Se llama `AbortError` A PROPÓSITO: postgrest-js (supabase-js 2.10x)
 * reintenta solo los GET/HEAD que fallan por red, hasta 3 veces con esperas de 1, 2 y 4 s, salvo
 * que el error sea `AbortError`. Con la base saturada esos reintentos multiplicaban por 4 las
 * consultas y alargaban cada una ~8,5 s. Aquí: cero reintentos, como el middleware del ERP.
 */
export class TiempoAgotadoSupabase extends Error {
  readonly code = 'ABORT_ERR'
  constructor(public recurso: string, public ms: number) {
    super(`timeout supabase ${recurso} ${ms}`)
    this.name = 'AbortError'
  }
}

/** Fallo de red sin reintentos (mismo motivo: postgrest-js no reintenta un `AbortError`). */
export class FalloRedSupabase extends Error {
  readonly code = 'ABORT_ERR'
  constructor(public recurso: string, causa: unknown) {
    super(`fallo de red supabase ${recurso}: ${causa instanceof Error ? causa.message : String(causa)}`)
    this.name = 'AbortError'
  }
}

/** `rest/v1/<tabla>`, `rpc/<función>`, `auth/<ruta>`… Nunca la consulta ni los valores. */
export function recursoDeUrl(url: string): string {
  try {
    const { pathname } = new URL(url)
    const rest = pathname.match(/\/rest\/v1\/(rpc\/[^/?]+|[^/?]+)/)
    if (rest) return rest[1]
    const auth = pathname.match(/\/auth\/v1\/([^/?]+)/)
    if (auth) return `auth/${auth[1]}`
    const storage = pathname.match(/\/storage\/v1\/([^/?]+)/)
    if (storage) return `storage/${storage[1]}`
    return 'otro'
  } catch {
    return 'otro'
  }
}

function urlDe(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return (input as Request).url
}

export interface OpcionesFetchConTiempo {
  /** Tiempo máximo por petición. */
  ms: number
  /** Etiqueta del registro: `middleware`, `servidor`… */
  origen: string
  /** Presupuesto total de la petición: el corte es el menor entre `ms` y lo que quede. */
  presupuesto?: PresupuestoBase | null
  /** Se llama una vez por cada tiempo agotado (p. ej. para avisar a la observabilidad). */
  alAgotar?: (recurso: string, ms: number) => void
  /** `fetch` de base (pruebas). Por defecto el global del momento de la llamada. */
  fetchBase?: typeof fetch
}

/**
 * Devuelve un `fetch` para `createServerClient(..., { global: { fetch } })`.
 * Respeta la señal que ya traiga la petición (la del propio cliente, si la hay).
 */
export function crearFetchConTiempo(opciones: OpcionesFetchConTiempo): typeof fetch {
  const { ms, origen, presupuesto, alAgotar } = opciones
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const base = opciones.fetchBase ?? globalThis.fetch
    const recurso = recursoDeUrl(urlDe(input))
    const limite = Math.min(ms, restante(presupuesto))
    if (limite <= 0) {
      console.warn(`[${origen}] timeout supabase ${recurso} 0 (presupuesto agotado)`)
      alAgotar?.(recurso, 0)
      throw new TiempoAgotadoSupabase(recurso, 0)
    }
    const controlador = new AbortController()
    const externa = init?.signal ?? (typeof input === 'object' && 'signal' in (input as Request) ? (input as Request).signal : null)
    const reenviar = () => controlador.abort(externa?.reason)
    if (externa) {
      if (externa.aborted) controlador.abort(externa.reason)
      else externa.addEventListener('abort', reenviar, { once: true })
    }
    let agotado = false
    let temporizador: ReturnType<typeof setTimeout> | undefined
    // La carrera garantiza el corte aunque el `fetch` de base ignore la señal.
    const corte = new Promise<never>((_, rechazar) => {
      temporizador = setTimeout(() => {
        agotado = true
        controlador.abort(new TiempoAgotadoSupabase(recurso, limite))
        rechazar(new TiempoAgotadoSupabase(recurso, limite))
      }, limite)
    })
    try {
      return await Promise.race([base(input, { ...init, signal: controlador.signal }), corte])
    } catch (err) {
      if (agotado) {
        console.warn(`[${origen}] timeout supabase ${recurso} ${limite}`)
        alAgotar?.(recurso, limite)
        throw new TiempoAgotadoSupabase(recurso, limite)
      }
      // La señal del propio llamador: se respeta tal cual.
      if (externa?.aborted) throw err
      throw new FalloRedSupabase(recurso, err)
    } finally {
      clearTimeout(temporizador)
      externa?.removeEventListener('abort', reenviar)
    }
  }) as typeof fetch
}

/**
 * Corta una promesa a los `ms` (para `auth.getUser()` y otras llamadas compuestas). Si se agota,
 * resuelve `alAgotar` en vez de lanzar: el llamador sigue (fail open).
 */
export async function conTope<T, F>(promesa: Promise<T>, ms: number, alAgotar: F): Promise<T | F> {
  let temporizador: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promesa,
      new Promise<F>((resolver) => {
        temporizador = setTimeout(() => resolver(alAgotar), Math.max(0, ms))
      }),
    ])
  } finally {
    clearTimeout(temporizador)
  }
}
