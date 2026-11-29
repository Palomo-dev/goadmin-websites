/**
 * «Diseño de celular por debajo de» (mobile_breakpoint): el ancho lo decide SiteHeader con JS, pero
 * las variantes traen clases `md:` fijas (768). Con otro breakpoint, este CSS acotado al envoltorio
 * hace que lo que muestra/oculta `md:` siga al breakpoint elegido. Con 768 (lo de hoy) no hay CSS
 * ni envoltorio: el árbol queda igual.
 */
export const BREAKPOINT_HEADER_HOY = 768

export type ModoBreakpoint = 'movil' | 'escritorio'

const DISPLAYS = ['flex', 'block', 'inline-flex', 'grid', 'inline-block'] as const

export function cssBreakpointHeader(breakpoint: number, modo: ModoBreakpoint): string | null {
  if (breakpoint === BREAKPOINT_HEADER_HOY) return null
  const s = `[data-hdr-bp="${modo}"]`
  const reglas: string[] = []
  if (modo === 'movil') {
    // Celular elegido aunque el ancho sea ≥768: lo `md:hidden` se ve y lo `hidden md:*` no.
    reglas.push(`${s} .md\\:hidden:not(.hidden){display:block}`)
    for (const d of DISPLAYS) reglas.push(`${s} .${d}.md\\:hidden:not(.hidden){display:${d}}`)
    reglas.push(`${s} ${DISPLAYS.map((d) => `.hidden.md\\:${d}`).join(',' + s + ' ')}{display:none}`)
  } else {
    // Computador elegido aunque el ancho sea <768: lo `hidden md:*` se ve y lo `md:hidden` no.
    for (const d of DISPLAYS) reglas.push(`${s} .hidden.md\\:${d}{display:${d}}`)
    reglas.push(`${s} .md\\:hidden{display:none}`)
    // Computador por debajo de 768 (breakpoint 640): las filas de escritorio fueron pensadas para
    // ≥768. El menú cede ancho y se desliza en vez de empujar los íconos fuera de la pantalla.
    if (breakpoint < BREAKPOINT_HEADER_HOY) {
      reglas.push(
        `@media (max-width:${BREAKPOINT_HEADER_HOY - 0.02}px){${s} header nav,${s} header .flex-1{min-width:0}` +
          `${s} header nav{overflow-x:auto;scrollbar-width:none}${s} header nav>*{flex-shrink:0}}`,
      )
    }
  }
  return reglas.join('\n')
}

/** Alto de la barra tipo app (MobileBottomNav), el mismo que reserva al montarse. */
export const ALTO_BARRA_APP = '4.25rem'
export const ALTO_BARRA_APP_FLOTANTE = '5.75rem'

/**
 * Las dos variantes del encabezado (computador y celular) salen del servidor; este CSS muestra una
 * u otra según el punto de corte guardado (`mobile_breakpoint`), sin esperar a JavaScript:
 *  - `[data-hdr-variante]` no tiene caja (`display: contents`), como el envoltorio de antes.
 *  - Por debajo del punto de corte se oculta la de computador; desde el punto de corte, la de celular
 *    y las barras fijas de abajo que pinta el encabezado del celular (también si salieron del
 *    envoltorio por el portal de «Al bajar»).
 *  - Dentro de cada variante, lo `md:` sigue al punto de corte (cssBreakpointHeader).
 *  - Hueco de la barra tipo app desde el primer pintado (antes lo ponía un efecto al hidratar).
 */
export function cssVariantesEncabezado(breakpoint: number): string {
  const bp = Number.isFinite(breakpoint) && breakpoint > 0 ? Math.round(breakpoint) : BREAKPOINT_HEADER_HOY
  const max = bp - 0.02
  const tope = Math.min(bp, 1024) - 0.02
  const raiz = 'html:not([data-pagina-menu="sin-menu"]) body:not(.con-barra-app) [data-raiz-sitio]'
  const reglas = [
    '[data-hdr-variante]{display:contents}',
    `@media (max-width:${max}px){[data-hdr-variante="escritorio"]{display:none}}`,
    `@media (min-width:${bp}px){[data-hdr-variante="movil"]{display:none}nav[data-barra-app],nav[data-barra-inferior="pestanas"]{display:none!important}}`,
    `@media (max-width:${tope}px){${raiz}:has(nav[data-barra-app]:not([data-flotante])){padding-bottom:calc(${ALTO_BARRA_APP} + env(safe-area-inset-bottom))}` +
      `${raiz}:has(nav[data-barra-app][data-flotante]){padding-bottom:calc(${ALTO_BARRA_APP_FLOTANTE} + env(safe-area-inset-bottom))}}`,
  ]
  const movil = cssBreakpointHeader(bp, 'movil')
  const escritorio = cssBreakpointHeader(bp, 'escritorio')
  if (movil) reglas.push(movil)
  if (escritorio) reglas.push(escritorio)
  return reglas.join('\n')
}

/**
 * Script en línea, justo después del encabezado en el HTML del servidor: mide el encabezado que se
 * ve (el de la variante que muestra el CSS) y deja `--header-h` en la raíz del sitio antes del primer
 * pintado. Sin raíz o sin encabezado visible no hace nada (queda el respaldo de 72 px). Después,
 * OrganizationLayoutCliente sigue midiendo con ResizeObserver.
 */
export const SCRIPT_ALTO_ENCABEZADO =
  '(function(){try{var s=document.currentScript,r=s&&s.closest("[data-raiz-sitio]");if(!r)return;' +
  'var w=r.querySelectorAll("[data-hdr-variante]");for(var i=0;i<w.length;i++){var h=w[i].querySelector("header");' +
  'if(h&&h.getClientRects().length){var a=h.getBoundingClientRect().height;if(a>0)r.style.setProperty("--header-h",a+"px");return}}}catch(e){}})()'
