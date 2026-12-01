/**
 * verify-pestanas-ficha — pestañas reales de la ficha (Figma «Ficha — pestañas reales»,
 * 3255-99475, aprobado el 2026-11-25).
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning \
 *     --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-pestanas-ficha.mjs
 *
 * Sin dependencias ni base de datos. Comprueba:
 * 1. Qué pestañas aparecen (plan de la ficha y contenido medido), cuál abre primero, #… → pestaña,
 *    teclado, «Reseñas (N)» sin «(0)» y sin JavaScript apiladas (reglas puras de anclasFicha.ts).
 * 2. El contrato del bloque (`product_anchor_nav · tabs`): las claves de siempre se leen igual y
 *    las nuevas valen el diseño aprobado.
 * 3. La línea corta de envío junto al botón, con datos reales (sin datos, no sale).
 * 4. Fuente: una sola pieza de pestañas en la tienda, accesibilidad y que tocar una pestaña no
 *    mueve la página ni cambia la dirección.
 * 5. Descripción × pestañas (queja del dueño, 2026-11-26: «quitaste opciones»): las 4 formas de
 *    «Descripción de Producto» (Texto con «Ver más», Pestañas, Acordeón, Ficha en tabla) con y sin
 *    «Pestañas de la ficha», en computador y celular. Reglas puras (modo por pantalla, partes =
 *    pestañas guardadas, partes sin bloque) y render con react-dom/server de la descripción y del
 *    bloque: lo guardado hoy (sin `tabs_style`) se pinta IGUAL que HEAD; cada forma pinta todas
 *    sus partes una sola vez.
 *
 * Las fuentes se leen tolerando CRLF.
 */

import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const fuente = async (ruta) => (await readFile(join(ROOT, ruta), 'utf8')).replace(/\r\n/g, '\n')

let total = 0
const fallos = []
function check(cond, nombre) {
  total += 1
  if (!cond) fallos.push(nombre)
}
function igual(a, b, nombre) {
  const ok = JSON.stringify(a) === JSON.stringify(b)
  check(ok, ok ? nombre : `${nombre}\n      esperado ${JSON.stringify(b)}\n      obtenido ${JSON.stringify(a)}`)
}

// ─── Carga de los módulos puros (sin alias @/) ──────────────────────────────────────────────
const dir = join(ROOT, '.verify-pestanas-ficha-tmp')
await rm(dir, { recursive: true, force: true })
await mkdir(dir)
async function cargar(ruta, nombre, reemplazos = []) {
  let js = stripTypeScriptTypes(await fuente(ruta), { mode: 'strip' }).replace(/^import\s+type[^\n]*\n/gm, '')
  for (const [de, a] of reemplazos) {
    if (!js.includes(de)) throw new Error(`${nombre}: no encontré «${de}»`)
    js = js.replace(de, a)
  }
  await writeFile(join(dir, nombre), js)
  return import(pathToFileURL(join(dir, nombre)).href)
}
let anclas, contrato, ficha
try {
  anclas = await cargar('components/sections/product-detail/anclasFicha.ts', 'anclasFicha.mjs')
  contrato = await cargar('lib/website/v2/contrato/seccionesTienda.ts', 'seccionesTienda.mjs')
  ficha = await cargar('components/sections/product-detail/fichaTienda.ts', 'fichaTienda.mjs', [
    ["from '@/lib/website/v2/contrato/seccionesTienda'", "from './seccionesTienda.mjs'"],
  ])
} finally {
  await rm(dir, { recursive: true, force: true })
}

// ─── 1a. Qué pestañas aparecen: el plan de la ficha ─────────────────────────────────────────
const sec = (id, section_type, content = {}) => ({ id, section_type, content })
// La ficha de la plantilla que usa hoy el bloque (Moderna): envío y beneficios arriba, la barra,
// descripción, características (con su título) y reseñas.
const moderna = [
  sec('g', 'product_gallery'), sec('i', 'product_info'), sec('a', 'product_actions'),
  sec('e', 'product_shipping'), sec('b', 'product_benefits'), sec('n', 'product_anchor_nav'),
  sec('d', 'product_description'), sec('s', 'product_specs', { title: 'Características' }),
  sec('r', 'product_reviews'), sec('x', 'related_products'),
]
{
  const plan = ficha.planPestanasFicha(moderna)
  igual(plan.items.map((p) => p.target), ['product_description', 'product_specs', 'product_shipping', 'product_reviews'], 'Moderna: Descripción, Características, Envío y devoluciones, Reseñas')
  igual(plan.items.map((p) => p.label), ['Descripción', 'Características', 'Envío y devoluciones', 'Reseñas'], 'nombres del diseño aprobado')
  igual(plan.items.map((p) => p.seccion.id), ['d', 's', 'e', 'r'], 'cada pestaña con su bloque')
  check(!plan.items.some((p) => p.target === 'product_info'), '«Resumen» deja de ser pestaña (título, precio y Comprar siguen arriba)')
  check(!plan.items.some((p) => p.target === 'product_benefits'), 'Beneficios se quedan arriba, junto al botón')
}
// Panorama (sin bloque de envío): sin pestaña de envío.
{
  const panorama = [sec('g', 'product_gallery'), sec('i', 'product_info'), sec('n', 'product_anchor_nav'), sec('s', 'product_specs'), sec('a', 'product_actions'), sec('b', 'product_benefits'), sec('d', 'product_description'), sec('r', 'product_reviews')]
  igual(ficha.planPestanasFicha(panorama).items.map((p) => p.target), ['product_description', 'product_specs', 'product_reviews'], 'Panorama: sin bloque de envío, sin pestaña de envío')
}
// Reseñas apagadas (bloque oculto = fuera de la lista de visibles): la pestaña no aparece.
igual(ficha.planPestanasFicha(moderna.filter((s) => s.section_type !== 'product_reviews')).items.map((p) => p.target), ['product_description', 'product_specs', 'product_shipping'], 'reseñas apagadas: sin pestaña «Reseñas»')
// Sin bloque de pestañas: la ficha de siempre.
igual(ficha.planPestanasFicha(moderna.filter((s) => s.section_type !== 'product_anchor_nav')), null, 'sin bloque de pestañas: ninguna pestaña')
// Pestañas configuradas en el editor: orden, nombres y cuáles (las claves de siempre).
{
  const propias = { items: [{ label: 'Opiniones', target: 'product_reviews' }, { label: 'Detalle', target: 'product_description' }, { label: 'Resumen', target: 'product_info' }] }
  const plan = ficha.planPestanasFicha(moderna.map((s) => (s.id === 'n' ? sec('n', 'product_anchor_nav', propias) : s)))
  igual(plan.items.map((p) => [p.label, p.target]), [['Opiniones', 'product_reviews'], ['Detalle', 'product_description']], 'orden y nombres del editor; «Resumen» guardado no se pinta')
  igual(plan.items.map((p) => p.seccion.id), ['r', 'd'], 'los bloques sin pestaña (características, envío) se quedan en su sitio')
}
// Pestañas sin tocar: el título propio del bloque nombra su pestaña.
{
  const conTitulos = moderna.map((s) => (s.id === 'e' ? sec('e', 'product_shipping', { title: 'Despachos' }) : s.id === 'd' ? sec('d', 'product_description', { title_description: 'Sobre la pieza' }) : s))
  igual(ficha.planPestanasFicha(conTitulos).items.map((p) => p.label), ['Sobre la pieza', 'Características', 'Despachos', 'Reseñas'], 'títulos propios de los bloques en sus pestañas')
}
check(ficha.tituloPropioBloque('product_shipping', { title: '   ' }) === null, 'título en blanco = sin título propio')

