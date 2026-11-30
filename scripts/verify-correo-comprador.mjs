/**
 * verify-correo-comprador.mjs — los correos de la tienda al comprador con la plantilla única
 * (Figma «Correos al comprador — arreglo», 3316:304595; copia del ERP en lib/email/plantillaComprador.ts).
 *
 *   npm run verify:correo-comprador
 *
 * Qué fija (sin red ni base; no envía nada):
 * 1. «Recibimos tu pedido» (C1): línea de tiempo, «Pagas al recibir» con el SALDO cuando el anticipo
 *    (p. ej. el envío) ya se pagó, productos sin columnas en celular y versión de texto.
 * 2. «Pago confirmado» (C2): «preparando» solo en comida; una tienda «alista».
 * 3. «Termina tu pago», «Compra pendiente», «Sigue en pie» y «¿Qué te pareció?» con la misma plantilla.
 * 4. Nada de la marca de la plataforma; el remitente con EMAIL_DOMINIO_TIENDAS es un buzón de la
 *    tienda en el dominio neutro, y «Responder a» es el correo de la tienda.
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const cargar = (r) => import(pathToFileURL(join(ROOT, r)).href)

const { armarCorreoConfirmacion } = await cargar('lib/email/send-order-confirmation.ts')
const { armarCorreoAnticipoTardio } = await cargar('lib/contraentrega/anticipoTardio.ts')
const { armarCorreoPedirResena } = await cargar('lib/resenas/correoPedirResena.ts')
const { sobreCorreoPedido } = await cargar('lib/email/marcaCorreoPedido.ts')

const fallas = []
let n = 0
const check = (ok, nombre) => {
  n++
  if (!ok) fallas.push(nombre)
}

const sobre = sobreCorreoPedido({
  nombre: 'Tienda Ejemplo',
  correoTienda: 'hola@tiendaejemplo.co',
  logoUrl: 'https://tienda-ejemplo.co/logo.png',
  color: '#0F766E',
  dominios: [],
  respaldo: 'tienda-ejemplo@avisos-ejemplo.co',
})
const base = {
  orderNumber: 'WO-000123',
  customerEmail: 'laura@ejemplo.com',
  customerName: 'Laura Gómez',
  items: [
    { name: 'Tenis Urbano Blanco', quantity: 1, unitPrice: 189900, total: 189900, imageUrl: 'https://tienda-ejemplo.co/img/tenis.png' },
    { name: 'Medias deportivas x3', quantity: 2, unitPrice: 24900, total: 49800, imageUrl: null },
  ],
  subtotal: 239700,
  tax: 38272,
  shipping: 9000,
  total: 248700,
  organizationName: 'Tienda Ejemplo',
  trackingUrl: 'https://tienda-ejemplo.co/pedido/WO-000123?t=x',
  tipoEntrega: '🛵 Domicilio',
}

// 1. Recibimos (C1), contraentrega con el envío ya pagado: pagas al recibir el SALDO.
const c1 = armarCorreoConfirmacion(
  { ...base, paymentStatus: 'pending', contraentrega: { anticipoPagado: 9000, pasarela: 'Wompi', alRecibir: 239700, medios: 'Efectivo, datáfono o transferencia.', delEnvio: true } },
  sobre,
)
check(c1.asunto === 'Recibimos tu pedido WO-000123 · pagas $239.700 al recibir', `C1: asunto con el saldo (${c1.asunto})`)
check(c1.text.includes('Pagas al recibir: $239.700') && !c1.text.includes('Pagas al recibir: $248.700'), 'C1: «Pagas al recibir» es el saldo, no el total')
check(c1.text.includes('Ya pagaste $9.000 (el envío) con Wompi.'), 'C1: dice lo que ya pagó')
check(c1.text.includes('Envío (pagado): $9.000'), 'C1: «Envío (pagado)»')
check(c1.text.includes('Estado: Recibido') && c1.html.includes('Recibido'), 'C1: línea de tiempo')
check(c1.html.includes('class="gc-cel"') && c1.html.includes('2 × $24.900'), 'C1: productos sin columnas en celular')
check(c1.text.includes('Subtotal (IVA incluido): $239.700') && c1.text.includes('Total: $248.700'), 'C1: totales con IVA incluido')
check(c1.text.includes('Seguir mi pedido: https://tienda-ejemplo.co/pedido/WO-000123?t=x'), 'C1: botón en la versión de texto')

// 2. Pago confirmado (C2): frase por giro.
const c2 = armarCorreoConfirmacion({ ...base, paymentStatus: 'paid' }, sobre)
check(c2.asunto === 'Pago confirmado · pedido WO-000123', `C2: asunto (${c2.asunto})`)
check(c2.text.includes('Recibimos tu pago. Ya estamos alistando tu pedido.') && !c2.text.includes('preparando'), 'C2: una tienda «alista»')
check(c2.text.includes('Pagado en línea: $248.700') && !c2.text.includes('Pagas al recibir'), 'C2: pagado, nunca «Pagas al recibir»')
const c2r = armarCorreoConfirmacion({ ...base, paymentStatus: 'paid', esRestaurante: true }, sobre)
check(c2r.text.includes('Ya lo estamos preparando.'), 'C2: comida «preparando»')

// 3. Los demás de la tienda con la misma plantilla.
const falta = armarCorreoConfirmacion({ ...base, paymentStatus: 'pending', faltaAnticipo: { monto: 9000, alRecibir: 239700, hasta: '4:30 p. m.', mismoDia: true } }, sobre)
check(falta.text.includes('Falta el anticipo: $9.000') && falta.text.includes('El resto ($239.700) lo pagas al recibir.'), 'anticipo pendiente: anticipo y saldo')
const rec = armarCorreoConfirmacion({ ...base, paymentStatus: 'pending', recordatorioPago: { hasta: '4:30 p. m.', mismoDia: true, anticipo: null } }, sobre)
check(rec.asunto.startsWith('Termina tu pago del pedido WO-000123') && rec.text.includes('Falta tu pago: $248.700'), 'termina tu pago')
const pend = armarCorreoConfirmacion({ ...base, paymentStatus: 'pending', compraPendiente: true }, sobre)
check(pend.text.includes('Tu compra quedó pendiente') && !pend.text.includes('Estado:'), 'compra pendiente sin línea de tiempo')
const tardio = armarCorreoAnticipoTardio('reactivado', { nombreCliente: 'Laura', numeroPedido: 'WO-1', anticipo: '$ 9.000', alRecibir: '$ 239.700', horaPago: '4:42 p. m.', horaVencio: '4:30 p. m.', listoAprox: null, entregaAprox: null, lineas: null, urlPedido: 'https://t.co/p', pie: 'Tienda Ejemplo' }, sobre)
check(tardio.html.includes('background:#0F766E;padding:24px 16px;') && tardio.texto.includes('Pagas al recibir: $239.700'), 'sigue en pie: misma cabecera y saldo')
const resena = armarCorreoPedirResena({ sobre, nombreCliente: 'Laura', numeroPedido: 'WO-1', entregado: '24 de noviembre', productos: [{ nombre: 'Tenis', foto: null, estrellas: [1, 2, 3, 4, 5].map((i) => `https://t.co/o?r=${i}`) }], enlaceEscribir: 'https://t.co/o', enlaceBaja: 'https://t.co/baja', host: 't.co', recordatorio: false })
check(resena.html.includes('¿Qué te pareció tu compra?') && resena.text.includes('Escribir mi opinión: https://t.co/o'), '¿qué te pareció? con la plantilla')

// 4. Sin la marca de la plataforma; remitente y «Responder a» de la tienda.
for (const [nombre, c] of [['C1', c1], ['C2', c2], ['falta', falta], ['recordatorio', rec], ['pendiente', pend], ['reseña', resena]]) {
  check(!/go ?admin|goadmin|supabase/i.test(c.html + c.asunto + (c.text ?? '')), `${nombre}: sin la marca de la plataforma`)
}
check(sobre.from === '"Tienda Ejemplo" <tienda-ejemplo@avisos-ejemplo.co>' && sobre.replyTo === 'hola@tiendaejemplo.co', `remitente neutro y «Responder a» de la tienda (${sobre.from})`)
process.env.EMAIL_DOMINIO_TIENDAS = 'avisos-ejemplo.co'
const { correoRespaldoTiendas } = await cargar('lib/email/remitenteRespaldo.ts')
check(correoRespaldoTiendas('Café Ñandú') === 'cafe-nandu@avisos-ejemplo.co', 'EMAIL_DOMINIO_TIENDAS: buzón de la tienda en el dominio neutro')

if (fallas.length) {
  console.error(`✗ verify-correo-comprador: ${fallas.length} de ${n} fallaron`)
  for (const f of fallas) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(`✓ verify-correo-comprador: ${n} comprobaciones (plantilla única, saldo al recibir, giro, sin marca de la plataforma)`)
