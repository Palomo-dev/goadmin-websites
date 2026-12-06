/**
 * Caché de la portada publicada en el CDN de Vercel (aprobado por Juan el 28-nov-2026).
 *
 * 30 s fresca + 30 s sirviendo la copia mientras se renueva por detrás = cada tienda ve sus
 * cambios en 60 s como mucho. `Vercel-CDN-Cache-Control` manda sobre el `Cache-Control:
 * private, no-store` que pone Next a la página dinámica, solo para el CDN de Vercel (el
 * navegador no lo ve ni guarda nada).
 *
 * La de 30 s la pone `next.config.js` en `/` (sin `?preview=1`), no el middleware: un header
 * puesto en el middleware no entra en la decisión de caché del CDN sobre la respuesta
 * dinámica de Next (la portada quedaba siempre en MISS). Un host sin tienda no debe
 * guardarse: el middleware reescribe `/` a `RUTA_SITIO_NO_ENCONTRADO`, y esa función
 * responde 404 con `no-store` (una Function gana a next.config.js). Si la base falla al
 * resolver el host, no se reescribe: se deja la caché de 30 s (`stale-if-error`: si hay
 * una portada buena, se sirve hasta 5 min).
 *
 * La llave del CDN es método + host + URL completa (con la consulta) + despliegue. Las
 * cookies no entran en la llave, por eso solo `/`: la portada no lee la sesión ni cookies.
 * Respuestas con `Set-Cookie` (refresco de sesión) el CDN no las guarda.
 */
export const CABECERA_CACHE_PORTADA = 'Vercel-CDN-Cache-Control'

export const CACHE_PORTADA = 'max-age=30, stale-while-revalidate=30, stale-if-error=300'

/** Un host sin tienda no debe quedar guardado en el CDN como portada. */
export const CACHE_PORTADA_NO_GUARDAR = 'no-store'

/**
 * Ruta interna a la que el middleware reescribe la portada de un host sin organización.
 * La URL del visitante sigue siendo `/`. La función responde 404 y no-store.
 */
export const RUTA_SITIO_NO_ENCONTRADO = '/api/sitio-no-encontrado'