// ─── 1b. Cuáles se ven, cuál abre, sin JavaScript ───────────────────────────────────────────
const items = [{ id: 'product_description' }, { id: 'product_specs' }, { id: 'product_shipping' }, { id: 'product_reviews' }]
igual(anclas.pestanasConContenido(items, null).map((p) => p.id), items.map((p) => p.id), 'sin medir (servidor): todas')
igual(
  anclas.pestanasConContenido(items, { product_description: true, product_specs: false, product_shipping: true, product_reviews: true }).map((p) => p.id),
  ['product_description', 'product_shipping', 'product_reviews'],
  'características sin datos (bloque de 0 px): sin pestaña',
)
igual(anclas.pestanasConContenido(items, { product_specs: true }).map((p) => p.id), ['product_specs'], 'sin medir = sin contenido')
const sinDescripcion = anclas.pestanasConContenido(items, { product_description: false, product_specs: true, product_shipping: true, product_reviews: true })
igual(anclas.pestanaActivaValida('', sinDescripcion), 'product_specs', 'abre la primera con contenido')
igual(anclas.pestanaActivaValida('product_reviews', sinDescripcion), 'product_reviews', 'la elegida se queda')
igual(anclas.pestanaActivaValida('product_description', sinDescripcion, 'product_shipping'), 'product_shipping', 'la preferida si la elegida no tiene contenido')
igual(anclas.pestanaActivaValida('x', []), '', 'sin pestañas, ninguna')

const modo = (o) => anclas.modoPestanas({ hidratado: true, cantidad: 4, escritorio: true, celular: 'acordeon', ...o })
igual(modo({ hidratado: false }), 'apiladas', 'sin JavaScript: apiladas (nada escondido)')
igual(modo({ hidratado: false, escritorio: false }), 'apiladas', 'sin JavaScript en el celular: apiladas')
igual(modo({}), 'pestanas', 'computador: pestañas')
igual(modo({ escritorio: false }), 'acordeon', 'celular: acordeón (aprobado)')
igual(modo({ escritorio: false, celular: 'pestanas' }), 'pestanas', 'celular con «Pestañas» elegido en el editor')
igual(modo({ cantidad: 1 }), 'apiladas', 'una sola pestaña: sin barra, el bloque con su título')
igual(modo({ cantidad: 1, escritorio: false }), 'apiladas', 'una sola en el celular: sin acordeón')
igual(modo({ estilo: 'acordeon' }), 'acordeon', 'estilo «Acordeón» de la descripción: acordeón también en el computador')

// Acordeón: varias abiertas a la vez.
igual(anclas.alternarAbierta(['product_description'], 'product_reviews', true), ['product_description', 'product_reviews'], 'abrir Reseñas no cierra Descripción')
igual(anclas.alternarAbierta(['product_description', 'product_reviews'], 'product_description', true), ['product_reviews'], 'cerrar una deja las demás')
igual(anclas.alternarAbierta(['product_description'], 'product_reviews', false), ['product_reviews'], 'sin «varias»: una a la vez')
igual(anclas.abrirEnAcordeon(['product_reviews'], 'product_reviews', true), ['product_reviews'], 'abrir una ya abierta no la cierra')

