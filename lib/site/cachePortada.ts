/**
 * Caché de la portada publicada en el CDN de Vercel (aprobado por Juan el 28-nov-2026).
 *
 * 30 s fresca + 30 s sirviendo la copia mientras se renueva por detrás = cada tienda ve sus
 * cambios en 60 s como mucho. `Vercel-CDN-Cache-Control` manda sobre el `Cache-Control:
 * private, no-store` que pone Next a la página dinámica, solo para el CDN de Vercel (el
 * navegador no lo ve ni guarda nada).
 *
 * La pone el middleware, no `next.config.js`, para no guardar una portada de «Sitio no
 * encontrado»: esa cabecera en la config se aplicaba a todo `/` (también a un 200 o un 404
 * sin tienda). Un host con tienda sigue igual; un host sin tienda, o una portada con
 * `?preview=1`, no se guarda. Si la base falla al resolver el host, se deja la caché de
 * siempre (`stale-if-error`: si hay una portada buena, se sirve hasta 5 min).
 *
 * La llave del CDN es método + host + URL completa (con la consulta) + despliegue. Las
 * cookies no entran en la llave, por eso solo `/`: la portada no lee la sesión ni cookies.
 * Respuestas con `Set-Cookie` (refresco de sesión) el CDN no las guarda.
 */
export const CABECERA_CACHE_PORTADA = 'Vercel-CDN-Cache-Control'

export const CACHE_PORTADA = 'max-age=30, stale-while-revalidate=30, stale-if-error=300'

/** Un host sin tienda no debe quedar guardado en el CDN como portada. */
export const CACHE_PORTADA_NO_GUARDAR = 'no-store'
