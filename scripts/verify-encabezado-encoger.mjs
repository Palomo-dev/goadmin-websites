/**
 * verify-encabezado-encoger.mjs — al encoger, el encabezado no se estrecha ni deja franjas.
 *
 *   npm run verify:encabezado-encoger
 *
 * El bug (6-dic-2026, Click Boom org 338 y el resto de tiendas con «Al bajar: Encoger»): el
 * envoltorio sticky de SiteHeader recibía `origin-top scale-[0.98]`. Ese transform reducía todo
 * el encabezado, fondo incluido, al 98 %: a 1024 px ~10 px de hueco por lado, a 1280 ~13 px,
 * en celular 390 ~4 px, y el contenido de la página se veía a los lados.
 *
 * Qué comprueba (en el fuente; tolera CRLF):
 * 1. El contrato de «Al bajar» no cambia (modos fijo / ocultar / encoger / ocultar_y_encoger).
 * 2. El envoltorio sticky no aplica scale ni otro transform al encoger; sí marca
 *    data-encabezado-encogido; el ocultar sigue usando -translate-y-full.
 * 3. El encoger compacta en vertical (logo y alto de fila leen --encoger-y; CSS al 100 % de ancho).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = fileURLToPath(new URL('..', import.meta.url))
const leer = (r) => readFileSync(join(raiz, r), 'utf8').replace(/\r\n/g, '\n')
const problemas = []
let casos = 0
const check = (c, m) => { casos++; if (!c) problemas.push(m) }

const mapeo = leer('lib/website/v2/mapeoAjustes.ts')
check(
  /export const SCROLL_ENCABEZADO = \['fijo', 'ocultar_al_bajar', 'encoger', 'ocultar_y_encoger'\] as const/.test(mapeo),
  'mapeoAjustes: SCROLL_ENCABEZADO conserva los cuatro modos',
)
check(/header_scroll: \{ zona: 'header', porDefecto: 'fijo'/.test(mapeo), 'mapeoAjustes: header_scroll sigue en el documento, por defecto fijo')

const hook = leer('components/site/header/useScrollEncabezado.ts')
check(/modo === 'ocultar_al_bajar' \|\| modo === 'encoger' \|\| modo === 'ocultar_y_encoger'/.test(hook), 'useScrollEncabezado: los modos activos no cambiaron')
check(/encogido: encoger && y > 40/.test(hook), 'useScrollEncabezado: encogido sigue activándose al bajar más de 40 px')
check(/export function estiloAltoFilaEncabezado/.test(hook) && /var\(--encoger-y, 1\)/.test(hook), 'useScrollEncabezado: el alto de fila se compacta con --encoger-y')

const siteHeader = leer('components/site/SiteHeader.tsx')
const i = siteHeader.indexOf('function envolverScroll(')
const j = siteHeader.indexOf('function menuLegado(')
check(i > 0 && j > i, 'SiteHeader: existe envolverScroll')
const cuerpo = siteHeader.slice(i, j)
check(/-translate-y-full/.test(cuerpo), 'SiteHeader: ocultar sigue usando -translate-y-full')
check(!/scale-\[0\.98\]/.test(cuerpo) && !/scale-\[/.test(cuerpo) && !/origin-top/.test(cuerpo), 'SiteHeader: el envoltorio sticky no escala al encoger')
check(/data-encabezado-encogido=\{scroll\.encogido \? '' : undefined\}/.test(cuerpo), 'SiteHeader: marca data-encabezado-encogido solo cuando está encogido')
check(/sticky top-0 z-40 w-full/.test(cuerpo), 'SiteHeader: el envoltorio sticky queda a todo el ancho')

const logo = leer('components/site/header/HeaderShared.tsx')
const iLogo = logo.indexOf('export function HeaderLogo(')
const jLogo = logo.indexOf('export function HeaderActions(')
const cuerpoLogo = logo.slice(iLogo, jLogo)
check(/var\(--encoger-y, 1\)/.test(cuerpoLogo), 'HeaderLogo: el alto del logo lee --encoger-y')

const css = leer('app/globals.css')
check(/\[data-encabezado-encogido\] \{\s*--encoger-y: 0\.88;/.test(css), 'globals.css: --encoger-y compacta al encoger')
check(/\[data-encabezado-encogido\][\s\S]{0,200}width: 100%;/.test(css), 'globals.css: las barras encogidas cubren el 100 % del ancho')
check(!/\[data-encabezado-encogido\][\s\S]{0,400}scale\(/.test(css), 'globals.css: el encoger no aplica scale al envoltorio ni a las barras')

const variantes = [
  'components/site/header/HeaderClassic.tsx',
  'components/site/header/HeaderCentered.tsx',
  'components/site/header/HeaderSplit.tsx',
  'components/site/header/HeaderMega.tsx',
  'components/site/header/HeaderMinimal.tsx',
  'components/site/header/HeaderPill.tsx',
  'components/site/header/mobile/FilaLogoMovil.tsx',
  'components/site/header/mobile/HeaderMovilConfigurable.tsx',
]
for (const r of variantes) {
  const f = leer(r)
  check(/estiloAltoFilaEncabezado\(/.test(f), `${r}: la fila usa estiloAltoFilaEncabezado`)
}

if (problemas.length) {
  console.error(`✗ verify-encabezado-encoger: ${problemas.length} de ${casos} fallaron`)
  for (const m of problemas) console.error(`  - ${m}`)
  process.exit(1)
}
console.log(`✓ verify-encabezado-encoger: ${casos} comprobaciones`)