// ─── 1c. #… → pestaña ───────────────────────────────────────────────────────────────────────
const ids = items.map((p) => p.id)
for (const [hash, esperado] of [
  ['#resenas', 'product_reviews'],
  ['#Reseñas', 'product_reviews'],
  ['#rese%C3%B1as', 'product_reviews'],
  ['#opiniones', 'product_reviews'],
  ['#product_reviews', 'product_reviews'],
  ['#product-reviews', 'product_reviews'],
  ['#envio', 'product_shipping'],
  ['#envío-y-devoluciones', 'product_shipping'],
  ['#caracteristicas', 'product_specs'],
  ['#especificaciones', 'product_specs'],
  ['#descripcion', 'product_description'],
  ['product_reviews', 'product_reviews'],
]) igual(anclas.pestanaDeHash(hash, ids), esperado, `${hash} → ${esperado}`)
igual(anclas.pestanaDeHash('#preguntas', ids), null, '#preguntas sin pestaña de preguntas: nada')
igual(anclas.pestanaDeHash('#resenas', ['product_description']), null, '#resenas con reseñas apagadas: nada')
igual(anclas.pestanaDeHash('', ids), null, 'sin hash: nada')
igual(anclas.pestanaDeHash('#%E0%A4%A', ids), null, 'hash mal codificado: nada (sin error)')
igual(anclas.pestanaDeHash('#envio', ['descripcion', 'envio']), 'envio', 'partes de la descripción también')
igual(ids.map(anclas.idDomPestana), ['descripcion', 'caracteristicas', 'envio', 'resenas'], 'id de cada bloque en la página (destino de #… sin JavaScript)')
check(new Set(ids.map(anclas.idDomPestana)).size === ids.length, 'ids de bloque sin repetir')

// ─── 1d. Teclado y «Reseñas (N)» ────────────────────────────────────────────────────────────
igual(anclas.siguientePorTecla('ArrowRight', 'product_specs', ids), 'product_shipping', '→ siguiente')
igual(anclas.siguientePorTecla('ArrowRight', 'product_reviews', ids), 'product_description', '→ en la última vuelve a la primera')
igual(anclas.siguientePorTecla('ArrowLeft', 'product_description', ids), 'product_reviews', '← en la primera va a la última')
igual(anclas.siguientePorTecla('Home', 'product_shipping', ids), 'product_description', 'Inicio: la primera')
igual(anclas.siguientePorTecla('End', 'product_description', ids), 'product_reviews', 'Fin: la última')
igual(anclas.siguientePorTecla('Tab', 'product_description', ids), null, 'Tab: lo del navegador (entra al panel)')
igual(anclas.siguientePorTecla('ArrowRight', 'x', []), null, 'sin pestañas: nada')
igual(anclas.etiquetaConConteo('Reseñas', 12), 'Reseñas (12)', '«Reseñas (12)»')
igual(anclas.etiquetaConConteo('Reseñas', 1250), 'Reseñas (1.250)', 'miles con punto')
igual(anclas.etiquetaConConteo('Reseñas', 0), 'Reseñas', 'sin reseñas: «Reseñas» sin «(0)»')
igual(anclas.etiquetaConConteo('Opiniones', null), 'Opiniones', 'sin cuenta: el nombre tal cual')

// Bajar hasta la barra (estrellas, «Ver detalles», #…): bajo el encabezado fijo.
igual(anclas.destinoSaltoAncla({ topDestino: 900, scrollY: 0, alturaEncabezado: 72, alturaPestanas: 0, pestanasEncima: false }), 900 - 72 - 16, 'la barra queda justo bajo el encabezado')

// ─── 2. Contrato del bloque ─────────────────────────────────────────────────────────────────
{
  const def = contrato.normalizarPestanasAncla(null)
  igual(def.items, [
    { label: 'Descripción', target: 'product_description' },
    { label: 'Características', target: 'product_specs' },
    { label: 'Envío y devoluciones', target: 'product_shipping' },
    { label: 'Reseñas', target: 'product_reviews' },
  ], 'por defecto: las cuatro del diseño aprobado')
  check(def.sticky === false, 'por defecto la barra no es fija')
  check(def.celular === 'acordeon', 'por defecto, acordeón en el celular')
  check(contrato.normalizarPestanasAncla({ sticky: true }).sticky === true, 'un `sticky: true` guardado se respeta')
  check(contrato.normalizarPestanasAncla({ mobile_mode: 'pestanas' }).celular === 'pestanas', 'mobile_mode: pestanas')
  check(contrato.normalizarPestanasAncla({ mobile_mode: 'otra' }).celular === 'acordeon', 'mobile_mode desconocido: acordeón')
  igual(contrato.normalizarPestanasAncla({ items: [{ label: 'Resumen', target: 'product_info' }] }).items, [{ label: 'Resumen', target: 'product_info' }], 'las pestañas guardadas se leen igual que antes')
  igual(contrato.CLAVES_SECCION_TIENDA['product_anchor_nav.tabs'], ['items', 'sticky', 'mobile_mode'], 'claves del bloque')
  for (const d of contrato.DESTINOS_PESTANA_FICHA) check(contrato.DESTINOS_ANCLA.includes(d), `${d} también es destino de siempre`)
  check(!contrato.esDestinoPestanaFicha('product_info') && !contrato.esDestinoPestanaFicha('product_benefits') && contrato.esDestinoPestanaFicha('product_reviews'), 'solo los bloques con contenido de panel son pestaña')
}

