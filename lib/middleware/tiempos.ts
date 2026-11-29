/**
 * Tiempos del middleware con la base (incidente 2026-11-28: pool de PostgREST saturado, 504 del middleware).
 * Cada consulta a Supabase se corta a MW_CONSULTA_MS; todas las consultas y la sonda de una
 * petición comparten MW_PRESUPUESTO_BD_MS. Si se agota, la petición sigue sin redirigir ni
 * reescribir la sede (fail open). Ningún await del middleware pasa de ~4 s. Modelo: el
 * middleware del ERP (src/lib/supabase/edge-rest.ts, MW_DB_BUDGET_MS = 2,5 s).
 */
export const MW_CONSULTA_MS = 1500
export const MW_PRESUPUESTO_BD_MS = 2500
export const MW_GET_USER_MS = 1500
export const MW_SONDA_MS = 1000

/** ¿La petición trae la cookie de sesión de Supabase (`sb-<ref>-auth-token`, o sus trozos `.0`, `.1`…)? */
export function traeCookieSesion(nombres: readonly string[]): boolean {
  return nombres.some((n) => /^sb-.+-auth-token(\.\d+)?$/.test(n))
}
