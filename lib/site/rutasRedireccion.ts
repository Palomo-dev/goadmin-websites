/**
 * Redirecciones del sitio público (tabla `website_redirects`, editable desde el ERP).
 *
 * Reglas puras, sin red ni Next: las prueba `scripts/verify-404-tienda.mjs`.
 *
 * - `from_path` es una ruta del sitio SIN host y SIN prefijo de sede (`/categorias/slug-viejo`):
 *   la página la ve así después de que el middleware quita `/<sede>`.
 * - `to_path` es una ruta interna de la misma tienda (`/categorias/slug-nuevo`). Nunca otro host:
 *   una fila con `https://…` o `//…` se ignora (no hay redirección abierta a terceros).
 * - Sin fila (o sin tabla) no hay destino: la página responde el 404 de la tienda. Aquí no se
 *   adivina nada por nombre parecido.
 */

/** Ruta canónica para buscar y comparar: con `/` inicial, sin query, ancla ni `/` final. */
export function normalizarRutaRedireccion(ruta: string | null | undefined): string | null {
  if (typeof ruta !== 'string') return null
  let r = ruta.trim()
  if (!r) return null
  const corte = r.search(/[?#]/)
  if (corte >= 0) r = r.slice(0, corte)
  if (!r.startsWith('/')) r = `/${r}`
  // Varias barras seguidas son una sola («//x» no es una ruta de la tienda).
  r = r.replace(/\/{2,}/g, '/')
  if (r.length > 1) r = r.replace(/\/+$/, '')
  try {
    // `/categorias/a%C3%B1o` y `/categorias/año` son la misma ruta.
    r = decodeURI(r)
  } catch {
    // Codificación rota: tal cual.
  }
  return r || '/'
}

/**
 * Destino utilizable o null. Solo rutas internas que empiezan por UNA barra; respeta la query
 * del destino si la trae. Un destino igual al origen se descarta (evita el bucle).
 */
export function destinoSeguro(toPath: string | null | undefined, fromPath: string): string | null {
  if (typeof toPath !== 'string') return null
  const t = toPath.trim()
  if (!t.startsWith('/') || t.startsWith('//') || t.startsWith('/\\')) return null
  if (/[\u0000-\u001f\s]/.test(t)) return null
  const sinConsulta = normalizarRutaRedireccion(t)
  if (!sinConsulta || sinConsulta === normalizarRutaRedireccion(fromPath)) return null
  return t
}

export interface FilaRedireccion {
  to_path: string | null
  branch_id: number | null
}

/**
 * Elige la fila: la de la sede pedida gana a la general (`branch_id` nulo). Sin sede (sitio
 * principal) solo cuentan las generales.
 */
export function elegirRedireccion(filas: FilaRedireccion[] | null | undefined, fromPath: string, branchId: number | null | undefined): string | null {
  if (!Array.isArray(filas) || filas.length === 0) return null
  const sede = branchId ?? null
  const deSede = sede !== null ? filas.find((f) => f.branch_id === sede && destinoSeguro(f.to_path, fromPath)) : undefined
  const general = filas.find((f) => f.branch_id === null && destinoSeguro(f.to_path, fromPath))
  const fila = deSede ?? general
  return fila ? destinoSeguro(fila.to_path, fromPath) : null
}

/**
 * Conserva la query de la visita (UTM de anuncios, `?page=`) cuando el destino no trae la suya.
 * `consulta` es la de `searchParams` de la página.
 */
export function destinoConConsulta(destino: string, consulta?: Record<string, string | string[] | undefined> | null): string {
  if (!consulta || destino.includes('?')) return destino
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(consulta)) {
    if (v === undefined) continue
    for (const valor of Array.isArray(v) ? v : [v]) qs.append(k, valor)
  }
  const s = qs.toString()
  if (!s) return destino
  const [ruta, ancla] = destino.split('#', 2)
  return `${ruta}?${s}${ancla !== undefined ? `#${ancla}` : ''}`
}
