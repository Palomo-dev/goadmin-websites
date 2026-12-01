/**
 * verify-copias-erp.mjs — las copias del ERP que viven en este repo son IDÉNTICAS al original.
 *
 *   npm run verify:copias
 *   ERP_REPO=/ruta/a/go-admin-erp npm run verify:copias
 *
 * Por qué: el contrato del documento V2, el mapeo de ajustes y el estilo por sección se escriben
 * en el ERP (editor) y se leen aquí (sitio público). Si las dos copias divergen, el editor guarda
 * algo que la web rechaza (el lector valida en modo estricto) o pinta distinto. Un solo punto de
 * verdad: el archivo del ERP; aquí se copia tal cual, sin cabeceras ni cambios de import.
 *
 * Qué comprueba:
 * 1. Cada copia existe y no trae imports de alias (`@/`) que solo resuelven en el ERP.
 * 2. Si el repo del ERP está disponible (`ERP_REPO` o `../go-admin-erp`), que el contenido sea
 *    byte a byte el mismo. Sin el ERP al lado avisa y no falla (CI de este repo solo).
 * 3. Lo mismo para funciones sueltas (COPIAS_FUNCIONES) cuyo archivo del ERP no se copia entero.
 */
import { readFile, access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ERP = resolve(process.env.ERP_REPO || join(ROOT, '..', 'go-admin-erp'))

/** [ruta aquí, ruta en el ERP] */
export const COPIAS = [
  ['lib/website/v2/contrato/documentoSitio.ts', 'src/lib/website/contrato/documentoSitio.ts'],
  // Carta QR en la mesa: tipos, variantes, campos y defaults de las secciones de mesa (lámina 18).
  ['lib/website/v2/contrato/seccionesMesa.ts', 'src/lib/website/contrato/seccionesMesa.ts'],
  // Plantillas de tienda: variantes, secciones nuevas, claves, defaults y normalizadores (PLANO §3).
  ['lib/website/v2/contrato/seccionesTienda.ts', 'src/lib/website/contrato/seccionesTienda.ts'],
  // Plantilla «Café de especialidad»: variantes carousel_editorial, chapters, dotted y floor_plan (láminas 11-15).
  ['lib/website/v2/contrato/seccionesCafe.ts', 'src/lib/website/contrato/seccionesCafe.ts'],
  // Página «Contacto v2 editable» (Figma 3104:84056): canales, redes, campos del formulario y secciones por defecto.
  ['lib/website/v2/contrato/paginaContacto.ts', 'src/lib/website/contrato/paginaContacto.ts'],
  ['lib/website/v2/mapeoAjustes.ts', 'src/lib/website/v2/mapeoAjustes.ts'],
  ['lib/website/menuMovil.ts', 'src/lib/website/menuMovil.ts'],
  ['lib/website/menuInferior.ts', 'src/lib/website/menuInferior.ts'],
  ['lib/website/v2/estiloSeccion.ts', 'src/lib/website/v2/estiloSeccion.ts'],
  ['lib/website/v2/tokensDiseno.ts', 'src/lib/website/v2/tokensDiseno.ts'],
  ['lib/website/v2/presetsDiseno.ts', 'src/lib/website/v2/presetsDiseno.ts'],
  ['lib/website/v2/iconosEncabezado.ts', 'src/lib/website/v2/iconosEncabezado.ts'],
  // Íconos con más estilos (Figma 2852:70951, propuesta 8): estilo, Phosphor y catálogo del selector.
  ['lib/website/v2/glifosTienda.ts', 'src/lib/website/v2/glifosTienda.ts'],
  ['lib/website/v2/catalogoIconos.ts', 'src/lib/website/v2/catalogoIconos.ts'],
  // Cabecera de la tienda (Figma 2747:57859): íconos, selector de moneda y cajón del carrito.
  ['lib/website/v2/cabeceraTienda.ts', 'src/lib/website/v2/cabeceraTienda.ts'],
  // Botones de compra de la ficha (Figma 2779:65038): distribuciones, regla de filas y WhatsApp.
  ['lib/website/v2/accionesFicha.ts', 'src/lib/website/v2/accionesFicha.ts'],
  // Barra fija de compra de la ficha (Figma 2836:69391, propuesta 9): opciones del celular y del computador.
  ['lib/website/v2/barraFija.ts', 'src/lib/website/v2/barraFija.ts'],
  // Secciones de la ficha (Figma 2983:72501): Beneficios, Reseñas, Relacionados y Descripción.
  ['lib/website/v2/seccionesFicha.ts', 'src/lib/website/v2/seccionesFicha.ts'],
  ['lib/website/v2/colorMarca.ts', 'src/lib/website/v2/colorMarca.ts'],
  // Apariencia del buscador (Figma 3241:99000): claves, valores de hoy, plantillas y contraste.
  ['lib/website/v2/aparienciaBuscador.ts', 'src/lib/website/v2/aparienciaBuscador.ts'],
  ['lib/website/v2/fuenteTema.ts', 'src/lib/website/v2/fuenteTema.ts'],
  // Categorías de la cabecera (Figma 3290:101848): estilo del celular, contenido del botón,
  // color por defecto = sin color y círculo (imagen → ícono → inicial).
  ['lib/website/v2/categoriasCabecera.ts', 'src/lib/website/v2/categoriasCabecera.ts'],
  // Tarjeta de producto: el editor (ERP) y la tienda leen el mismo preset y la misma fusión.
  ['lib/website/tarjetaProducto.ts', 'src/lib/website/tarjetaProducto.ts'],
  // Distribución de banners: el editor y la tienda usan el mismo plano y el mismo aviso.
  ['lib/website/distribucionBanner.ts', 'src/lib/website/distribucionBanner.ts'],
  ['lib/website/v2/paginacionCarrusel.ts', 'src/lib/website/v2/paginacionCarrusel.ts'],
  // Contraste WCAG: lo usa textoSobreAcento (texto del botón del encabezado y modo del fondo).
  ['lib/website/v2/contrasteColor.ts', 'src/lib/utils/contrasteColor.ts'],
  // Teléfono con país: parseo, validación por país y E.164 (los usa components/site/TelefonoPais.tsx).
  ['lib/utils/telefono.ts', 'src/lib/utils/telefono.ts'],
  // Logística Fase 1: contrato de la cotización de envío por zona (`logistica_cotizar_envio`).
  ['lib/shipping/cotizacionLogistica.ts', 'src/lib/logistica/cotizacion.ts'],
  ['lib/data/countryPhoneCodes.ts', 'src/lib/data/countryPhoneCodes.ts'],
  // Contador regresivo: el editor (vista previa) y la tienda calculan el mismo objetivo, con cambio de horario.
  ['lib/website/relojContador.ts', 'src/lib/website/relojContador.ts'],
  // Estilo del contador (countdown_style): mismo lector y mismos valores en la vista previa y la tienda.
  ['lib/website/estiloContador.ts', 'src/lib/website/estiloContador.ts'],
  // Espacio de la sección: el editor muestra el relleno y el margen que la tienda aplica (mismo cálculo).
  ['lib/website/espacioHeader.ts', 'src/lib/website/espacioHeader.ts'],
  ['lib/website/espacioSeccion.ts', 'src/lib/website/espacioSeccion.ts'],
  // Promociones V2: precio por volumen, marca y cliente. El POS y la tienda cobran con el mismo cálculo.
  ['lib/promociones/precioVolumen.ts', 'src/lib/promotions/precioVolumen.ts'],
  // Contraentrega con condiciones: la tienda decide la opción y el anticipo con la misma regla que el ERP muestra.
  ['lib/contraentrega/reglaContraentrega.ts', 'src/lib/contraentrega/reglaContraentrega.ts'],
  // Página «Membresías» (Figma «16 Sitio web» 3279-100508): planes activos, estado de venta, orden, «Popular» y plantilla.
  ['lib/website/v2/contrato/paginaMembresias.ts', 'src/lib/website/contrato/paginaMembresias.ts'],
  // Formulario del checkout (Parte F): el ERP lo configura y la tienda lo pinta y lo valida con la misma regla.
  ['lib/website/formularioCheckout.ts', 'src/lib/website/formularioCheckout.ts'],
  // Correos al comprador (Figma 3316:304603): plantilla única de los avisos del pedido, la misma en
  // los correos que manda el ERP (estados, Logística) y los que manda la tienda (recibido, pago).
  ['lib/email/plantillaComprador.ts', 'src/lib/correo/plantillaComprador.ts'],
  // Recordatorios al comprador (Figma 3336:98648): pedido vencido y carrito sin terminar, ajustes y WhatsApp.
  ['lib/email/recordatoriosComprador.ts', 'src/lib/correo/recordatoriosComprador.ts'],
]

/**
 * Funciones sueltas cuyo archivo del ERP no se puede copiar entero (importa con alias `@/`).
 * [ruta aquí, ruta en el ERP, nombre]: el bloque `export function nombre(` … hasta la primera `}`
 * en la columna 0 debe ser idéntico en los dos lados.
 */
export const COPIAS_FUNCIONES = [
  ['lib/website/v2/textoSobreAcento.ts', 'src/lib/website/v2/tokensEstilo.ts', 'textoSobreAcento'],
]

/** Texto de `export function nombre(…) { … }` o `null` si no está. */
export function bloqueFuncion(fuente, nombre) {
  const lineas = fuente.split('\n')
  const inicio = lineas.findIndex((l) => l.startsWith(`export function ${nombre}(`))
  if (inicio < 0) return null
  const fin = lineas.findIndex((l, i) => i > inicio && l === '}')
  return fin < 0 ? null : lineas.slice(inicio, fin + 1).join('\n')
}

const problemas = []
const notas = []

async function existe(p) {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function main() {
  const conErp = await existe(join(ERP, 'src/lib/website'))
  if (!conErp) notas.push(`Sin el repo del ERP en ${ERP}: solo se revisa que las copias existan (ERP_REPO=… para comparar).`)

  for (const [aqui, alla] of COPIAS) {
    const rutaAqui = join(ROOT, aqui)
    if (!(await existe(rutaAqui))) {
      problemas.push(`Falta la copia ${aqui}`)
      continue
    }
    const local = await readFile(rutaAqui, 'utf8')
    if (/from ['"]@\//.test(local)) problemas.push(`${aqui} importa con alias @/: la copia debe usar rutas relativas como el original`)
    if (!conErp) continue
    const rutaErp = join(ERP, alla)
    if (!(await existe(rutaErp))) {
      problemas.push(`El ERP ya no tiene ${alla}: revisa si se movió y actualiza COPIAS`)
      continue
    }
    const original = await readFile(rutaErp, 'utf8')
    if (original !== local) {
      const a = original.split('\n')
      const b = local.split('\n')
      const linea = a.findIndex((l, i) => l !== b[i])
      problemas.push(`${aqui} difiere de ${alla} (primera línea distinta: ${linea + 1}). Copia el del ERP tal cual.`)
    }
  }

  for (const [aqui, alla, nombre] of COPIAS_FUNCIONES) {
    const rutaAqui = join(ROOT, aqui)
    if (!(await existe(rutaAqui))) {
      problemas.push(`Falta la copia ${aqui}`)
      continue
    }
    const local = bloqueFuncion(await readFile(rutaAqui, 'utf8'), nombre)
    if (!local) {
      problemas.push(`${aqui} no tiene \`export function ${nombre}(\``)
      continue
    }
    if (!conErp) continue
    const rutaErp = join(ERP, alla)
    const original = (await existe(rutaErp)) ? bloqueFuncion(await readFile(rutaErp, 'utf8'), nombre) : null
    if (!original) {
      problemas.push(`El ERP ya no tiene ${nombre} en ${alla}: revisa si se movió y actualiza COPIAS_FUNCIONES`)
      continue
    }
    if (original !== local) problemas.push(`${nombre} de ${aqui} difiere de la de ${alla}. Cópiala del ERP tal cual.`)
  }

  for (const n of notas) console.log(`· ${n}`)
  if (problemas.length > 0) {
    console.error(`✗ verify-copias-erp: ${problemas.length} problema(s)`)
    for (const p of problemas) console.error(`  - ${p}`)
    process.exit(1)
  }
  console.log(`✓ verify-copias-erp: ${COPIAS.length} copias y ${COPIAS_FUNCIONES.length} función(es)${conErp ? ' idénticas al ERP' : ' presentes'}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
