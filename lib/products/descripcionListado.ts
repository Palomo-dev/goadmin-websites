import { textoPlano } from '@/lib/texto/textoPlano'

/**
 * Descripción de los productos de los LISTADOS (portada, ofertas, cuadrículas), recortada.
 *
 * Por qué: Next guarda en su caché de datos solo entradas de hasta 2 MB
 * (`JSON.stringify(entrada).length`, y el resultado va serializado dos veces). Las 500 primeras de
 * tiendas con descripciones largas pasaban de ese tope (org 358: ~1,64 MB de filas, 0,6 MB solo de
 * descripciones, antes del enriquecido y de la doble serialización): la entrada no se guardaba y
 * cada visita volvía a consultar el catálogo entero a la base.
 *
 * En un listado la descripción solo se ve en la vista rápida (`line-clamp-5`, unas 5 líneas) y en
 * el avance de la carta; la ficha del producto lee la descripción completa con su propia consulta.
 * Se pasa a texto plano (la misma regla con la que se pinta) y se corta en `MAX_DESCRIPCION_LISTADO`
 * caracteres, holgado para esas 5 líneas: lo que se ve no cambia.
 */
export const MAX_DESCRIPCION_LISTADO = 700

export function recortarDescripcion(descripcion: unknown): unknown {
  if (typeof descripcion !== 'string' || descripcion.length <= MAX_DESCRIPCION_LISTADO) return descripcion
  const plano = textoPlano(descripcion)
  if (plano.length <= MAX_DESCRIPCION_LISTADO) return plano
  return `${plano.slice(0, MAX_DESCRIPCION_LISTADO).trimEnd()}…`
}

export function recortarDescripciones<T>(productos: T[]): T[] {
  if (!Array.isArray(productos)) return productos
  return productos.map((p) => {
    const d = (p as { description?: unknown } | null)?.description
    if (typeof d !== 'string' || d.length <= MAX_DESCRIPCION_LISTADO) return p
    return { ...(p as object), description: recortarDescripcion(d) } as T
  })
}
