/**
 * verify-recordatorio-compra.mjs — «Tu compra quedó pendiente» mejorado (Figma 3336:98648, fase 2) y
 * «Tu carrito te espera» (fase 3): el armado puro y el fuente de la cola, del enlace y de la baja.
 *
 *   npm run verify:recordatorio-compra
 *
 * Sin red ni base; no envía nada.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const cargar = (r) => import(pathToFileURL(join(ROOT, r)).href)
const leer = (r) => readFile(join(ROOT, r), 'utf8')

const r = await cargar('lib/email/recordatoriosComprador.ts')
const { renderizarCorreoComprador } = await cargar('lib/email/plantillaComprador.ts')
const { armarCorreoConfirmacion } = await cargar('lib/email/send-order-confirmation.ts')
const { sobreCorreoPedido } = await cargar('lib/email/marcaCorreoPedido.ts')

const fallas = []
let n = 0
const check = (ok, nombre) => {
  n++
  if (!ok) fallas.push(nombre)
}

// ─── Ajustes ───────────────────────────────────────────────────────────────────────────────
const def = r.normalizarRecordatorios(null)
check(def.compra_pendiente.email === true && def.compra_pendiente.esperaMin === 120, 'pedido vencido: prendido y 2 h por defecto (como hoy)')
check(def.compra_pendiente.desde === 8 && def.compra_pendiente.hasta === 20, 'horario por defecto 8:00 a 20:00')
check(def.compra_pendiente.segundo24h === false && def.carrito.segundo24h === false, 'segundo recordatorio apagado por defecto')
check(def.carrito.esperaMin === 60, 'carrito: 1 h por defecto')
const raro = r.normalizarRecordatorios({ compra_pendiente: { espera_min: 15, desde: 3, hasta: 4, email: 'si' } })
check(raro.compra_pendiente.esperaMin === 120 && raro.compra_pendiente.desde === 8 && raro.compra_pendiente.email === true, 'valores fuera de lo permitido vuelven al defecto')
const ida = r.recordatoriosParaGuardar({ ...def, carrito: { ...def.carrito, esperaMin: 180, segundo24h: true } })
check(ida.carrito.espera_min === 180 && ida.carrito.segundo_24h === true, 'se guarda en snake_case para la base')
check(r.normalizarRecordatorios(ida).carrito.esperaMin === 180, 'ida y vuelta')
check(!r.ajusteRecordatorioValido('compra_pendiente', { ...def.compra_pendiente, esperaMin: 30 }), 'pedido vencido no admite 30 min')
check(r.ajusteRecordatorioValido('carrito', { ...def.carrito, esperaMin: 30 }), 'carrito admite 30 min')

// ─── «Quedan N», fechas y promoción real ───────────────────────────────────────────────────
check(r.textoQuedan(2) === 'quedan 2' && r.textoQuedan(1) === 'queda 1', '«quedan N» con existencias bajas')
check(r.textoQuedan(4) === null && r.textoQuedan(null) === null && r.textoQuedan(0) === null, '«quedan» solo de 1 a 3')
const AHORA = new Date('2026-11-29T22:00:00Z') // dom 29 nov, 5:00 p. m. en Bogotá
const FIN = '2026-12-01T04:59:00Z' // lun 30 nov, 11:59 p. m. en Bogotá
check(r.fechaFinTexto(new Date(FIN), 'America/Bogota') === 'lunes 30 de noviembre, 11:59 p. m.', `fecha de fin en la zona de la tienda (${r.fechaFinTexto(new Date(FIN), 'America/Bogota')})`)
check(r.faltaTexto(new Date(FIN), AHORA) === 'Faltan 1 día y 6 horas', `cuánto falta (${r.faltaTexto(new Date(FIN), AHORA)})`)
check(r.diaRelativo(new Date(FIN), 'America/Bogota', AHORA) === 'mañana', 'el asunto dice «mañana»')
check(r.promocionQueTerminaPrimero([{ etiqueta: '−20 %', producto: 'Tenis', fin: '2026-11-01T00:00:00Z' }], AHORA) === null, 'una promoción ya vencida no cuenta')
const promo = r.promocionQueTerminaPrimero([
  { etiqueta: '−10 %', producto: 'Medias', fin: '2026-12-05T00:00:00Z' },
  { etiqueta: '−20 %', producto: 'Tenis', fin: FIN },
], AHORA)
check(promo?.etiqueta === '−20 %' && promo?.otros === 1, 'se dice la que termina primero')

const marca = { nombre: 'Tienda Ejemplo', color: '#0F766E', logoUrl: null, correo: 'hola@tiendaejemplo.co', sitio: 'tiendaejemplo.co' }
const lineas = [
  { nombre: 'Tenis Urbano Blanco', variante: 'Talla 40', cantidad: 1, unitario: 151920, existencias: 2, promocion: '−20 %' },
  { nombre: 'Medias deportivas x3', variante: 'Talla única · Negro', cantidad: 2, unitario: 24900, existencias: null },
]
const datos = {
  marca, nombreCliente: 'Laura Gómez', numero: 'WO-000123', lineas, promocion: null, zona: 'America/Bogota', ahora: AHORA,
  urlRetomar: 'https://tiendaejemplo.co/retomar/x?t=y', urlBaja: 'https://tiendaejemplo.co/api/recordatorios/baja?p=x&t=y', segundo: false, conSegundo: false,
}
const c2 = renderizarCorreoComprador(r.correoCompraPendiente(datos))
check(c2.asunto === 'Tu compra quedó pendiente — Tienda Ejemplo', `C2: asunto neutro (${c2.asunto})`)
check(c2.text.includes('Tus productos te esperan') && !/termina|faltan|últimas|apúrate|hoy mismo/i.test(c2.text), 'C2: sin urgencia')
check(c2.text.includes('Retomar mi pedido: https://tiendaejemplo.co/retomar/x?t=y'), 'C2: botón «Retomar mi pedido»')
check(c2.text.includes('No quiero recibir más recordatorios: https://tiendaejemplo.co/api/recordatorios/baja'), 'C2: enlace de baja')
check(c2.text.includes('Talla 40 · −20 % · quedan 2') && !c2.text.includes('Negro · quedan'), '«quedan N» solo en la línea con pocas existencias')
check(c2.text.includes('Subtotal: $201.720') && c2.text.includes('Envío: Se calcula al pagar') && !c2.text.includes('Total:'), 'C2: subtotal de hoy y envío al pagar, sin total')
check(c2.text.includes('Te escribimos una sola vez por este pedido.'), 'C2: una sola vez')
const c1 = renderizarCorreoComprador(r.correoCompraPendiente({ ...datos, promocion: promo }))
check(c1.asunto === 'Tu compra quedó pendiente — la promoción termina mañana', `C1: asunto (${c1.asunto})`)
check(c1.text.includes('La promoción termina el lunes 30 de noviembre, 11:59 p. m.') && c1.text.includes('Faltan 1 día y 6 horas · −20 % en Tenis y otro producto.'), 'C1: fecha real y cuánto falta')
const vencida = renderizarCorreoComprador(r.correoCompraPendiente({ ...datos, promocion: { ...promo, fin: '2026-11-01T00:00:00Z' } }))
check(!vencida.text.includes('termina'), 'una promoción que ya terminó no sale aunque llegue')
const seg = renderizarCorreoComprador(r.correoCompraPendiente({ ...datos, segundo: true, conSegundo: true }))
check(seg.text.includes('Este es el último recordatorio de este pedido.'), 'el segundo dice que es el último')
const w = r.whatsappCompraPendiente({ ...datos, promocion: promo })
check(w.texto.includes('termina el lunes 30 de noviembre a las 11:59 p. m.') && w.botones[0] === 'Retomar mi pedido', 'WhatsApp C3')
check(r.whatsappCompraPendiente(datos).texto.includes('Tus productos te esperan'), 'WhatsApp C4')

// Carrito.
const cc = renderizarCorreoComprador(r.correoCarritoSinTerminar({ marca, nombreCliente: 'Laura', lineas, urlTerminar: 'https://tiendaejemplo.co/carrito/recuperar/x?t=y', urlBaja: 'https://tiendaejemplo.co/api/recordatorios/baja?c=x&t=y', segundo: false, conSegundo: false }))
check(cc.asunto === 'Laura, tu carrito en Tienda Ejemplo te espera', `carrito: asunto (${cc.asunto})`)
check(cc.text.includes('Terminar mi compra: https://tiendaejemplo.co/carrito/recuperar/x?t=y') && cc.text.includes('Recuérdame mi carrito si no termino'), 'carrito: botón y razón')
check(r.whatsappCarrito({ marca, nombreCliente: 'Laura', lineas }).texto.includes('dejaste 3 productos en tu carrito de Tienda Ejemplo'), 'WhatsApp del carrito')

for (const [nombre, c] of [['C1', c1], ['C2', c2], ['carrito', cc]]) {
  check(!/go ?admin|goadmin|supabase/i.test(c.html + c.asunto + c.text), `${nombre}: sin la marca de la plataforma`)
}

// El camino viejo (`compraPendiente: true`) arma el MISMO correo.
const sobre = sobreCorreoPedido({ nombre: 'Tienda Ejemplo', correoTienda: 'hola@tiendaejemplo.co', logoUrl: null, color: '#0F766E', dominios: [], respaldo: 'tienda@avisos.co' })
const viejo = armarCorreoConfirmacion({ orderNumber: 'WO-1', customerEmail: 'l@e.co', customerName: 'Laura', items: [{ name: 'Tenis', quantity: 1, unitPrice: 1000, total: 1000 }], subtotal: 1000, tax: 0, shipping: 0, total: 1000, organizationName: 'Tienda Ejemplo', trackingUrl: 'https://t.co/r', compraPendiente: true }, sobre)
check(viejo.text.includes('Retomar mi pedido: https://t.co/r') && viejo.text.includes('Tus productos te esperan'), 'el camino viejo usa el mismo armado')

// ─── Fuente: cola, envío, enlace y baja ────────────────────────────────────────────────────
const correo = await leer('lib/orders/correoCompraPendiente.ts')
const cola = await leer('lib/orders/procesarColaCompraPendiente.ts')
const retoma = await leer('lib/orders/cargarRetoma.ts')
const baja = await leer('app/api/recordatorios/baja/route.ts')
const promoSrc = await leer('lib/orders/promocionRecordatorio.ts')
check(correo.includes('cargarRetoma(') && correo.includes("omitir('agotado')"), 'el correo usa lo mismo que el botón y no sale si todo se agotó')
check(correo.includes('promocionesConFin(') && correo.includes('promocionQueTerminaPrimero('), 'C1 solo con una promoción real')
check(correo.includes('enviarPorResend(') && correo.includes('enlaceBajaRecordatorios('), 'baja en el correo y en List-Unsubscribe')
check(cola.includes('ESPERA_MINIMA_COMPRA_PENDIENTE_MS') && cola.includes('fn_compra_pendiente_segundo') && cola.includes("tipo: 'compra_pendiente_2'"), 'la cola mira desde 1 h y reclama el segundo antes de enviarlo')
check(retoma.includes('existenciasDeProductos(') && retoma.includes("detalle: 'se agotó'") && retoma.includes('getWebStockBranchIds'), 'el enlace omite lo agotado con las sedes del catálogo')
check(baja.includes('export async function GET') && baja.includes('export async function POST') && baja.includes('web_reminder_optouts'), 'la baja confirma con POST y se guarda por tienda')
check(baja.includes('getOrgIdDelHost') && baja.includes('bajaRecordatoriosValida') && !/go ?admin/i.test(baja), 'la baja usa la organización del host, firma y sin marca de la plataforma')
check(promoSrc.includes('conFranja') && promoSrc.includes('compare_price'), 'promociones con franja no prometen fecha; precio rebajado con fin sí')

// ─── Fase 3: carrito guardado ──────────────────────────────────────────────────────────────
const cg = await cargar('lib/carrito/carritoGuardado.ts')
const sucio = cg.lineasParaGuardar([
  { id: '7_1', productId: 7, name: 'Tenis', price: 1000, quantity: 2, variantAttributes: { Talla: '40' }, email: 'no@debe.ir' },
  { id: 'x', price: 5, quantity: 1 },
  { productId: 8, name: 'Gratis', price: -1, quantity: 1 },
  { productId: 9, name: 'Medias', price: 500, quantity: 0 },
])
check(sucio.items.length === 1 && sucio.cantidad === 2 && sucio.total === 2000, 'el carrito guardado descarta lo ilegible')
check(!JSON.stringify(sucio.items).includes('no@debe.ir'), 'las líneas no llevan datos personales')
check(cg.lineasParaGuardar(Array.from({ length: 90 }, (_, i) => ({ productId: i + 1, price: 1, quantity: 1 }))).items.length === cg.MAX_LINEAS_CARRITO, 'tope de líneas')
check(cg.claveCarritoValida(cg.nuevaClaveCarrito('1700000000000-abc123', 'f0e1d2c3-b4a5')) && !cg.claveCarritoValida('x'), 'clave del carrito válida y ligada a la sesión')
check(cg.ESPERA_GUARDAR_CARRITO_MS >= 3000 && cg.ESPERA_GUARDAR_CARRITO_MS <= 5000, 'debounce de 3 a 5 s')
check(cg.TEXTO_RECORDAR_CARRITO === 'Recuérdame mi carrito si no termino.', 'texto de la casilla')

const wizard = await leer('components/site/CheckoutWizard.tsx')
const hook = await leer('components/site/checkout/useCarritoGuardado.ts')
const casilla = await leer('components/site/checkout/RecordarCarrito.tsx')
const guardar = await leer('app/api/carrito/guardar/route.ts')
const clic = await leer('app/api/recordatorios/clic/route.ts')
const colaCarrito = await leer('lib/carrito/procesarCarritos.ts')
const cron = await leer('app/api/cron/carritos-abandonados/route.ts')
const paginaCarrito = await leer('app/retomar/carrito/[id]/page.tsx')
check(wizard.includes('useState(false)') && /\[recordarCarrito, setRecordarCarrito\] = useState\(false\)/.test(wizard), 'la casilla empieza SIN marcar (Ley 1581)')
check(wizard.includes('<RecordarCarrito') && wizard.includes('marcarCarritoRecuperado(') && wizard.includes('useCarritoGuardado({'), 'checkout: casilla, guardado y «recuperado»')
check(casilla.includes('type="checkbox"') && !casilla.includes('defaultChecked'), 'la casilla no viene marcada')
check(hook.includes('ESPERA_GUARDAR_CARRITO_MS') && hook.includes('huella === ultima.current') && hook.includes("'/api/carrito/guardar'"), 'el navegador escribe con debounce, sin repetir y por el servidor')
check(!hook.includes('createClient') && !hook.includes('supabase'), 'el navegador nunca escribe en la base')
check(guardar.includes('getOrgIdDelHost') && guardar.includes('fn_guardar_carrito_web') && guardar.includes('fn_carrito_recuperado') && guardar.includes('checkRateLimit'), 'la ruta usa la org del host, la RPC y un tope por IP')
check(guardar.includes("body.consentimiento === true") && guardar.includes('p_consent: consentimiento'), 'el contacto solo viaja con la casilla')
check(clic.includes('tokenSeguimientoValido') && clic.includes('enlaceCarritoValido') && clic.includes('web_reminder_clicks'), 'el clic exige el token del enlace')
check(colaCarrito.includes('fn_reclamar_carritos_recordatorio') && colaCarrito.includes('fn_carritos_segundo') && colaCarrito.includes("closed_reason: carrito.omitidos.length ? 'agotado' : 'vacio'"), 'cola del carrito: reclamo, segundo y sin correo si todo se agotó')
check(cron.includes('procesarCarritosRecordatorio'), 'el carrito va en el mismo cron de 15 minutos')
check(paginaCarrito.includes('enlaceCarritoValido') && paginaCarrito.includes("'vencido'") && paginaCarrito.includes('Terminar mi compra'), '«Terminar mi compra» con enlace firmado que vence')
check(!/go ?admin/i.test(paginaCarrito + casilla), 'sin la marca de la plataforma')

if (fallas.length) {
  console.error(`✗ verify-recordatorio-compra: ${fallas.length} de ${n} fallaron`)
  for (const f of fallas) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(`✓ verify-recordatorio-compra: ${n} comprobaciones (C1/C2, quedan N, horario, baja, sin marca de la plataforma)`)
