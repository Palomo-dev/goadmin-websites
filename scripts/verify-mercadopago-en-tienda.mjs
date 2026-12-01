/**
 * verify-mercadopago-en-tienda.mjs — Mercado Pago DENTRO de la página del checkout (Figma «16 Sitio
 * web» 3345:100820 y ERP 12b 3349:100363; aprobado por el dueño el 2026-11-30, APAGADO por defecto).
 *
 *   npm run verify:mercadopago-en-tienda
 *
 * Sin base ni red: módulos reales con una base y un `fetch` simulados, más revisión del código de la
 * ruta, el checkout y las páginas.
 *
 * Casos:
 *  1. Interruptor: APAGADO por defecto (sin filas, sin la clave, `false`, texto «true»); solo `true`
 *     lo prende, y un `false` en cualquier fila de Mercado Pago lo apaga.
 *  2. Cuerpo del pago: el monto SIEMPRE del pedido (nunca del navegador); del formData solo lo
 *     documentado; tarjeta, PSE, Efecty y Botón Bancolombia con sus campos.
 *  3. Idempotencia, monto visto, medios del Brick.
 *  4. Lo que responde Mercado Pago: aprobado, rechazado, banco (PSE y Bancolombia), Efecty con
 *     código, valor y vencimiento reales, en revisión.
 *  5. Un solo intento vivo por pedido.
 *  6. Lo que hace el navegador con la respuesta de la ruta.
 *  7. Llamadas a Mercado Pago (crear con X-Idempotency-Key, buscar, cancelar) con `fetch` simulado.
 *  8. El código: la ruta toma el monto del pedido, valida la organización del host, no marca pagado;
 *     al navegador solo va la llave pública; el checkout sin el interruptor es el de siempre.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (r) => readFileSync(join(ROOT, r), 'utf8').replace(/\r\n/g, '\n')

const M = await import('../lib/payments/mercadoPagoEnTienda.ts')
const S = await import('../lib/payments/mercadoPagoEnTiendaServidor.ts')

const problemas = []
let casos = 0
const check = (cond, msg) => {
  casos++
  if (!cond) problemas.push(msg)
}

// ── 1. Interruptor ──────────────────────────────────────────────────────────
check(M.mercadoPagoEnTiendaPrendido([]) === false, 'sin filas: apagado')
check(M.mercadoPagoEnTiendaPrendido(null) === false, 'null: apagado')
check(M.mercadoPagoEnTiendaPrendido([{ settings: null }]) === false, 'settings null: apagado')
check(M.mercadoPagoEnTiendaPrendido([{ settings: { gateway: 'MP' } }]) === false, 'sin la clave: apagado (al revés que Bold y Wompi)')
check(M.mercadoPagoEnTiendaPrendido([{ settings: { cobrar_en_tienda: false } }]) === false, 'false: apagado')
check(M.mercadoPagoEnTiendaPrendido([{ settings: { cobrar_en_tienda: 'true' } }]) === false, 'texto «true»: apagado')
check(M.mercadoPagoEnTiendaPrendido([{ settings: { cobrar_en_tienda: true } }]) === true, 'true: prendido')
check(M.mercadoPagoEnTiendaPrendido([{ settings: { cobrar_en_tienda: true } }, { settings: {} }]) === true, 'una fila true y otra sin clave: prendido')
check(M.mercadoPagoEnTiendaPrendido([{ settings: { cobrar_en_tienda: true } }, { settings: { cobrar_en_tienda: false } }]) === false, 'un false en cualquier fila lo apaga')
check(M.mercadoPagoEnTiendaPrendido([{ settings: [true] }]) === false, 'settings arreglo: apagado')
for (const c of ['mp', 'mercadopago', 'mp_checkout']) check(M.esMetodoMercadoPago(c), `${c} es Mercado Pago`)
for (const c of ['bold_link', 'wompi', 'cash', '', null, 'toString']) check(!M.esMetodoMercadoPago(c), `${c} no es Mercado Pago`)

function baseSimulada(filas, { error = null, lanza = false } = {}) {
  const vistos = { tabla: null, eq: [], in: null }
  const q = {
    select: () => q,
    eq: (c, v) => (vistos.eq.push([c, v]), q),
    in: (c, v) => ((vistos.in = [c, v]), q),
    then: (ok) => Promise.resolve({ data: filas, error }).then(ok),
  }
  return {
    vistos,
    from: (t) => {
      if (lanza) throw new Error('caída')
      vistos.tabla = t
      return q
    },
  }
}
{
  const b = baseSimulada([{ settings: { cobrar_en_tienda: true } }])
  check((await S.interruptorMercadoPagoEnTienda(b, 333)) === true, 'servidor: prendido con true')
  check(b.vistos.tabla === 'organization_payment_methods', 'servidor: lee organization_payment_methods')
  check(b.vistos.eq.some(([c, v]) => c === 'organization_id' && v === 333), 'servidor: filtra por la organización')
  check(b.vistos.in?.[0] === 'payment_method_code' && b.vistos.in[1].includes('mp'), 'servidor: filas de Mercado Pago')
  check((await S.interruptorMercadoPagoEnTienda(baseSimulada([]), 333)) === false, 'servidor: sin filas, apagado')
  check((await S.interruptorMercadoPagoEnTienda(baseSimulada([{ settings: {} }]), 358)) === false, 'servidor: org con llave pero sin la clave, apagado')
  check((await S.interruptorMercadoPagoEnTienda(baseSimulada(null, { error: { message: 'x' } }), 1)) === false, 'servidor: error de lectura, apagado')
  check((await S.interruptorMercadoPagoEnTienda(baseSimulada(null, { lanza: true }), 1)) === false, 'servidor: excepción, apagado (no lanza)')
}

// ── 2. Cuerpo del pago ──────────────────────────────────────────────────────
const pedido = {
  order_number: 'WO-000777',
  total: 151000,
  customer_email: 'laura@correo.test',
  customer_name: 'Laura Gómez Ruiz',
  telefono: { prefijo: '+57', numero: '3001234567' },
  direccion: { address: 'Cra 7 #45-12, apto 301', city: 'Bogotá', neighborhood: 'Chapinero', department: 'Cundinamarca' },
}
const base = { pedido, documento: { tipo: 'CC', numero: '1020304050' }, notificationUrl: 'https://tienda.test/api/webhooks/mercadopago?org=7', callbackUrl: 'https://tienda.test/checkout/resultado?ref=WO-000777', ip: '190.1.2.3' }

{
  const r = M.cuerpoPagoMercadoPago({
    ...base,
    medio: 'tarjeta',
    formData: {
      token: 'abc123TOKEN',
      payment_method_id: 'visa',
      installments: 3,
      issuer_id: '205',
      transaction_amount: 1,
      description: 'hack',
      external_reference: 'OTRO',
      notification_url: 'https://malo.test',
      payer: { email: 'pagador@correo.test', identification: { type: 'CC', number: '99.888.777' } },
    },
  })
  check(r.ok, 'tarjeta: arma el cuerpo')
  const c = r.cuerpo
  check(c.transaction_amount === 151000, 'tarjeta: el monto es el del PEDIDO, no el del navegador')
  check(c.external_reference === 'WO-000777', 'tarjeta: referencia del pedido (no la del navegador)')
  check(c.description === 'Pedido WO-000777', 'tarjeta: descripción del servidor')
  check(c.notification_url === base.notificationUrl, 'tarjeta: aviso a la tienda (no el del navegador)')
  check(c.token === 'abc123TOKEN' && c.payment_method_id === 'visa' && c.installments === 3 && c.issuer_id === 205, 'tarjeta: token, marca, cuotas y emisor')
  check(c.payer.email === 'pagador@correo.test', 'tarjeta: correo del Brick')
  check(c.payer.identification.type === 'CC' && c.payer.identification.number === '99888777', 'tarjeta: documento del Brick, sin puntos')
  check(c.payer.first_name === 'Laura' && c.payer.last_name === 'Gómez Ruiz', 'tarjeta: nombre del pedido')
  check(!('callback_url' in c) && !('transaction_details' in c), 'tarjeta: sin campos de PSE')
  check(M.cuerpoPagoMercadoPago({ ...base, medio: 'tarjeta', formData: { token: 'x y', payment_method_id: 'visa', installments: 1 } }).ok === false, 'tarjeta: token raro, no')
  check(M.cuerpoPagoMercadoPago({ ...base, medio: 'tarjeta', formData: { token: 'abc', payment_method_id: 'visa', installments: 0 } }).ok === false, 'tarjeta: 0 cuotas, no')
  check(M.cuerpoPagoMercadoPago({ ...base, medio: 'tarjeta', formData: { payment_method_id: 'visa', installments: 1 } }).ok === false, 'tarjeta: sin token, no')
  const sinDoc = M.cuerpoPagoMercadoPago({ ...base, medio: 'tarjeta', formData: { token: 'abc', payment_method_id: 'master', installments: 1 } })
  check(sinDoc.ok && sinDoc.cuerpo.payer.identification.number === '1020304050' && sinDoc.cuerpo.payer.email === 'laura@correo.test', 'tarjeta: sin datos del Brick, documento y correo del pedido')
  check(M.cuerpoPagoMercadoPago({ ...base, pedido: { ...pedido, total: 0 }, medio: 'efecty', formData: {} }).ok === false, 'pedido sin total: no')
  check(M.cuerpoPagoMercadoPago({ ...base, pedido: { ...pedido, customer_email: '' }, medio: 'efecty', formData: {} }).ok === false, 'sin correo: no')
}
{
  const r = M.cuerpoPagoMercadoPago({
    ...base,
    medio: 'pse',
    formData: { payment_method_id: 'pse', transaction_details: { financial_institution: '1007' }, payer: { email: 'l@correo.test', entity_type: 'individual', identification: { type: 'CC', number: '1020304050' } }, transaction_amount: 5 },
  })
  check(r.ok, 'PSE: arma el cuerpo')
  const c = r.cuerpo
  check(c.transaction_amount === 151000 && c.payment_method_id === 'pse', 'PSE: monto del pedido')
  check(c.transaction_details.financial_institution === '1007', 'PSE: banco')
  check(c.callback_url === base.callbackUrl, 'PSE: vuelve a /checkout/resultado')
  check(c.payer.entity_type === 'individual', 'PSE: tipo de persona')
  check(c.payer.address.street_name === 'Cra 7' && c.payer.address.street_number === '45-12', 'PSE: calle y número de la dirección')
  check(c.payer.address.neighborhood === 'Chapinero' && c.payer.address.city === 'Bogotá' && c.payer.address.federal_unit === 'Cundinamarca', 'PSE: barrio, ciudad y departamento')
  check(!('zip_code' in c.payer.address), 'PSE: no inventa el código postal')
  check(c.payer.phone.area_code === '57' && c.payer.phone.number === '3001234567', 'PSE: celular')
  check(c.additional_info.ip_address === '190.1.2.3', 'PSE: IP del comprador')
  check(M.cuerpoPagoMercadoPago({ ...base, medio: 'pse', formData: { payer: { entity_type: 'individual' } } }).ok === false, 'PSE: sin banco, no')
  check(M.cuerpoPagoMercadoPago({ ...base, callbackUrl: null, medio: 'pse', formData: { transaction_details: { financial_institution: '1' }, payer: { entity_type: 'individual' } } }).ok === false, 'PSE: sin vuelta segura, no')
  check(M.cuerpoPagoMercadoPago({ ...base, medio: 'pse', formData: { transaction_details: { financial_institution: '1' }, payer: { entity_type: 'empresa' } } }).ok === false, 'PSE: tipo de persona raro, no')
}
{
  const r = M.cuerpoPagoMercadoPago({ ...base, medio: 'efecty', formData: { payment_method_id: 'efecty', payer: { email: 'l@correo.test' } } })
  check(r.ok && r.cuerpo.payment_method_id === 'efecty' && r.cuerpo.transaction_amount === 151000, 'Efecty: medio y monto del pedido')
  const b = M.cuerpoPagoMercadoPago({ ...base, medio: 'bancolombia', formData: {} })
  check(b.ok && b.cuerpo.payment_method_id === 'boton_bancolombia', 'Bancolombia: payment_method_id documentado')
  check(b.cuerpo.point_of_interaction?.type === 'CHECKOUT' && b.cuerpo.callback_url === base.callbackUrl, 'Bancolombia: CHECKOUT y URL de retorno')
  check(b.cuerpo.payer.email === 'laura@correo.test', 'Bancolombia: correo del pedido')
  const chico = M.cuerpoPagoMercadoPago({ ...base, pedido: { ...pedido, total: 900 }, medio: 'bancolombia', formData: {} })
  check(!chico.ok && chico.codigo === 'MONTO_FUERA_DE_RANGO', 'Bancolombia: menos de $ 1.000, no')
  const grande = M.cuerpoPagoMercadoPago({ ...base, pedido: { ...pedido, total: 30000001 }, medio: 'bancolombia', formData: {} })
  check(!grande.ok && grande.codigo === 'MONTO_FUERA_DE_RANGO', 'Bancolombia: más de $ 30.000.000, no')
  check(M.partirDireccion('Calle 10 # 5-20').numero === '5-20', 'dirección con espacio tras #')
  check(M.partirDireccion('Vereda El Salitre').calle === 'Vereda El Salitre' && M.partirDireccion('Vereda El Salitre').numero === '', 'dirección sin #')
}

// ── 3. Idempotencia, monto visto y medios del Brick ─────────────────────────
{
  const id = M.nuevoIntentoPago()
  const llave = M.llaveIdempotencia('WO-000777', id)
  check(typeof llave === 'string' && llave.startsWith('WO-000777-') && llave.includes(id), 'llave = referencia del pedido + intento')
  check(M.llaveIdempotencia('WO-000777', id) === llave, 'misma referencia y mismo intento: misma llave (un reintento de red no cobra dos veces)')
  check(M.llaveIdempotencia('WO-000777', M.nuevoIntentoPago()) !== llave, 'otro «Pagar»: otra llave')
  check(M.llaveIdempotencia('WO 1', id) === null && M.llaveIdempotencia('WO-1', 'corto') === null && M.llaveIdempotencia('', id) === null, 'llave: datos raros, null')
  check(M.montoVistoCoincide(151000, '151000.00') && M.montoVistoCoincide(151000.4, 151000), 'monto visto igual (con redondeo)')
  check(!M.montoVistoCoincide(141000, 151000) && !M.montoVistoCoincide('x', 151000) && !M.montoVistoCoincide(1, 0), 'monto visto distinto: no se cobra')
  check(M.medioDelBrick('credit_card', 'visa') === 'tarjeta' && M.medioDelBrick('debit_card', 'debvisa') === 'tarjeta', 'Brick: tarjetas')
  check(M.medioDelBrick('bank_transfer', 'pse') === 'pse' && M.medioDelBrick('ticket', 'efecty') === 'efecty', 'Brick: PSE y Efecty')
  check(M.medioDelBrick('wallet_purchase', 'x') === null && M.medioDelBrick('ticket', 'otro') === null, 'Brick: otros medios, no')
}

// ── 4. Lo que responde Mercado Pago ─────────────────────────────────────────
{
  check(M.desenlacePago({ status: 'approved' }).tipo === 'aprobado', 'aprobado')
  const rech = M.desenlacePago({ status: 'rejected', status_detail: 'cc_rejected_insufficient_amount' })
  check(rech.tipo === 'rechazado' && rech.detalle === 'cc_rejected_insufficient_amount', 'rechazado con motivo')
  const pse = M.desenlacePago({ status: 'pending', payment_method_id: 'pse', transaction_details: { external_resource_url: 'https://banco.test/pse?x=1' } })
  check(pse.tipo === 'banco' && pse.url === 'https://banco.test/pse?x=1', 'PSE pendiente: al banco')
  const bc = M.desenlacePago({ status: 'pending', payment_method_id: 'boton_bancolombia', payment_method: { data: { external_resource_url: 'https://bancolombia.test/a' } } })
  check(bc.tipo === 'banco' && bc.url === 'https://bancolombia.test/a', 'Bancolombia pendiente: a Bancolombia (payment_method.data)')
  check(M.desenlacePago({ status: 'pending', payment_method_id: 'pse', transaction_details: { external_resource_url: 'http://inseguro.test' } }).tipo === 'en_proceso', 'URL del banco sin https: no se sigue')
  const ef = M.desenlacePago({
    status: 'pending',
    payment_method_id: 'efecty',
    transaction_amount: 151000,
    date_of_expiration: '2026-12-03T23:59:59.000-04:00',
    transaction_details: { payment_method_reference_id: '1234567890', external_resource_url: 'https://www.mercadopago.com.co/payments/1/ticket' },
  })
  check(ef.tipo === 'efecty', 'Efecty pendiente: código')
  check(ef.efecty.codigo === '1234567890' && ef.efecty.monto === 151000, 'Efecty: código y valor reales')
  check(ef.efecty.venceEn === '2026-12-03T23:59:59.000-04:00', 'Efecty: vencimiento real de Mercado Pago')
  check(ef.efecty.urlComprobante?.startsWith('https://'), 'Efecty: comprobante')
  check(M.datosEfecty({ payment_method_id: 'efecty', transaction_amount: 1 }) === null, 'Efecty sin código: null')
  check(M.datosEfecty({ payment_method_id: 'efecty', transaction_amount: 9, barcode: { content: '4455' } })?.codigo === '4455', 'Efecty: código de barras de respaldo')
  check(M.desenlacePago({ status: 'in_process', payment_type_id: 'credit_card' }).tipo === 'en_proceso', 'tarjeta en revisión')
}

// ── 5. Un solo intento vivo por pedido ──────────────────────────────────────
{
  const ahora = Date.parse('2026-11-30T20:00:00Z')
  const efectyVivo = { id: 1, status: 'pending', external_reference: 'WO-1', payment_method_id: 'efecty', payment_type_id: 'ticket', date_of_expiration: '2026-12-03T20:00:00Z', date_created: '2026-11-30T19:50:00Z' }
  const pseVivo = { id: 2, status: 'pending', external_reference: 'WO-1', payment_method_id: 'pse', payment_type_id: 'bank_transfer', date_of_expiration: '2026-11-30T20:10:00Z', date_created: '2026-11-30T19:55:00Z', transaction_details: { external_resource_url: 'https://banco.test' } }
  const vencido = { ...pseVivo, id: 3, date_of_expiration: '2026-11-30T19:59:00Z' }
  const ajeno = { ...efectyVivo, id: 4, external_reference: 'WO-2' }
  check(M.pagoVivo([vencido, ajeno], 'WO-1', ahora) === null, 'vencido o de otro pedido: ninguno vivo')
  check(M.pagoVivo([efectyVivo, pseVivo], 'WO-1', ahora)?.id === 2, 'el vivo más reciente')
  check(M.pagoVivo([{ status: 'rejected', external_reference: 'WO-1' }], 'WO-1', ahora) === null, 'rechazado no está vivo')
  check(M.accionConPagoVivo(null, 'tarjeta').tipo === 'crear', 'ninguno vivo: crear')
  check(M.accionConPagoVivo(efectyVivo, 'efecty').tipo === 'reutilizar', 'Efecty vivo y Efecty otra vez: el MISMO código')
  check(M.accionConPagoVivo(efectyVivo, 'tarjeta').tipo === 'cancelar_y_crear', 'Efecty vivo y tarjeta: cancelar el Efecty y crear')
  check(M.accionConPagoVivo(pseVivo, 'pse').tipo === 'reutilizar', 'PSE vivo y PSE: el MISMO banco')
  check(M.accionConPagoVivo(pseVivo, 'tarjeta').tipo === 'esperar', 'PSE vivo y tarjeta: esperar (no cobrar dos veces)')
  check(M.accionConPagoVivo({ ...pseVivo, payment_method_id: 'boton_bancolombia' }, 'bancolombia').tipo === 'esperar', 'Bancolombia vivo: esperar (su enlace es de un solo acceso)')
  check(M.accionConPagoVivo({ status: 'in_process', payment_type_id: 'credit_card' }, 'tarjeta').tipo === 'esperar', 'tarjeta en revisión: esperar')
  check(M.hayAprobado([{ status: 'approved', external_reference: 'WO-1' }], 'WO-1') && !M.hayAprobado([{ status: 'approved', external_reference: 'WO-2' }], 'WO-1'), 'aprobado solo de ESA referencia')
}

// ── 6. Navegador: respuesta de la ruta ──────────────────────────────────────
{
  const p = (ok, d) => M.pasoTrasRespuesta(ok, d)
  check(p(true, { desenlace: 'aprobado' }).tipo === 'resultado' && p(true, { desenlace: 'aprobado' }).status === 'approved', 'aprobado: a la confirmación')
  const e = p(true, { desenlace: 'efecty' })
  check(e.tipo === 'resultado' && e.status === 'pending' && e.efecty === true, 'Efecty: a la página de resultado con el código')
  check(p(true, { desenlace: 'banco', url: 'https://banco.test/x' }).tipo === 'banco', 'banco: al banco')
  check(p(true, { desenlace: 'banco', url: 'javascript:alert(1)' }).tipo === 'error', 'banco con URL rara: error, no se navega')
  check(p(true, { desenlace: 'rechazado' }).tipo === 'rechazado', 'rechazado: el aviso de siempre')
  check(p(true, { desenlace: 'en_proceso' }).tipo === 'resultado', 'en revisión: resultado pendiente')
  const m = p(false, { codigo: 'MONTO_DISTINTO', total: 160000 })
  check(m.tipo === 'monto' && m.total === 160000, 'monto distinto: se muestra el real')
  check(p(false, { codigo: 'NO_EN_TIENDA' }).tipo === 'redirigir' && p(false, { codigo: 'REDIRIGIR' }).tipo === 'redirigir', 'no disponible: la redirección de siempre')
  check(p(false, { codigo: 'YA_PAGADO' }).tipo === 'resultado', 'ya pagado: a la confirmación')
  check(p(false, { error: 'Tienes un pago con tu banco sin terminar.' }).mensaje === 'Tienes un pago con tu banco sin terminar.', 'otro error: el mensaje del servidor')
  check(p(false, null).tipo === 'error', 'sin respuesta: error')
  check(M.rutaResultado('WO-1', { status: 'pending', efecty: true }) === '/checkout/resultado?ref=WO-1&status=pending&medio=efecty', 'ruta de resultado con Efecty')
  check(M.rutaResultado('WO-1', { status: 'approved', efecty: false }) === '/checkout/resultado?ref=WO-1&status=approved', 'ruta de resultado aprobado')
  check(M.origenTienda('tienda.test') === 'https://tienda.test' && M.origenTienda('localhost:3000') === null && M.origenTienda('10.0.0.1') === null, 'origen de la tienda solo con host público')
  check(M.urlRetornoPedido('https://tienda.test', 'WO-1') === 'https://tienda.test/checkout/resultado?ref=WO-1', 'URL de retorno de siempre')
}

// ── 7. Llamadas a Mercado Pago (fetch simulado) ─────────────────────────────
{
  const llamadas = []
  const fetchFalso = (respuesta, ok = true, status = 200) => async (url, init) => {
    llamadas.push({ url, init })
    return { ok, status, json: async () => respuesta }
  }
  const r = await S.crearPagoMercadoPago('TOKEN-SECRETO', { transaction_amount: 151000 }, 'WO-1-abc12345', fetchFalso({ id: 99, status: 'approved' }, true, 201))
  const ll = llamadas.at(-1)
  check(r.ok && r.pago.id === 99, 'crear: devuelve el pago')
  check(ll.url === 'https://api.mercadopago.com/v1/payments' && ll.init.method === 'POST', 'crear: POST /v1/payments')
  check(ll.init.headers['X-Idempotency-Key'] === 'WO-1-abc12345', 'crear: X-Idempotency-Key')
  check(ll.init.headers.Authorization === 'Bearer TOKEN-SECRETO', 'crear: access token en el servidor')
  check(JSON.parse(ll.init.body).transaction_amount === 151000, 'crear: el cuerpo armado tal cual')
  const malo = await S.crearPagoMercadoPago('T', {}, 'k-12345678', fetchFalso({ message: 'invalid' }, false, 400))
  check(!malo.ok && malo.estado === 400, 'crear: Mercado Pago no lo acepta → ok false (redirección)')
  const caido = await S.crearPagoMercadoPago('T', {}, 'k-12345678', async () => { throw new Error('red') })
  check(!caido.ok && caido.estado === null, 'crear: sin red → ok false, no lanza')
  const busc = await S.buscarPagosMercadoPago('T', 'WO-1', fetchFalso({ results: [{ id: 1 }] }))
  check(Array.isArray(busc) && busc.length === 1 && llamadas.at(-1).url.includes('external_reference=WO-1'), 'buscar: por referencia')
  check((await S.buscarPagosMercadoPago('T', 'WO-1', fetchFalso({}, false, 500))) === null, 'buscar: error → null (la ruta no cobra a ciegas)')
  check((await S.cancelarPagoMercadoPago('T', 5, fetchFalso({ status: 'cancelled' }))) === true && llamadas.at(-1).init.method === 'PUT', 'cancelar: PUT status cancelled')
  check((await S.cancelarPagoMercadoPago('T', 5, fetchFalso({ status: 'pending' }))) === false, 'cancelar: si no quedó cancelado, false')
}

// ── 8. El código ────────────────────────────────────────────────────────────
{
  const ruta = leer('app/api/checkout/mercadopago/pago/route.ts')
  check(ruta.includes('getOrgIdDelHost()') && ruta.includes('getOrder(supabase, orderNumber, hostOrgId)'), 'ruta: pedido de la organización del host')
  check(ruta.includes('status: 403'), 'ruta: pedido de otra organización → 403')
  check(ruta.includes('total: order.total') && !/transaction_amount/.test(ruta), 'ruta: el monto sale del pedido')
  check(ruta.includes('montoVistoCoincide(cuerpo?.montoVisto, order.total)'), 'ruta: compara el total visto con el del pedido')
  check(ruta.includes('configMercadoPagoEnTienda(supabase, organizationId)') && ruta.includes("'NO_EN_TIENDA'"), 'ruta: solo con el interruptor y las llaves')
  check(!ruta.includes('aplicarPagoPedidoWeb') && !/payment_status:\s*'paid'/.test(ruta) && !ruta.includes('notifyErpAutoConfirm'), 'ruta: NO marca pagado (webhook y consulta de siempre)')
  check(ruta.includes('llaveIdempotencia(') && ruta.includes('hayAprobado(') && ruta.includes('accionConPagoVivo('), 'ruta: idempotencia y un solo intento vivo')
  check(ruta.includes('intentoDeMercadoPago(pago)'), 'ruta: el intento al historial (correo de rechazo de siempre)')
  check(ruta.includes("advance_status === 'pending'"), 'ruta: sin anticipo de contraentrega (se cobra como hoy)')
  check(!/console\.(log|error|warn)\([^)]*accessToken/.test(ruta), 'ruta: el access token no va a los registros')

  const config = leer('lib/payments/mercadoPagoEnTiendaConfig.ts')
  check(/brickMercadoPagoDeOrg[\s\S]*?return config \? \{ publicKey: config\.publicKey \} : null/.test(config), 'al navegador solo va la llave pública')
  const pagina = leer('app/checkout/page.tsx')
  check(pagina.includes('brickMercadoPagoDeOrg(supabaseWs, organization.id)') && !pagina.includes('accessToken'), 'checkout: la página no toca el access token')

  const wizard = leer('components/site/CheckoutWizard.tsx')
  check(wizard.includes('const mpEnTienda = !!mercadoPagoEnTienda && !mpFallo && esMetodoMercadoPago(paymentMethod)'), 'checkout: Brick solo con el interruptor, sin fallo y con Mercado Pago elegido')
  check(wizard.includes('accion={isOnePage && !mpEnTienda ?'), 'checkout: el botón del resumen se va mientras el Brick está')
  check((wizard.match(/isOnePage && cartItems\.length > 0 && !mpEnTienda && !rechazoEnPagina/g) || []).length === 3, 'checkout: las barras fijas y su espacio se van mientras el Brick está')
  check(wizard.includes('if (isOnlineGateway && mpPago) {') && wizard.includes('} else if (isOnlineGateway) {'), 'checkout: sin mpPago, el cobro de siempre por /api/checkout/init')
  check(/accionAlPagarOtraVez\(previo, orderPayload, true, Date\.now\(\)\)\.tipo !== 'nuevo'/.test(wizard), 'checkout: reutiliza el MISMO pedido con los mismos datos')
  check(wizard.includes("fetch('/api/checkout/mercadopago/pago'") && !/transaction_amount/.test(wizard), 'checkout: el navegador no manda monto a cobrar')
  check(wizard.includes("onNoDisponible={() => setMpFallo(true)}"), 'checkout: si el Brick no carga, vuelve el botón de siempre')
  check(wizard.includes("paso.tipo === 'redirigir'") && wizard.includes("fetch('/api/checkout/init'"), 'checkout: Mercado Pago no acepta → redirección de siempre sobre el mismo pedido')

  const resultado = leer('app/checkout/resultado/page.tsx')
  check(resultado.includes('efectyPendienteDelPedido(') && resultado.includes('<InstruccionesEfecty'), 'resultado: código de Efecty')
  check(resultado.includes('aplicarPagoPedidoWeb(supabase, data, resultado, \'resultado\')'), 'resultado: la confirmación de siempre')
  const efecty = leer('components/site/checkout/InstruccionesEfecty.tsx')
  check(efecty.includes('Copiar código') && efecty.includes('navigator.clipboard.writeText(codigo)'), 'Efecty: botón «Copiar código»')

  const brick = leer('lib/payments/mercadoPagoBrickCliente.ts')
  check(brick.includes("'https://sdk.mercadopago.com/js/v2'") && brick.includes("create('payment'"), 'Brick: SDK oficial y Payment Brick')
  check(/bankTransfer: 'all'/.test(brick) && /ticket: 'all'/.test(brick) && /creditCard: 'all'/.test(brick) && !/mercadoPago: 'all'/.test(brick), 'Brick: tarjeta, PSE y Efecty (sin cuenta de Mercado Pago)')
  const comp = leer('components/site/checkout/MercadoPagoEnTienda.tsx')
  check(comp.includes('controlador?.unmount()'), 'Brick: se desmonta al salir')
  check(comp.includes("medio: 'bancolombia'"), 'Botón Bancolombia junto al Brick')

  const init = leer('app/api/checkout/init/route.ts')
  check(!init.includes('mercadoPagoEnTienda'), 'init: sin cambios por esto (la redirección de siempre)')
  const webhook = leer('app/api/webhooks/mercadopago/route.ts')
  check(!webhook.includes('mercadoPagoEnTienda'), 'webhook: sin cambios (confirma igual que siempre)')
}

if (problemas.length > 0) {
  console.error(`verify-mercadopago-en-tienda: ${problemas.length} de ${casos} casos fallan`)
  for (const p of problemas) console.error(`  - ${p}`)
  process.exit(1)
} else {
  console.log(`verify-mercadopago-en-tienda: ${casos} casos OK`)
}
