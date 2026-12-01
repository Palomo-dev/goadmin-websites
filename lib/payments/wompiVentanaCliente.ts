/**
 * Navegador: abre Wompi en su Widget encima de la tienda (wompiVentana.ts) cuando el servidor lo
 * pidió (`ventanaWompi: true` en la respuesta de /api/checkout/init, según el interruptor «Cobrar
 * dentro de la tienda» del ERP). Si no se puede (sin la marca, URL rara, script sin cargar), devuelve
 * false y quien llama redirige a la URL de siempre.
 *
 * Al terminar la transacción, el Widget llama `open(cb)` con `result.transaction`; la página va a la
 * URL de retorno de siempre con el `id` (/checkout/resultado consulta a Wompi y el webhook confirma).
 * Si el comprador cierra la ventana sin pagar, Wompi no avisa: se queda en la página y puede volver a
 * tocar «Pagar» (reabrirVentanaWompi, la MISMA ventana, sin enlace nuevo).
 */
import { configWompiDesdeUrl, urlResultadoWompi, type ConfigWidgetWompi } from './wompiVentana'
import { VIGENCIA_PEDIDO_EN_VENTANA_MS } from './boldVentana'

export const URL_WIDGET_WOMPI = 'https://checkout.wompi.co/widget.js'

interface InstanciaWompi {
  open: (alTerminar: (resultado: { transaction?: { id?: unknown; status?: unknown } } | undefined) => void) => void
}
type ConstructorWompi = new (config: ConfigWidgetWompi) => InstanciaWompi

function constructorWompi(): ConstructorWompi | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { WidgetCheckout?: ConstructorWompi }
  return typeof w.WidgetCheckout === 'function' ? w.WidgetCheckout : null
}

let cargando: Promise<void> | null = null

/** La última ventana de Wompi abierta en esta página. */
let ventana: { referencia: string; config: ConfigWidgetWompi; instancia: InstanciaWompi; creadaEn: number } | null = null

/** Carga el script del Widget una sola vez; resuelve cuando `WidgetCheckout` existe. */
export function cargarWidgetWompi(): Promise<void> {
  if (constructorWompi()) return Promise.resolve()
  if (cargando) return cargando
  cargando = new Promise<void>((resolve, reject) => {
    const listo = () => (constructorWompi() ? resolve() : reject(new Error('WidgetCheckout no disponible')))
    let script = document.querySelector<HTMLScriptElement>(`script[src="${URL_WIDGET_WOMPI}"]`)
    if (script) {
      script.addEventListener('load', listo, { once: true })
      script.addEventListener('error', () => reject(new Error('No cargó el widget de Wompi')), { once: true })
      setTimeout(() => constructorWompi() && resolve(), 0)
      return
    }
    script = document.createElement('script')
    script.src = URL_WIDGET_WOMPI
    script.async = true
    script.onload = listo
    script.onerror = () => {
      script?.remove()
      reject(new Error('No cargó el widget de Wompi'))
    }
    document.head.appendChild(script)
  }).catch((err) => {
    cargando = null
    throw err
  })
  return cargando
}

function abrir(instancia: InstanciaWompi, config: ConfigWidgetWompi) {
  instancia.open((resultado) => {
    const destino = urlResultadoWompi(config, resultado?.transaction?.id)
    if (destino) window.location.assign(destino)
  })
}

/**
 * Abre el Widget si la respuesta de /api/checkout/init lo pide (`ventanaWompi: true`). false si no
 * (quien llama redirige a `checkoutUrl`, como antes).
 */
export async function abrirWompiEnVentana(datos: { checkoutUrl?: unknown; ventanaWompi?: unknown } | null | undefined): Promise<boolean> {
  if (!datos || datos.ventanaWompi !== true) return false
  const config = configWompiDesdeUrl(datos.checkoutUrl)
  if (!config) return false
  try {
    await cargarWidgetWompi()
    const Wompi = constructorWompi()
    if (!Wompi) return false
    const instancia = new Wompi(config)
    ventana = { referencia: config.reference, config, instancia, creadaEn: Date.now() }
    abrir(instancia, config)
    return true
  } catch (err) {
    console.error('[Wompi] no se pudo abrir la ventana; se redirige', err)
    ventana = null
    return false
  }
}

/** Reabre la MISMA ventana de Wompi de esa referencia (menos de 25 min). false si no hay. */
export function reabrirVentanaWompi(referencia: string | null | undefined, ahora: number = Date.now()): boolean {
  if (!referencia || !ventana || ventana.referencia !== referencia) return false
  if (ahora - ventana.creadaEn > VIGENCIA_PEDIDO_EN_VENTANA_MS) {
    ventana = null
    return false
  }
  try {
    // Un Widget nuevo con la MISMA configuración (misma referencia, monto y firma): no pide otro
    // enlace al servidor y no depende de que Wompi deje abrir dos veces la misma instancia.
    const Wompi = constructorWompi()
    if (!Wompi) return false
    const instancia = new Wompi(ventana.config)
    ventana = { ...ventana, instancia }
    abrir(instancia, ventana.config)
    return true
  } catch (err) {
    console.error('[Wompi] no se pudo reabrir la ventana', err)
    ventana = null
    return false
  }
}
