/**
 * verify-pago-rechazado.mjs — correo «Tu pago no se aprobó — puedes intentarlo de nuevo» (2026-11-30).
 *
 *   npm run verify:pago-rechazado
 *
 * Sin red ni base: reglas puras (`lib/orders/pagoRechazado.ts`), el correo armado con la plantilla
 * única y el fuente de la corrida y del cron.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const cargar = (r) => import(pathToFileURL(join(ROOT, r)).href)
const leer = (r) => readFile(join(ROOT, r), 'utf8')

const reglas = await cargar('lib/orders/pagoRechazado.ts')
const { armarCorreoConfirmacion } = await cargar('lib/email/send-order-confirmation.ts')
const { sobreCorreoPedido } = await cargar('lib/email/marcaCorreoPedido.ts')

const fallas = []
let n = 0
const check = (ok, nombre) => {
  n++
  if (!ok) fallas.push(nombre)
}

const AHORA = new Date('2026-11-30T20:00:00Z')
const hace = (min) => new Date(AHORA.getTime() - min * 60_000).toISOString()
const pedido = { status: 'pending', paymentStatus: 'pending', stockReleasedAt: null, anticipoEstado: null, email: 'laura@ejemplo.com' }
const rechazo = (min, extra = {}) => ({ evento: 'declined', concepto: 'order', pasarela: 'bold', motivo: null, creadoEn: hace(min), ...extra })
const d = (p, intentos, previos = []) => reglas.decidirCorreoRechazo(p, intentos, previos, AHORA)

// Cuándo sale.
check(d(pedido, [rechazo(12)]).enviar === true, 'sale ~10 min después del rechazo')
check(d(pedido, [rechazo(5)]).motivo === 'espera', 'antes de 10 min, espera')
check(d(pedido, [rechazo(7 * 60)]).motivo === 'viejo', 'un rechazo de hace más de 6 h no avisa')
check(d(pedido, [rechazo(15), { evento: 'approved', concepto: 'order', pasarela: 'bold', motivo: null, creadoEn: hace(12) }]).motivo === 'reintento', 'otro intento aprobado después: no sale')
check(d(pedido, [rechazo(15), { evento: 'pending', concepto: 'order', pasarela: 'mercadopago', motivo: null, creadoEn: hace(11) }]).motivo === 'reintento', 'otro intento pendiente después: no sale')
check(d({ ...pedido, paymentStatus: 'paid' }, [rechazo(12)]).motivo === 'pagado_o_cerrado', 'ya pagó: no sale')
check(d({ ...pedido, status: 'cancelled' }, [rechazo(12)]).motivo === 'pagado_o_cerrado', 'cancelado: no sale')
check(d({ ...pedido, status: 'pending', stockReleasedAt: hace(1) }, [rechazo(12)]).motivo === 'pagado_o_cerrado', 'vencido (stock liberado): no sale')
check(d({ ...pedido, anticipoEstado: 'pending' }, [rechazo(12, { concepto: 'advance' })]).enviar === true, 'anticipo de contraentrega rechazado: sale')
check(d({ ...pedido, anticipoEstado: 'paid', paymentStatus: 'partial' }, [rechazo(12, { concepto: 'advance' })]).motivo === 'pagado_o_cerrado', 'anticipo ya pagado: no sale')
// Topes.
const enviado = (min) => ({ createdAt: hace(min), estado: 'enviado', error: null })
check(d(pedido, [rechazo(30)], [enviado(20)]).motivo === 'ya_avisado', 'nunca dos veces por el mismo rechazo')
check(d(pedido, [rechazo(60 * 3), rechazo(12)], [enviado(60 * 3 - 15)]).motivo === 'reciente', 'máximo uno cada 6 horas')
check(d(pedido, [rechazo(60 * 7), rechazo(12)], [enviado(60 * 6.5)]).enviar === true, 'pasadas 6 h, el segundo sí')
check(d(pedido, [rechazo(12)], [enviado(60 * 20), enviado(60 * 10)]).motivo === 'tope', 'máximo dos por pedido')
check(d(pedido, [rechazo(12)], [{ createdAt: hace(60 * 8), estado: 'error', error: 'no se pudo enviar' }]).enviar === true, 'un envío fallido no cuenta para el tope')
// Textos.
check(reglas.nombrePasarela('bold_link') === 'Bold' && reglas.nombrePasarela('wompi') === 'Wompi' && reglas.nombrePasarela('mercadopago') === 'Mercado Pago' && reglas.nombrePasarela('otra') === null, 'nombre de la pasarela')
check(reglas.motivoDelRechazo(null) === null && reglas.motivoDelRechazo('  Fondos\ninsuficientes ') === 'Fondos insuficientes', 'motivo solo si la pasarela lo envió')

// El correo.
const sobre = sobreCorreoPedido({ nombre: 'Tienda Ejemplo', correoTienda: 'hola@tiendaejemplo.co', logoUrl: null, color: '#0F766E', dominios: [], respaldo: 'tienda-ejemplo@avisos-ejemplo.co' })
const base = {
  orderNumber: 'WO-000123', customerEmail: 'laura@ejemplo.com', customerName: 'Laura Gómez',
  items: [{ name: 'Tenis Urbano Blanco', quantity: 1, unitPrice: 189900, total: 189900, imageUrl: null }],
  subtotal: 189900, tax: 0, shipping: 9000, total: 198900, organizationName: 'Tienda Ejemplo',
  trackingUrl: 'https://tienda-ejemplo.co/pedido/WO-000123?t=x', paymentStatus: 'pending',
}
const c = armarCorreoConfirmacion({ ...base, pagoRechazado: { pasarela: 'Bold', motivo: null, hasta: '4:30 p. m.', mismoDia: true } }, sobre)
check(c.asunto === 'Tu pago no se aprobó — puedes intentarlo de nuevo', `asunto (${c.asunto})`)
check(c.text.includes('Bold no aprobó el pago. No se te cobró nada.'), 'cuerpo con la pasarela')
check(c.text.includes('Intentar de nuevo: https://tienda-ejemplo.co/pedido/WO-000123?t=x'), 'botón al mismo pedido')
check(c.text.includes('Tenis Urbano Blanco') && c.text.includes('Total: $198.900'), 'resumen de productos y total')
check(c.text.includes('Hasta las 4:30 p. m.'), 'hora real de la reserva')
check(!c.text.includes('Motivo'), 'sin motivo si la pasarela no lo envió')
const conMotivo = armarCorreoConfirmacion({ ...base, pagoRechazado: { pasarela: 'Wompi', motivo: 'Fondos insuficientes', hasta: null, mismoDia: true } }, sobre)
check(conMotivo.text.includes('Motivo de Wompi: Fondos insuficientes') && !conMotivo.text.includes('Hasta las'), 'motivo de la pasarela y sin hora inventada')
const sinPasarela = armarCorreoConfirmacion({ ...base, pagoRechazado: { pasarela: null, motivo: null, hasta: null, mismoDia: true } }, sobre)
check(sinPasarela.text.includes('La pasarela de pago no aprobó el pago.'), 'sin pasarela conocida no se inventa un nombre')
check(!/go ?admin|goadmin/i.test(c.html + c.text + c.asunto), 'sin la marca de la plataforma')
check(!c.text.includes('Pagas al recibir'), 'nunca «Pagas al recibir»')

// Fuente: corrida y cron.
const corrida = await leer('lib/orders/procesarPagosRechazados.ts')
const cron = await leer('app/api/cron/recordatorio-pago/route.ts')
check(corrida.indexOf('reclamarCorreoPedido(') < corrida.indexOf('sendOrderConfirmationEmail({'), 'se reclama antes de enviar')
check(corrida.includes(".eq('organization_id', organizationId)") && corrida.includes(".eq('event', 'declined')"), 'pedido filtrado por su organización; solo rechazos')
check(corrida.includes("'23514'"), 'sin el tipo en la base no se envía nada')
check(cron.includes('procesarPagosRechazados(supabase, apiKey)') && cron.includes('cronAutorizado'), 'va en el cron de «Termina tu pago» (falla cerrado)')

if (fallas.length) {
  console.error(`✗ verify-pago-rechazado: ${fallas.length} de ${n} fallaron`)
  for (const f of fallas) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(`✓ verify-pago-rechazado: ${n} comprobaciones (10 min, sin pagar, sin reintento, 1 cada 6 h, 2 por pedido)`)
