/**
 * Caché en memoria por instancia que aguanta caídas de la base (stale-if-error), para el
 * middleware de la tienda (Edge).
 *
 * - Acierto vigente → el valor, sin consultar.
 * - Vencido o ausente → se consulta UNA vez por clave aunque lleguen muchas peticiones a la vez
 *   (las demás esperan esa misma promesa).
 * - Si la consulta falla o se agota el tiempo:
 *     · con un valor bueno anterior (aunque esté vencido) → se sirve ese valor y se registra
 *       `[middleware] stale <nombre>`; no se vuelve a consultar hasta `ttlNegativoMs`.
 *     · sin valor bueno → se guarda un resultado negativo durante `ttlNegativoMs` (10–15 s) y se
 *       devuelve `null`: la petición sigue sin redirigir ni reescribir (fail open) y las siguientes
 *       no vuelven a colgarse en la misma consulta.
 * - `ttlPorValor` (opcional) acorta o alarga la vigencia según el valor guardado: p. ej. un
 *   «el host no existe» se guarda solo unos segundos y un «sí existe» los minutos de siempre.
 * - Al llegar a `max` entradas se descarta la más vieja (orden de inserción del Map), no todo.
 *
 * Los registros llevan solo el nombre de la caché: nunca hosts, consultas ni valores.
 */

/** Marca que devuelve `cargar` cuando la consulta falló (distinto de un `null` legítimo). */
export const FALLO = Symbol('fallo-consulta')
export type Fallo = typeof FALLO

interface Entrada<V> {
  /** Último valor bueno (si lo hubo). */
  valor?: V
  tieneValor: boolean
  /** Hasta cuándo se responde sin volver a consultar. */
  expira: number
}

export interface OpcionesCache<V = unknown> {
  nombre: string
  ttlMs: number
  ttlNegativoMs?: number
  /** Vigencia de un valor bueno concreto (ms); `undefined` = `ttlMs`. */
  ttlPorValor?: (valor: V) => number | undefined
  max?: number
  /** Reloj (pruebas). */
  ahora?: () => number
}

export const TTL_NEGATIVO_MS = 12_000
export const MAX_ENTRADAS = 500

export class CacheResistente<V> {
  readonly nombre: string
  private readonly ttlMs: number
  private readonly ttlNegativoMs: number
  private readonly ttlPorValor?: (valor: V) => number | undefined
  private readonly max: number
  private readonly ahora: () => number
  private readonly mapa = new Map<string, Entrada<V>>()
  private readonly enCurso = new Map<string, Promise<V | null>>()

  constructor(o: OpcionesCache<V>) {
    this.nombre = o.nombre
    this.ttlMs = o.ttlMs
    this.ttlNegativoMs = o.ttlNegativoMs ?? TTL_NEGATIVO_MS
    this.ttlPorValor = o.ttlPorValor
    this.max = o.max ?? MAX_ENTRADAS
    this.ahora = o.ahora ?? Date.now
  }

  get tamano(): number {
    return this.mapa.size
  }

  /** Valor vigente sin consultar (`undefined` si no hay o está vencido). */
  vigente(clave: string): V | null | undefined {
    const e = this.mapa.get(clave)
    if (!e || this.ahora() >= e.expira) return undefined
    return e.tieneValor ? (e.valor as V) : null
  }

  /**
   * Devuelve el valor de `clave`, consultando con `cargar` si hace falta. `cargar` devuelve el
   * valor (puede ser `null` legítimo: «no hay fila») o `FALLO`. Nunca lanza.
   */
  async obtener(clave: string, cargar: () => Promise<V | Fallo>): Promise<V | null> {
    const actual = this.mapa.get(clave)
    if (actual && this.ahora() < actual.expira) return actual.tieneValor ? (actual.valor as V) : null
    const pendiente = this.enCurso.get(clave)
    if (pendiente) return pendiente
    const promesa = (async (): Promise<V | null> => {
      let resultado: V | Fallo
      try {
        resultado = await cargar()
      } catch {
        resultado = FALLO
      }
      if (resultado !== FALLO) {
        const ttl = this.ttlPorValor?.(resultado) ?? this.ttlMs
        this.guardar(clave, { valor: resultado, tieneValor: true, expira: this.ahora() + ttl })
        return resultado
      }
      const previa = this.mapa.get(clave)
      if (previa?.tieneValor) {
        console.warn(`[middleware] stale ${this.nombre}`)
        this.guardar(clave, { ...previa, expira: this.ahora() + this.ttlNegativoMs })
        return previa.valor as V
      }
      this.guardar(clave, { tieneValor: false, expira: this.ahora() + this.ttlNegativoMs })
      return null
    })()
    this.enCurso.set(clave, promesa)
    try {
      return await promesa
    } finally {
      this.enCurso.delete(clave)
    }
  }

  /** Guarda un valor bueno directamente. */
  fijar(clave: string, valor: V, ttlMs = this.ttlMs) {
    this.guardar(clave, { valor, tieneValor: true, expira: this.ahora() + ttlMs })
  }

  vaciar() {
    this.mapa.clear()
    this.enCurso.clear()
  }

  private guardar(clave: string, entrada: Entrada<V>) {
    // Reinsertar mueve la clave al final: la primera del Map es la más vieja.
    this.mapa.delete(clave)
    while (this.mapa.size >= this.max) {
      const masVieja = this.mapa.keys().next().value
      if (masVieja === undefined) break
      this.mapa.delete(masVieja)
    }
    this.mapa.set(clave, entrada)
  }
}
