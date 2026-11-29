/**
 * Gancho de `verify-middleware-tiempos.mjs` (no lo uses suelto): en ESM puro, Node no resuelve
 * `next/server` ni `next/cache` (paquete sin `exports`); el build de Next sí. Se apunta al `.js`.
 */
export async function resolve(specifier, context, next) {
  if (/^next\/[a-z-]+$/.test(specifier)) return next(`${specifier}.js`, context)
  return next(specifier, context)
}