// ─── 3. Línea corta de envío ────────────────────────────────────────────────────────────────
{
  const r = (o) => anclas.resumenEnvioFicha({ envioActivo: true, umbralSitio: null, zonas: [], ...o })
  igual(r({ umbralSitio: '100000.00' }), { envioGratis: 'Envío gratis desde $ 100.000', llega: null, umbral: 100000 }, 'umbral del sitio (numeric de Postgres llega como texto)')
  igual(r({}), { envioGratis: null, llega: null, umbral: null }, 'sin datos: no sale nada')
  igual(r({ umbralSitio: 100000, envioActivo: false }).envioGratis, null, 'envío apagado: sin línea')
  const zonas = [
    { min_minutos: 2 * 1440, max_minutos: 4 * 1440, envio_gratis_desde: 150000 },
    { min_minutos: 3 * 1440, max_minutos: 8 * 1440, envio_gratis_desde: 200000 },
  ]
  igual(r({ umbralSitio: 100000, zonas }), { envioGratis: 'Envío gratis desde $ 200.000', llega: 'Llega en 2 a 8 días', umbral: 200000 }, 'con zonas: la más alta (cierta en cualquier ciudad) y del menor al mayor plazo')
  igual(r({ umbralSitio: 100000, zonas: [zonas[0], { ...zonas[1], envio_gratis_desde: null }] }).envioGratis, null, 'una zona sin envío gratis: no se promete')
  igual(r({ zonas: [{ min_minutos: 45, max_minutos: 60, envio_gratis_desde: null }] }).llega, 'Llega en 45 a 60 min', 'domicilio en minutos')
  igual(r({ zonas: [{ min_minutos: null, max_minutos: 1440, envio_gratis_desde: null }] }).llega, 'Llega en hasta 1 día', 'solo «hasta»')
  igual(anclas.textoPlazo(null, null), null, 'sin promesa: nada')
}

