import { unstable_cache } from 'next/cache'
import * as React from 'react'

// React.cache existe en el React del servidor de Next; fuera de él (scripts de verificación con el
// React de node_modules) se usa la función tal cual.
const cachePorPeticion: <F extends (...args: any[]) => any>(f: F) => F =
  typeof (React as { cache?: unknown }).cache === 'function'
    ? ((React as unknown as { cache: <F>(f: F) => F }).cache)
    : (f) => f

/**
 * Caché de datos ESTRUCTURALES del sitio.
 *
 * QUÉ SE CACHEA Y QUÉ NO
 * ----------------------
 * Aquí solo entra lo que cambia cuando un comerciante edita su sitio: la
 * organización, sus páginas, menús, navegación, categorías, sucursales,
 * impuestos y píxeles.
 *
 * NO se cachea nada que dependa de precio, stock o disponibilidad. Servir un
 * precio o un stock viejo en una tienda es un problema comercial peor que el
 * técnico que resolvería. Esas consultas siguen yendo a la base en cada
 * petición, a propósito.
 *
 * POR QUÉ EL CENTINELA DE `undefined`
 * -----------------------------------
 * unstable_cache construye la clave con `JSON.stringify(args)`, y dentro de un
 * array eso convierte `undefined` en `null`. El propio código de Next lo avisa:
 * "stringify is likely not safe here. We will coerce undefined to null which
 * will make the keyspace smaller than the execution space".
 *
 * En este repositorio esa colisión NO es inocua, porque `branchId` tiene tres
 * significados distintos:
 *   undefined -> sin filtro de sucursal (todo el catálogo)
 *   null      -> solo lo que tiene branch_id NULL
 *   number    -> esa sucursal (más lo que tiene branch_id NULL)
 *
 * Sin el centinela, f(org, undefined) y f(org, null) compartirían entrada y un
 * outlet acabaría viendo las categorías de otro. Se sustituye `undefined` por
 * una cadena centinela ANTES de que Next calcule la clave, y se restaura justo
 * antes de invocar la función real, así que el comportamiento no cambia.
 */
const UNDEFINED_SENTINEL = '__undefined__'

// ---------------------------------------------------------------------------
// Protección de la carga (incidente 2026-11-28: pool de PostgREST saturado).
//
// unstable_cache sirve el valor vencido y relanza la carga EN CADA petición mientras siga vencido,
// y una carga que falla no se guarda. Con la base lenta eso multiplicaba las consultas justo cuando
// menos aguantaba (org 358: ~10 consultas de catálogo por visita, 817 llamadas a la RPC de ventas
// en 12 min aunque está cacheada 10 min). Aquí, por instancia y por clave (nombre + argumentos):
//   - una sola carga a la vez: las peticiones concurrentes esperan la misma promesa;
//   - tras un fallo, durante ESPERA_TRAS_FALLO_MS no se vuelve a consultar: se lanza enseguida,
//     unstable_cache sigue sirviendo el valor viejo (si lo hay) y quien llama usa su respaldo de
//     siempre (si no lo hay), igual que ante cualquier fallo de la base.
// ---------------------------------------------------------------------------
export const ESPERA_TRAS_FALLO_MS = 10_000
const MAX_CLAVES_PROTEGIDAS = 500
const cargasEnCurso = new Map<string, Promise<unknown>>()
const ultimoFallo = new Map<string, number>()

export class CargaEnEspera extends Error {
  constructor(nombre: string) {
    super(`[cache] ${nombre}: en espera tras un fallo reciente de la base`)
    this.name = 'CargaEnEspera'
  }
}

function claveProtegida(nombre: string, args: unknown[]): string {
  try {
    return `${nombre}:${JSON.stringify(args)}`
  } catch {
    return `${nombre}:${String(args.length)}`
  }
}

/** Ejecuta `cargar` con una sola carga por clave a la vez y espera tras un fallo. */
export function protegerCarga<R>(nombre: string, args: unknown[], cargar: () => Promise<R>, ahora: () => number = Date.now): Promise<R> {
  const clave = claveProtegida(nombre, args)
  const enCurso = cargasEnCurso.get(clave)
  if (enCurso) return enCurso as Promise<R>
  const fallo = ultimoFallo.get(clave)
  if (fallo !== undefined && ahora() - fallo < ESPERA_TRAS_FALLO_MS) {
    return Promise.reject(new CargaEnEspera(nombre))
  }
  const promesa = (async () => {
    try {
      const r = await cargar()
      ultimoFallo.delete(clave)
      return r
    } catch (err) {
      if (ultimoFallo.size >= MAX_CLAVES_PROTEGIDAS) {
        const masVieja = ultimoFallo.keys().next().value
        if (masVieja !== undefined) ultimoFallo.delete(masVieja)
      }
      ultimoFallo.set(clave, ahora())
      console.warn(`[cache] fallo al cargar ${nombre}; ${ESPERA_TRAS_FALLO_MS / 1000} s sin reintentar en esta instancia`)
      throw err
    } finally {
      cargasEnCurso.delete(clave)
    }
  })()
  cargasEnCurso.set(clave, promesa)
  return promesa
}

