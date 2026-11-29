/**
 * El encabezado pinta en el HTML sus dos variantes (computador y celular, `[data-hdr-variante]`) y
 * el CSS del punto de corte oculta una. Quien antes tomaba «el primer <header>» del documento ahora
 * toma el que se ve: el de la variante oculta mide 0.
 */
export function encabezadosDelSitio(raiz: ParentNode = document): HTMLElement[] {
  const envolturas = Array.from(raiz.querySelectorAll<HTMLElement>('[data-hdr-variante]'))
  const deVariantes = envolturas
    .map((w) => w.querySelector<HTMLElement>('header'))
    .filter((h): h is HTMLElement => !!h)
  if (deVariantes.length > 0) return deVariantes
  const uno = raiz.querySelector<HTMLElement>('header')
  return uno ? [uno] : []
}

export function encabezadoVisible(raiz: ParentNode = document): HTMLElement | null {
  const todos = encabezadosDelSitio(raiz)
  return todos.find((h) => h.getClientRects().length > 0) ?? todos[0] ?? null
}

/** Botón «Abrir menú» del encabezado que se ve (el de la variante oculta no abre nada). */
export function botonMenuVisible(): HTMLButtonElement | null {
  const botones = Array.from(document.querySelectorAll<HTMLButtonElement>('header button[aria-label="Abrir menú"]'))
  return botones.find((b) => b.getClientRects().length > 0) ?? botones[0] ?? null
}

/** Punto de corte (`data-hdr-bp`) de la variante que se ve. */
export function puntoDeCorteVisible(): string | undefined {
  const envolturas = Array.from(document.querySelectorAll<HTMLElement>('[data-hdr-variante]'))
  const visible = envolturas.find((w) => getComputedStyle(w).display !== 'none')
  return (visible ?? document.querySelector('[data-hdr-bp]'))?.getAttribute('data-hdr-bp') ?? undefined
}