// ─── 4. Fuente ──────────────────────────────────────────────────────────────────────────────
{
  const pieza = await fuente('components/sections/product-detail/PestanasFicha.tsx')
  check(pieza.includes('role="tablist"') && pieza.includes('aria-label={etiqueta}'), 'barra: tablist con nombre')
  check(pieza.includes('role="tab"') && pieza.includes('aria-selected={sel}') && pieza.includes('aria-controls={`${uid}-panel-${p.id}`}'), 'pestaña: tab con aria-selected y aria-controls')
  check(pieza.includes('tabIndex={sel ? 0 : -1}'), 'Tab entra a la pestaña activa (las demás -1)')
  check(pieza.includes("role={modo === 'pestanas' ? 'tabpanel'") && pieza.includes("tabIndex={modo === 'pestanas' ? 0 : undefined}"), 'panel: tabpanel con tabindex 0')
  check(pieza.includes('aria-expanded={abiertaAqui}'), 'celular: cada título es un botón con aria-expanded')
  check(pieza.includes('focus-visible:outline-2'), 'foco visible solo con teclado (focus-visible)')
  check(pieza.includes("'(prefers-reduced-motion: reduce)'") && pieza.includes("behavior: sinMovimiento() ? 'auto' : 'smooth'"), 'bajar respeta prefers-reduced-motion')
  check(pieza.includes('const [hidratado, setHidratado] = useState(false)'), 'sin JavaScript (antes de hidratar): apiladas')
  check(pieza.includes('onClick={() => setActiva(p.id)}'), 'tocar una pestaña solo cambia la activa')
  check(!/history\.(push|replace)State|location\.hash\s*=/.test(pieza), 'tocar una pestaña no cambia la dirección')
  check((pieza.match(/window\.scrollTo\(/g) ?? []).length === 1 && pieza.includes('const abrirPedida = useCallback('), 'la página solo baja cuando se pide (#…, estrellas, «Ver detalles»)')
  check(pieza.includes('hidden={panelOculto}') && !pieza.includes('{sel && p.contenido}'), 'los paneles no se desmontan (las reseñas no se vuelven a pedir)')

  // Una sola forma de hacer pestañas en la tienda.
  const dirFicha = join(ROOT, 'components/sections/product-detail')
  const conTablist = []
  for (const nombre of readdirSync(dirFicha)) {
    if (!/\.tsx?$/.test(nombre)) continue
    const src = await fuente(`components/sections/product-detail/${nombre}`)
    if (src.includes('role="tablist"')) conTablist.push(nombre)
  }
  igual(conTablist, ['PestanasFicha.tsx'], 'una sola pieza de pestañas en la ficha')
  const nav = await fuente('components/sections/product-detail/NavAnclas.tsx')
  check(nav.includes('<PestanasFicha') && nav.includes('escuchar') && nav.includes('medir'), 'el bloque «Pestañas de la ficha» pinta la pieza única')
  const desc = await fuente('components/sections/product-detail/ProductDescription.tsx')
  check(desc.includes('<PestanasFicha') && !desc.includes('function PestanasOAcordeon'), 'el estilo «Pestañas» de la descripción pinta la pieza única')
  check(desc.includes("partes: enTabla ? ['descripcion', 'especificaciones'] : ['descripcion']") && desc.includes('data-descripcion="pestana-tabla"'), 'descripción en su pestaña: solo el texto (las partes las da el bloque de pestañas); «Ficha en tabla» aplica, «Pestañas» y «Acordeón» no')

  const renderer = await fuente('components/sections/product-detail/ProductDetailRenderer.tsx')
  check(renderer.includes("renderSection(section, { envioFicha: 'resumen' })"), 'envío con pestaña: arriba la línea corta')
  check(renderer.includes(': renderSection(i.seccion, { enPestanaFicha: true }),'), 'cada bloque con pestaña, en su panel')
  check(renderer.includes('{bloquePestanas}') && renderer.indexOf('{bloquePestanas}') > renderer.indexOf('{layoutGrid}'), 'la barra va debajo de las dos columnas')
  check(renderer.includes('const visibles = envioEnPestana ? crudas : sinEnvioRepetidoDeFabrica('), 'sin pestaña de envío, la regla de «todo doble» de siempre')

  const envio = await fuente('components/sections/product-detail/ProductShipping.tsx')
  check(envio.includes("if (partes.length === 0) return null"), 'línea corta: sin datos, no sale')
  check(envio.includes('href="#envio"') && envio.includes("pedirPestanaFicha('product_shipping')"), '«Ver detalles» abre la pestaña (sin JavaScript, enlace #envio)')
  check(envio.includes('{mensaje && ('), 'el mensaje propio de envío va en la pestaña')
  const estrellas = await fuente('components/site/reviews/ReviewSummaryBadge.tsx')
  check(estrellas.includes("if (pedirPestanaFicha('product_reviews')) return") && estrellas.includes("document.getElementById('product-reviews')"), 'estrellas: abren «Reseñas»; sin pestañas, lo de siempre')
  const resenas = await fuente('components/sections/product-detail/ProductReviewsSection.tsx')
  check(resenas.includes("boton: 'Escribir la primera reseña'") && resenas.includes('textoPropio(content?.empty_state_cta) ?? VACIO_EN_PESTANA.boton'), 'reseñas vacías en la pestaña: «Escribir la primera reseña» (el texto propio manda)')
}

// ─── 5. Descripción × pestañas: las 4 formas ────────────────────────────────────────────────
{
  const dir5 = join(ROOT, '.verify-pestanas-ficha-tmp5')
  await rm(dir5, { recursive: true, force: true })
  await mkdir(dir5)
  let sf
  try {
    const js = stripTypeScriptTypes(await fuente('lib/website/v2/seccionesFicha.ts'), { mode: 'strip' }).replace(/^import\s+type[^\n]*\n/gm, '')
    await writeFile(join(dir5, 'seccionesFicha.mjs'), js)
    sf = await import(pathToFileURL(join(dir5, 'seccionesFicha.mjs')).href)
  } finally {
    await rm(dir5, { recursive: true, force: true })
  }

  // 5a. Cómo se ve en cada pantalla (ya hidratado, 4 pestañas con contenido).
  const modo = (estilo, escritorio, celular = 'acordeon') => anclas.modoPestanas({ hidratado: true, cantidad: 4, escritorio, celular, estilo })
  const presentacionDe = (tabsStyle) => (tabsStyle === 'acordeon' ? 'acordeon' : tabsStyle === 'pestanas' ? 'pestanas' : 'apiladas')
  const esperado = {
    pestanas: ['pestanas', 'acordeon'], // celular: «Pestañas de la ficha › En el celular» (acordeón por defecto)
    acordeon: ['acordeon', 'acordeon'],
    ver_mas: ['apiladas', 'apiladas'],
    tabla: ['apiladas', 'apiladas'],
  }
  for (const estilo of sf.ESTILOS_DESCRIPCION) {
    igual([modo(presentacionDe(estilo), true), modo(presentacionDe(estilo), false)], esperado[estilo], `con pestañas, «${estilo}»: computador y celular`)
  }
  igual(modo('pestanas', false, 'pestanas'), 'pestanas', 'Pestañas con «En el celular: pestañas»: pestañas también en el celular')
  igual(anclas.modoPestanas({ hidratado: false, cantidad: 4, escritorio: true, celular: 'acordeon', estilo: 'acordeon' }), 'apiladas', 'sin JavaScript, cualquier estilo: apiladas con su título')

  // 5b. Lo guardado hoy: sin `tabs_style`, pestañas (la ficha publicada no cambia).
  igual(sf.leerOpcionesDescripcion({}).estiloEnPestanas, 'pestanas', 'sin claves: pestañas')
  igual(sf.leerOpcionesDescripcion({ parts: ['descripcion', 'preguntas'], description_style: 'ver_mas' }).estiloEnPestanas, 'pestanas', 'lo publicado hoy (estilo «Texto con Ver más» guardado sin tabs_style): pestañas, como hoy')
  igual(sf.leerOpcionesDescripcion({ description_style: 'tabla' }).estiloEnPestanas, 'pestanas', '«Ficha en tabla» guardado sin tabs_style: pestañas (con texto y tabla en la pestaña, como hoy)')
  for (const e of sf.ESTILOS_DESCRIPCION) igual(sf.leerOpcionesDescripcion({ tabs_style: e }).estiloEnPestanas, e, `tabs_style «${e}» se lee`)
  igual(sf.leerOpcionesDescripcion({ tabs_style: 'raro' }).estiloEnPestanas, 'pestanas', 'tabs_style inválido: pestañas')
  check(sf.CLAVES_NUEVAS_DESCRIPCION.includes('tabs_style'), 'tabs_style es clave de la descripción')

  // 5c. Partes = pestañas guardadas (una sola fuente de verdad).
  const nombre = (t) => ({ product_description: 'Descripción', product_specs: 'Especificaciones', product_shipping: 'Envío y devoluciones', product_faq: 'Preguntas frecuentes' }[t] ?? t)
  const cuatro = [
    { label: 'Descripción', target: 'product_description' },
    { label: 'Características', target: 'product_specs' },
    { label: 'Envío y devoluciones', target: 'product_shipping' },
    { label: 'Reseñas', target: 'product_reviews' },
  ]
  igual(sf.pestanasConElegidas(cuatro, ['product_description', 'product_shipping', 'product_reviews'], nombre).map((i) => i.target), ['product_description', 'product_shipping', 'product_reviews'], 'desmarcar Especificaciones la quita de las pestañas (el orden se queda)')
  igual(sf.pestanasConElegidas(cuatro, [...cuatro.map((i) => i.target), 'product_faq'], nombre).at(-1), { label: 'Preguntas frecuentes', target: 'product_faq' }, 'marcar Preguntas la agrega al final con su nombre')
  igual(sf.pestanasConElegidas(cuatro, [], nombre), [{ label: 'Descripción', target: 'product_description' }], 'nunca sin pestañas: queda la descripción')
  igual(sf.pestanasConElegidas(cuatro, cuatro.map((i) => i.target), nombre), cuatro, 'sin cambios, las mismas (con sus nombres)')
  igual(sf.partesDePestanas(cuatro), ['descripcion', 'especificaciones', 'envio'], 'partes de la descripción en el orden de las pestañas (Reseñas no es parte)')
  igual([sf.parteDePestana('product_faq'), sf.parteDePestana('product_reviews')], ['preguntas', null], 'bloque → parte')

  // 5d. Pestaña elegida sin su bloque: la pinta la descripción (solo si se eligió a mano).
  const sinFicha = moderna.filter((s) => s.section_type !== 'product_specs')
  igual(ficha.planPestanasFicha(sinFicha).items.map((p) => p.target), ['product_description', 'product_shipping', 'product_reviews'], 'pestañas de fábrica sin bloque de características: sin esa pestaña (como hoy)')
  const tocadas = sinFicha.map((s) => (s.section_type === 'product_anchor_nav' ? sec(s.id, s.section_type, { items: cuatro }) : s))
  igual(ficha.planPestanasFicha(tocadas).items.map((p) => [p.target, p.parte ?? null, p.seccion.section_type]), [
    ['product_description', null, 'product_description'],
    ['product_specs', 'especificaciones', 'product_description'],
    ['product_shipping', null, 'product_shipping'],
    ['product_reviews', null, 'product_reviews'],
  ], 'Especificaciones elegida sin su bloque: la tabla de la descripción')
  const sinDesc = tocadas.map((s) => (s.section_type === 'product_anchor_nav' ? sec(s.id, s.section_type, { items: cuatro.filter((i) => i.target !== 'product_description') }) : s))
  igual(ficha.planPestanasFicha(sinDesc).items.map((p) => p.target), ['product_shipping', 'product_reviews'], 'sin la descripción en las pestañas, no hay quien pinte la parte')

  // 5e. Render (react-dom/server): lo guardado hoy = HEAD; cada forma pinta todo una sola vez.
  const { register } = await import('node:module')
  const { execFileSync } = await import('node:child_process')
  const base = {}
  for (const ruta of [
    'components/sections/product-detail/ProductDescription.tsx',
    'components/sections/product-detail/NavAnclas.tsx',
    'components/sections/product-detail/PestanasFicha.tsx',
    'components/sections/product-detail/anclasFicha.ts',
    'lib/website/v2/seccionesFicha.ts',
  ]) {
    base[ruta] = execFileSync('git', ['show', `HEAD:${ruta}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  }
  register(pathToFileURL(join(ROOT, 'scripts/verify-categoria-plantilla.cargador.mjs')).href, import.meta.url, { data: { root: ROOT, base } })
  const React = (await import('react')).default
  const { renderToStaticMarkup } = await import('react-dom/server')
  const url = (ruta) => pathToFileURL(join(ROOT, ruta)).href
  const [descA, descB, navA, navB] = await Promise.all([
    import(url('components/sections/product-detail/ProductDescription.tsx')),
    import(`${url('components/sections/product-detail/ProductDescription.tsx')}?base`),
    import(url('components/sections/product-detail/NavAnclas.tsx')),
    import(`${url('components/sections/product-detail/NavAnclas.tsx')}?base`),
  ])
  const html = (Comp, props) => renderToStaticMarkup(React.createElement(Comp, props))
  const largo = Array.from({ length: 9 }, (_, i) => `Párrafo ${i + 1} de la descripción con detalles del producto.`).join('\n')
  const product = { id: 1, description: largo, brand: 'Marca X', reference: 'REF-1', weight_kg: 2, specifications: [{ nombre: 'Voltaje', valor: '110 V' }] }
  const datos = (extra = {}) => ({ product, categoriaFicha: { name: 'Hogar' }, faqFicha: [{ question: '¿Garantía?', answer: 'Un año.' }], filasEnvio: null, ...extra })
  const veces = (texto, aguja) => texto.split(aguja).length - 1
  const todas = ['descripcion', 'especificaciones', 'envio', 'preguntas']

  // Sin «Pestañas de la ficha»: las 4 formas, idénticas a HEAD (nada cambia).
  const contenidos = [{}, { description_style: 'ver_mas', parts: todas, lines_before_more: 5 }]
  for (const e of sf.ESTILOS_DESCRIPCION) contenidos.push({ description_style: e, parts: todas })
  for (const c of contenidos) {
    igual(html(descA.ProductDescription, { content: c, data: datos() }), html(descB.ProductDescription, { content: c, data: datos() }), `sin pestañas, ${JSON.stringify(c)}: igual que HEAD`)
  }
  const marcas = { ver_mas: 'data-descripcion="ver_mas"', tabla: 'data-descripcion="tabla"', pestanas: 'data-descripcion-pestanas', acordeon: 'data-descripcion-acordeon' }
  for (const e of sf.ESTILOS_DESCRIPCION) {
    const a = html(descA.ProductDescription, { content: { description_style: e, parts: todas }, data: datos() })
    check(a.includes(marcas[e]) && a.includes('Marca X') && a.includes('Un año.') && a.includes('Párrafo 1'), `sin pestañas, «${e}»: su forma con las cuatro partes`)
  }

  // Con pestañas y lo guardado hoy (sin tabs_style): la pestaña «Descripción» igual que HEAD.
  for (const c of [{}, { parts: ['descripcion', 'preguntas'], description_style: 'ver_mas' }, { description_style: 'tabla' }, { description_style: 'pestanas' }, { description_style: 'acordeon', lines_before_more: 3 }]) {
    igual(
      html(descA.ProductDescription, { content: c, data: datos({ enPestanaFicha: true, presentacionFicha: 'pestanas' }) }),
      html(descB.ProductDescription, { content: c, data: datos({ enPestanaFicha: true }) }),
      `con pestañas, ${JSON.stringify(c)}: la pestaña Descripción igual que HEAD`,
    )
  }
  // Texto con «Ver más» y Acordeón: el texto con «Ver más» (líneas elegidas), sin tabla repetida.
  for (const presentacion of ['ver_mas', 'acordeon']) {
    const a = html(descA.ProductDescription, { content: { tabs_style: presentacion, description_style: 'tabla', lines_before_more: 3 }, data: datos({ enPestanaFicha: true, presentacionFicha: presentacion }) })
    check(a.includes('Ver más') && a.includes('max-height:4.9') && !a.includes('data-ficha-tabla'), `con pestañas, «${presentacion}»: texto con «Ver más» a las líneas elegidas y la tabla en su propia parte`)
  }
  // Ficha en tabla: texto a la izquierda, tabla a la derecha (con su título); sin la parte, solo texto.
  {
    const a = html(descA.ProductDescription, { content: { tabs_style: 'tabla' }, data: datos({ enPestanaFicha: true, presentacionFicha: 'tabla', tituloFicha: 'Descripción', tablaFicha: { titulo: 'Características' } }) })
    check(a.includes('data-descripcion="ficha-tabla"') && a.includes('lg:grid-cols-2') && a.includes('>Descripción</h2>') && a.includes('>Características</h2>'), '«Ficha en tabla» con pestañas: texto y tabla con sus títulos')
    check(a.includes('Marca X') && a.includes('REF-1') && a.includes('Hogar') && a.includes('110 V') && a.indexOf('Párrafo 1') < a.indexOf('data-ficha-tabla'), '«Ficha en tabla»: marca, referencia, categoría y especificaciones a la derecha')
    check(!a.includes('Ver más'), '«Ficha en tabla»: el texto completo (sin «Ver más»)')
    const b = html(descA.ProductDescription, { content: { tabs_style: 'tabla' }, data: datos({ enPestanaFicha: true, presentacionFicha: 'tabla', tituloFicha: 'Descripción', tablaFicha: null }) })
    check(!b.includes('data-ficha-tabla') && b.includes('Párrafo 9') && !b.includes('lg:grid-cols-2'), '«Ficha en tabla» sin Especificaciones entre las partes: solo el texto, a todo el ancho')
  }
  // Pestaña sin su bloque: la parte de la descripción.
  {
    const a = html(descA.ProductDescription, { content: {}, data: datos({ enPestanaFicha: true, parteFicha: 'especificaciones' }) })
    check(a.includes('data-descripcion-parte="especificaciones"') && a.includes('110 V') && !a.includes('Párrafo 1'), 'Especificaciones sin su bloque: la tabla de la descripción, sin repetir el texto')
    const e = html(descA.ProductDescription, { content: {}, data: datos({ enPestanaFicha: true, parteFicha: 'envio' }) })
    check(e.includes('data-descripcion-parte="envio"') && e.includes('Tiempo de entrega'), 'Envío sin su bloque: las líneas de envío de la descripción')
  }

  // El bloque «Pestañas de la ficha»: sin presentación, igual que HEAD; con cada forma, todas las
  // pestañas una sola vez (en el servidor, apiladas con su título hasta hidratar).
  const items = [
    { id: 'product_description', titulo: 'Descripción', contenido: React.createElement('p', null, 'TEXTO-D') },
    { id: 'product_specs', titulo: 'Características', contenido: React.createElement('p', null, 'TEXTO-C') },
    { id: 'product_shipping', titulo: 'Envío y devoluciones', contenido: React.createElement('p', null, 'TEXTO-E') },
  ]
  igual(
    html(navA.NavAnclas, { content: {}, data: { pestanasFicha: { items, resenas: null, presentacion: null } } }),
    html(navB.NavAnclas, { content: {}, data: { pestanasFicha: { items, resenas: null } } }),
    'bloque de pestañas sin presentación: igual que HEAD',
  )
  for (const estilo of ['pestanas', 'acordeon', 'apiladas']) {
    const a = html(navA.NavAnclas, { content: {}, data: { pestanasFicha: { items, resenas: null, presentacion: { estilo } } } })
    check(['TEXTO-D', 'TEXTO-C', 'TEXTO-E', '>Características<'].every((t) => veces(a, t) === 1), `bloque de pestañas «${estilo}»: cada parte una sola vez`)
  }
  const sinT = html(navA.NavAnclas, { content: {}, data: { pestanasFicha: { items: items.map((i, n) => (n === 0 ? { ...i, sinTitulo: true } : i)), resenas: null, presentacion: { estilo: 'apiladas' } } } })
  check(/<h2 hidden=""[^>]*>Descripción<\/h2>/.test(sinT) && veces(sinT, 'TEXTO-D') === 1, '«Ficha en tabla»: el bloque de texto y tabla sin el título encima (trae los suyos)')

  const renderer = await fuente('components/sections/product-detail/ProductDetailRenderer.tsx')
  check(renderer.includes("const presentacion: EstiloDescripcion = opcionesDescripcion?.estiloEnPestanas ?? 'pestanas'"), 'el estilo de la descripción decide la presentación (sin clave, pestañas)')
  check(renderer.includes("const itemTabla = presentacion === 'tabla' ? planPestanas?.items.find((i) => i.target === 'product_specs') ?? null : null") && renderer.includes('.filter((i) => i !== itemTabla)'), '«Ficha en tabla»: la pestaña de especificaciones pasa a la tabla (no se repite)')
  check(renderer.includes("i.target === 'product_shipping' && !i.parte"), 'una pestaña pintada por la descripción no saca el bloque de envío de su sitio')

  // 5e. Un bloque de cada cosa (queja del dueño, org 338, 2026-12-01): dos «Descripción de
  // Producto» en la ficha. Con pestañas, la segunda quedaba suelta con Descripción, Especificaciones
  // y Envío (sus partes de fábrica); sin pestañas, todo salía dos veces; y el ojo de cualquiera de
  // las dos quitaba siempre la suelta.
  const org338 = [
    sec('gal', 'product_gallery'), sec('info', 'product_info'), sec('acc', 'product_actions'),
    sec('env', 'product_shipping'), sec('ben', 'product_benefits', { items: [{ title: 'Envío rápido' }] }),
    sec('nav', 'product_anchor_nav'),
    sec('d1', 'product_description', { parts: ['descripcion', 'preguntas'], description_style: 'tabla' }),
    sec('d2', 'product_description', { description_style: 'ver_mas' }),
    sec('spe', 'product_specs', { title: 'Características' }), sec('res', 'product_reviews'), sec('rel', 'related_products'),
  ]
  igual([...sf.bloquesFichaRepetidos(org338)], ['d2'], 'dos descripciones: la segunda es la repetida')
  igual([...sf.bloquesFichaRepetidos(org338.map((x) => (x.id === 'd1' ? { ...x, is_visible: false } : x)))], [], 'ocultar la primera: la segunda deja de ser repetida (su ojo sí cuenta)')
  igual([...sf.bloquesFichaRepetidos(org338.map((x) => (x.id === 'd2' ? { ...x, is_visible: false } : x)))], [], 'ocultar la segunda: ninguna repetida')
  igual([...sf.bloquesFichaRepetidos([sec('a', 'product_benefits'), sec('b', 'product_benefits')])], [], 'Beneficios no es de una sola vez (no se toca)')
  const sinRepetidas = org338.filter((x) => !sf.bloquesFichaRepetidos(org338).has(x.id))
  const plan338 = ficha.planPestanasFicha(sinRepetidas)
  igual(plan338.items.find((i) => i.target === 'product_description').seccion.id, 'd1', 'con pestañas: la descripción de las pestañas es la primera')
  const enPanel338 = new Set(plan338.items.filter((i) => i.target !== 'product_shipping' || i.parte).map((i) => i.seccion.id))
  igual(sinRepetidas.filter((x) => x.section_type === 'product_description' && !enPanel338.has(x.id)).length, 0, 'con pestañas: ninguna descripción suelta')
  const planSinD1 = ficha.planPestanasFicha(org338.filter((x) => x.id !== 'd1'))
  igual(planSinD1.items.find((i) => i.target === 'product_description').seccion.id, 'd2', 'ocultar la primera: la segunda pasa a las pestañas con su estilo')

  // Partes con bloque propio: la descripción suelta no las repite.
  igual(sf.partesConBloquePropio(org338), ['especificaciones', 'envio'], 'Especificaciones y Envío ya tienen bloque: la descripción no los repite')
  igual(sf.partesConBloquePropio(org338.filter((x) => x.section_type !== 'product_shipping')), ['especificaciones'], 'sin bloque de envío, la parte Envío vuelve a la descripción')
  igual(sf.partesConBloquePropio([...org338, sec('faq', 'product_faq')]), ['especificaciones', 'envio', 'preguntas'], 'con bloque de preguntas, la parte Preguntas la pinta él')
  igual(sf.partesConBloquePropio(org338.map((x) => (x.section_type === 'product_specs' ? { ...x, is_visible: false } : x))), ['envio'], 'un bloque oculto no cuenta')
  const sinEnvio = sf.descripcionSinPartesConBloque(sf.leerOpcionesDescripcion({ description_style: 'acordeon', open_first: 'envio' }), ['envio'])
  igual([sinEnvio.partes, sinEnvio.abierta], [['descripcion', 'especificaciones'], 'descripcion'], 'sin la parte Envío, la abierta pasa a la primera que queda')
  {
    const suelta = html(descA.ProductDescription, { content: { description_style: 'ver_mas' }, data: datos({ partesConBloque: ['especificaciones', 'envio'] }) })
    check(suelta.includes('Párrafo 1') && !suelta.includes('Tiempo de entrega') && !suelta.includes('110 V'), 'descripción suelta con bloques de especificaciones y envío: solo el texto, nada repetido')
    const sola = html(descA.ProductDescription, { content: { description_style: 'ver_mas', parts: ['envio'] }, data: datos({ partesConBloque: ['envio'] }) })
    igual(sola, '', 'si todas sus partes las pinta otro bloque, la descripción no deja un bloque vacío')
    const todasPartes = html(descA.ProductDescription, { content: { description_style: 'ver_mas', parts: todas }, data: datos() })
    check(todasPartes.includes('Tiempo de entrega') && todasPartes.includes('110 V'), 'sin bloques propios en la ficha, las partes siguen saliendo (no se quita la opción)')
  }
  check(renderer.includes('const repetidos = bloquesFichaRepetidos(secciones)') && renderer.includes('!repetidos.has(s.id)'), 'la tienda no pinta los bloques repetidos')
  check(renderer.includes('sectionData.partesConBloque = partesConBloquePropio(visibles)'), 'la tienda le dice a la descripción qué partes pinta su bloque')
}

if (fallos.length > 0) {
  console.error(`✗ verify-pestanas-ficha: ${fallos.length} de ${total} fallaron`)
  for (const f of fallos) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(`✓ verify-pestanas-ficha: ${total} comprobaciones (qué pestañas aparecen, primera abierta, #… → pestaña, teclado, sin JavaScript apiladas, contrato, envío, fuente, descripción × pestañas: 4 formas)`)