/** Solo pruebas. */
export function _reiniciarProteccion() {
  cargasEnCurso.clear()
  ultimoFallo.clear()
}

/** Contenido que edita el comerciante: se quiere ver el cambio pronto. */
export const CONTENT_TTL = 60

/** Ajustes que casi nunca cambian: organización, sucursales, impuestos. */
export const SETTINGS_TTL = 300

export function cacheStructural<A extends any[], R>(
  name: string,
  fn: (...args: A) => Promise<R>,
  revalidate: number = CONTENT_TTL
): (...args: A) => Promise<R> {
  const cached = unstable_cache(
    async (...args: any[]) =>
      protegerCarga(name, args, () => fn(...(args.map((a) => (a === UNDEFINED_SENTINEL ? undefined : a)) as A))),
    // `name` desempata: la clave fija de Next es fn.toString() + keyParts, y dos
    // funciones con el mismo cuerpo colisionarían sin esto.
    [name],
    { revalidate, tags: [name] }
  )

  // React.cache: una misma petición (layout + page + generateMetadata) no repite la lectura.
  return cachePorPeticion((...args: A) =>
    cached(...args.map((a) => (a === undefined ? UNDEFINED_SENTINEL : a)))) as (
    ...args: A
  ) => Promise<R>
}

// ---------------------------------------------------------------------------
// Caché del CATÁLOGO (productos con precio, imágenes y stock).
//
// Por qué existe, a pesar del aviso de arriba: el 2026-09-14 una ráfaga de
// ~35 visitas en 7 s a la portada de una tienda con 4.368 productos tumbó la
// base de datos entera (cada render pedía dos veces 500 productos con sus
// embeds, ~1,8 MB por consulta, sin ninguna caché entre peticiones). Postgres
// dejó de responder y se reinició solo. Servir un stock con 30 s de retraso
// es un problema menor que dejar sin tienda a todas las organizaciones.
//
// Compromiso:
//   - TTL corto (CATALOG_TTL): el stock y el precio se refrescan solos.
//   - Etiqueta por organización (`catalogo-<id>`): el ERP la invalida al
//     editar productos, precios o stock, vía POST /api/revalidate, para que
//     el comerciante vea su cambio al instante sin esperar el TTL.
//   - La disponibilidad real se sigue validando en el checkout contra la base
//     (app/api/orders), no contra esta caché.
//
// Límite a tener presente: Next descarta silenciosamente entradas > 2 MB. Por
// eso las consultas del catálogo usan una lista explícita de columnas y no
// `*` (las columnas `busqueda_*` eran ~1/3 del payload y el sitio no las usa).
// ---------------------------------------------------------------------------

/** Catálogo: productos, precios, imágenes y stock. */
export const CATALOG_TTL = 30

/** Etiqueta de caché del catálogo de una organización. */
export function catalogTag(organizationId: number): string {
  return `catalogo-${organizationId}`
}

/** Etiqueta global: invalida el catálogo de TODAS las organizaciones. */
export const CATALOG_TAG_ALL = 'catalogo'

export function cacheCatalog<A extends any[], R>(
  name: string,
  fn: (...args: A) => Promise<R>,
  // NoInfer: los parámetros se infieren de `fn`, no de este callback.
  organizationIdOf: (...args: NoInfer<A>) => number
): (...args: A) => Promise<R> {
  return (...args: A) => {
    const orgId = organizationIdOf(...args)
    // unstable_cache se construye por llamada porque las etiquetas son fijas
    // en el momento de envolver y aquí dependen de la organización. La clave
    // de caché sigue siendo [name] + args, así que no hay duplicados.
    const cached = unstable_cache(
      async (...inner: any[]) =>
        protegerCarga(name, inner, () => fn(...(inner.map((a) => (a === UNDEFINED_SENTINEL ? undefined : a)) as A))),
      [name],
      { revalidate: CATALOG_TTL, tags: [name, CATALOG_TAG_ALL, catalogTag(orgId)] }
    )
    return cached(...args.map((a) => (a === undefined ? UNDEFINED_SENTINEL : a)))
  }
}
