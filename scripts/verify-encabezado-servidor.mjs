/**
 * verify-encabezado-servidor.mjs — el encabezado del celular sale del servidor (sin esperar a
 * hidratar) y la portada pasa a las secciones solo las columnas de producto que pintan.
 *
 *   npm run verify:encabezado-servidor
 *
 * Sin navegador ni base (la prueba con navegador es scripts/pruebas/encabezado-servidor.mjs).
 *
 * Casos:
 *  1. Punto de corte por CSS (640, 768, 1024): debajo del corte se oculta la variante de computador,
 *     desde el corte la de celular y sus barras fijas; dentro de cada una lo `md:` sigue al corte.
 *  2. SiteHeader pinta las DOS variantes en todo render (servidor incluido) y ya no elige con
 *     `isMobile`; el buscador recibe su dispositivo por variante; --header-h se mide antes de pintar.
 *  3. El script de --header-h toma el encabezado que se ve (simulado sin DOM real).
 *  4. Lo que es del navegador reserva su sitio: moneda, píldora de moneda, cuenta regresiva, barra
 *     tipo app (hueco por CSS y clase solo si se ve).
 *  5. Quien buscaba «el primer <header>» toma el visible (alto, menú, punto de corte).
 *  6. Productos de tarjeta: fuera solo las columnas que nadie lee en el navegador; imágenes principal
 *     + la siguiente en su orden; descripción recortada salvo con la carta del restaurante; la vista
 *     previa del editor no se toca.
 *  7. Peso: 1.000 productos con la forma real de la portada bajan bastante (umbral abajo).
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cssVariantesEncabezado, SCRIPT_ALTO_ENCABEZADO, ALTO_BARRA_APP, ALTO_BARRA_APP_FLOTANTE } from '../lib/website/breakpointHeader.ts'
import { aligerarDatosPortada, productoDeTarjeta, COLUMNAS_FUERA_DE_TARJETA, MAX_DESCRIPCION_TARJETA } from '../lib/products/tarjetaLigera.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (r) => readFileSync(join(ROOT, r), 'utf8')
let n = 0
const fallos = []
const check = (c, m) => { n++; if (!c) fallos.push(m) }

// ── 1. CSS del punto de corte ───────────────────────────────────────────────────────────────────
for (const bp of [640, 768, 1024]) {
  const css = cssVariantesEncabezado(bp)
  check(css.includes('[data-hdr-variante]{display:contents}'), `${bp}: envolturas sin caja`)
  check(css.includes(`@media (max-width:${bp - 0.02}px){[data-hdr-variante="escritorio"]{display:none}}`), `${bp}: debajo del corte se oculta computador`)
  check(css.includes(`@media (min-width:${bp}px){[data-hdr-variante="movil"]{display:none}`), `${bp}: desde el corte se oculta celular`)
  check(css.includes('nav[data-barra-app],nav[data-barra-inferior="pestanas"]{display:none!important}'), `${bp}: barras del celular ocultas desde el corte aunque salgan por el portal`)
  check(css.includes(`padding-bottom:calc(${ALTO_BARRA_APP} + env(safe-area-inset-bottom))`) && css.includes(`padding-bottom:calc(${ALTO_BARRA_APP_FLOTANTE} + env(safe-area-inset-bottom))`), `${bp}: hueco de la barra tipo app desde el primer pintado`)
  check(css.includes('html:not([data-pagina-menu="sin-menu"])'), `${bp}: el hueco respeta las páginas sin menú`)
}
const c768 = cssVariantesEncabezado(768)
check(!c768.includes('.md\\:hidden'), '768: sin reglas md: extra (las clases md: ya coinciden)')
check(cssVariantesEncabezado(1024).includes('[data-hdr-bp="movil"] .flex.md\\:hidden:not(.hidden){display:flex}'), '1024: dentro del celular lo md:hidden se ve entre 768 y 1023')
check(cssVariantesEncabezado(640).includes('[data-hdr-bp="escritorio"] .hidden.md\\:flex{display:flex}'), '640: dentro del computador las filas se ven entre 640 y 767')
check(cssVariantesEncabezado(NaN).includes('(max-width:767.98px)'), 'sin corte válido: 768')

// ── 2. SiteHeader ──────────────────────────────────────────────────────────────────────────────
const sh = leer('components/site/SiteHeader.tsx')
check(!/if \(isMobile\)/.test(sh) && !/elegirVariante/.test(sh), 'SiteHeader: ya no elige la variante con isMobile')
check(/data-hdr-variante="escritorio"/.test(sh) && /data-hdr-variante="movil"/.test(sh), 'SiteHeader: pinta las dos variantes')
check(/\{varianteEscritorio\(\)\}/.test(sh) && /\{varianteCelular\(\)\}/.test(sh), 'SiteHeader: cada envoltura con su variante')
check(/dispositivo="computador"/.test(sh) && /dispositivo="celular"/.test(sh) && !/dispositivo=\{isMobile/.test(sh), 'SiteHeader: apariencia del buscador por variante, no por isMobile')
check(/cssVariantesEncabezado\(mobileBreakpoint\)/.test(sh), 'SiteHeader: CSS del punto de corte guardado')
check(/SCRIPT_ALTO_ENCABEZADO/.test(sh), 'SiteHeader: --header-h antes del primer pintado')
check(/envolverScrollActivo/.test(sh) && !/if \(!scroll\.activo\)/.test(sh), 'SiteHeader: el envoltorio de «Al bajar» no cambia de forma al hidratar')
check((sh.match(/isMobile/g) || []).filter(Boolean).length <= 4, 'SiteHeader: isMobile solo para «Al bajar» del celular')

// ── 3. Script de --header-h ─────────────────────────────────────────────────────────────────────
{
  const puesto = {}
  const header = (alto, visible) => ({ getClientRects: () => (visible ? [1] : []), getBoundingClientRect: () => ({ height: alto }) })
  const envoltura = (h) => ({ querySelector: () => h })
  const raiz = { style: { setProperty: (k, v) => { puesto[k] = v } }, querySelectorAll: () => [envoltura(header(146, false)), envoltura(header(110, true))] }
  const documento = { currentScript: { closest: () => raiz } }
  new Function('document', SCRIPT_ALTO_ENCABEZADO)(documento)
  check(puesto['--header-h'] === '110px', 'script: mide el encabezado visible (celular), no el primero (computador oculto)')
  const nada = {}
  new Function('document', SCRIPT_ALTO_ENCABEZADO)({ currentScript: { closest: () => null } })
  check(Object.keys(nada).length === 0, 'script: sin raíz no hace nada ni rompe')
}

// ── 4. Reservas ────────────────────────────────────────────────────────────────────────────────
const cs = leer('components/site/CurrencySelector.tsx')
check(!/if \(loading\) return null/.test(cs) && /data-moneda-reservada/.test(cs), 'Moneda: reserva su sitio mientras carga')
const hs = leer('components/site/header/HeaderShared.tsx')
check(!/if \(loading \|\| lista\.length <= 1\) return null/.test(hs) && /data-moneda-reservada/.test(hs), 'Moneda en la barra: reserva su sitio mientras carga')
const cd = leer('components/site/CountdownBanner.tsx')
check(!/if \(!mounted \|\|/.test(cd) && /reservando/.test(cd), 'Cuenta regresiva: ocupa su sitio desde el servidor')
const bn = leer('components/site/header/mobile/MobileBottomNav.tsx')
check(/data-flotante=/.test(bn) && /getClientRects\(\)\.length > 0/.test(bn), 'Barra tipo app: alto por CSS y clase solo si se ve')
const ci = leer('components/site/CartIndicator.tsx')
check(/absolute -top-1/.test(ci), 'Carrito: el contador va encima del ícono (absoluto), no mueve nada al llegar')

// ── 5. Encabezado visible ──────────────────────────────────────────────────────────────────────
check(/encabezadosDelSitio\(root\)/.test(leer('components/site/OrganizationLayoutCliente.tsx')), 'Layout: mide el encabezado visible')
check(/botonMenuVisible\(\)/.test(leer('components/site/MenuInferior.tsx')) && /botonMenuVisible\(\)/.test(sh), 'Menú: abre el botón del encabezado visible')
check(/puntoDeCorteVisible\(\)/.test(leer('components/site/header/CapaEncabezado.tsx')), 'Capa: punto de corte de la variante visible')

// ── 6. Productos de tarjeta ────────────────────────────────────────────────────────────────────
const fila = {
  id: 1, organization_id: 338, sku: 'CB-1', name: 'Jean', category_id: 2060, unit_code: 'UN  ', created_at: '2026-10-19T22:29:47Z',
  updated_at: '2026-11-12T20:08:28Z', description: 'x'.repeat(900), barcode: null, status: 'active', tag_id: 1181, parent_product_id: null,
  tax_id: null, is_parent: true, variant_data: {}, uuid: 'db9a', station: null, track_stock: true, is_composite: false, production_type: 'simple',
  product_type: 'product', brand: 'Girbaud', reference: '770', track_serial: false, serial_pattern: null, auto_generate_serial: false,
  warranty_months: null, rating_avg: 4.5, reviews_count: 3, weight_kg: null, length_cm: 10, width_cm: 5, height_cm: 2,
  product_images: [
    { id: 9, is_primary: false, storage_path: 'a.jpg', display_order: 0, shared_images: null, shared_image_id: null },
    { id: 10, is_primary: true, storage_path: 'b.jpg', display_order: 1, shared_images: null, shared_image_id: null },
    { id: 11, is_primary: false, storage_path: 'c.jpg', display_order: 2, shared_images: { storage_path: 's.jpg' }, shared_image_id: 4 },
  ],
  product_prices: [{ id: 3, price: 37400, effective_to: null, compare_price: 49900 }],
  stock_levels: [{ branch_id: 543, qty_on_hand: 100, qty_reserved: 0 }], has_variants: true, variant_count: 6, sales_count: 3, requires_choice: false,
  price_tiers: [{ min: 3, price: 30000 }], categories: { name: 'Jeans' },
}
const t = productoDeTarjeta(fila, { recortarDescripcion: true })
check(COLUMNAS_FUERA_DE_TARJETA.every((k) => !(k in t)), 'tarjeta: fuera las columnas internas')
const conservar = ['id', 'sku', 'name', 'category_id', 'created_at', 'status', 'tag_id', 'parent_product_id', 'is_parent', 'variant_data', 'uuid', 'track_stock', 'brand', 'reference', 'rating_avg', 'reviews_count', 'length_cm', 'width_cm', 'height_cm', 'product_prices', 'stock_levels', 'has_variants', 'variant_count', 'sales_count', 'requires_choice', 'price_tiers', 'categories']
check(conservar.every((k) => JSON.stringify(t[k]) === JSON.stringify(fila[k])), 'tarjeta: precios, stock, variantes, etiquetas, ventas, marca, medidas… iguales (y lo desconocido pasa tal cual)')
check(t.product_images.length === 2 && t.product_images[0].storage_path === 'a.jpg' && t.product_images[1].storage_path === 'b.jpg' && t.product_images[1].is_primary === true, 'tarjeta: principal + la primera otra, en su orden (misma segunda imagen al pasar el mouse)')
check(!('id' in t.product_images[0]) && !('shared_image_id' in t.product_images[0]) && !('shared_images' in t.product_images[0]), 'tarjeta: imágenes sin id ni nulos')
const conCompartida = productoDeTarjeta({ product_images: [{ is_primary: true, storage_path: null, shared_images: { storage_path: 's.jpg' } }] }, { recortarDescripcion: true })
check(conCompartida.product_images[0].shared_images.storage_path === 's.jpg', 'tarjeta: imagen compartida se conserva')
check(t.description.length === MAX_DESCRIPCION_TARJETA + 1 && t.description.endsWith('…'), 'tarjeta: descripción recortada para la vista rápida (5 líneas)')
check(productoDeTarjeta(fila, { recortarDescripcion: false }).description === fila.description, 'tarjeta: sin recorte, la descripción entera')
const datos = { products: [fila], offerProducts: [fila], listados: { s1: { products: [fila], total: 1 } }, categories: [{ id: 1 }], menuProducts: [fila] }
const lig = aligerarDatosPortada(datos, ['hero', 'products_grid'])
check(!('barcode' in lig.products[0]) && !('barcode' in lig.offerProducts[0]) && !('barcode' in lig.listados.s1.products[0]) && lig.listados.s1.total === 1, 'portada: products, offerProducts y listados aligerados')
check(lig.menuProducts[0] === fila && lig.categories === datos.categories && datos.products[0] === fila, 'portada: la carta y lo demás no se tocan; el original queda igual')
check(aligerarDatosPortada(datos, ['menu_preview']).products[0].description === fila.description, 'portada con la carta del restaurante: descripción entera (la hoja del plato la muestra)')
const pagina = leer('app/[[...slug]]/page.tsx')
check(/esVistaPrevia \|\| sitioVistaPreviaDe\(organization\.id\) !== null\s*\?\s*data\s*:\s*sp\?\.page !== undefined\s*\?\s*aligerarDatosPortada\(data, sectionTypes\)\s*:\s*datosPorSeccion\(aligerarDatosPortada\(data, sectionTypes\)/.test(pagina) && /data=\{datosSecciones\}/.test(pagina), 'portada: la vista previa del editor sigue con filas completas')

// ── 7. Peso ────────────────────────────────────────────────────────────────────────────────────
{
  const desc = 'Jean Para Hombre Milan Girbaud\n\nMarithé François Girbaud es una marca innovadora y vanguardista en conceptos de moda. El modelo mide entre 1.80 y 1.85, la prenda superior es talla m y la prenda inferior es talla 32. Composición: 73% Algodón 27% Poliéster. País origen: Colombia. '.repeat(3).slice(0, 700)
  const mil = Array.from({ length: 1000 }, (_, i) => ({
    ...fila, id: 100000 + i, uuid: `uuid-${i}-0000-0000-000000000000`, description: desc,
    product_images: Array.from({ length: 6 }, (_, j) => ({ id: 400000 + i * 10 + j, is_primary: j === 0, storage_path: `products/338/${100000 + i}_1793751810469_${j}.webp`, display_order: j, shared_images: null, shared_image_id: null })),
  }))
  const antes = JSON.stringify({ products: mil.slice(0, 500), offerProducts: mil.slice(500) }).length
  const despues = JSON.stringify(aligerarDatosPortada({ products: mil.slice(0, 500), offerProducts: mil.slice(500) }, ['products_grid', 'offers'])).length
  console.log(`  peso 1.000 productos: ${(antes / 1024).toFixed(0)} KB → ${(despues / 1024).toFixed(0)} KB (${Math.round((1 - despues / antes) * 100)} % menos)`)
  check(despues < antes * 0.55, 'peso: al menos 45 % menos con 1.000 productos de la portada')
  check(despues / 1000 < 1350, 'peso: menos de 1,35 KB por producto en la hidratación')
}

if (fallos.length) {
  for (const f of fallos) console.error('✗ ' + f)
  console.error(`verify-encabezado-servidor: ${fallos.length} de ${n} casos fallan`)
  process.exit(1)
}
console.log(`✓ verify-encabezado-servidor: ${n} casos`)
