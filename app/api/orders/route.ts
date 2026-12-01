import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rateLimit'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'
import { sendOrderConfirmationEmail } from '@/lib/email/send-order-confirmation'
import { cargarMarcaPedido } from '@/lib/email/cargarMarcaPedido'
import { claveResend } from '@/lib/orders/claveResend'
import { consultarMetodoPasarela } from '@/lib/orders/metodoPasarela'
import { evaluateCartPromotions } from '@/lib/promotions'
import { getDefaultTax } from '@/lib/supabase/queries'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { getAuthCustomer } from '@/lib/get-auth-customer'
import { esColumnaAusente, validarMetodoEnSede } from '@/lib/payments/metodosPorSucursal'
import { esSede, leerCartaSede, resolverSedeCarta, type CartaSede } from '@/lib/products/carta-sede'
import { construirFilasPedido, lineasCorreoPedido } from '@/lib/orders/lineas-pedido'
import { lineasResueltasConFoto } from '@/lib/orders/fotosLinea'
import { origenSitio } from '@/lib/orders/cargarOrigenSitio'
import { calcularImpuestoPedido } from '@/lib/orders/impuestoPedido'
import { leerTarifasProductos } from '@/lib/orders/leerTarifasProducto'
import {
  desfasesDePrecio,
  productIdDeLinea,
  resolverLineasPedido,
  subtotalDeLineas,
  type LineaCliente,
  type MotivoProblema,
} from '@/lib/products/precio-servidor'
import { leerDatosPrecio } from '@/lib/products/precio-servidor-lectura'
import { validarCupon } from '@/lib/coupons/validar-cupon'
import { buscarOCrearCliente, cancelarPedidoWeb, guardarDireccionPrincipal, leerContextoPedido, sedeDePedidoWeb, tipoEntregaCliente } from '@/lib/orders/pedidoWeb'
import { evaluarDisponibilidadPedido, horarioSedeObligatorio } from '@/lib/orders/disponibilidadPedido'
import { horarioDeSede, hoyEnZona } from '@/lib/restaurant/horario'
import { resolverEnvio } from '@/lib/shipping/resolveShipping'
import { esDomicilio, etiquetaTipoEntrega } from '@/lib/orders/estados-pedido'
import { gruposActivos } from '@/lib/shipping/opcionesDomicilio'
import { cotizarDomicilioWeb } from '@/lib/shipping/cotizarZonas'
import { evaluarContraentregaServidor, pasarelaElegida, type EvaluacionServidor } from '@/lib/contraentrega/contraentregaServidor'
import type { TipoEntregaPedido } from '@/lib/contraentrega/reglaContraentrega'
import { fraseMedios, textoMotivo } from '@/lib/contraentrega/textosContraentrega'
import { enviarCorreoAnticipoPendiente } from '@/lib/contraentrega/correoAnticipo'
import { envioDeZona, usaZonas } from '@/lib/shipping/domicilioZonas'
import { subtotalParaEnvioGratis } from '@/lib/shipping/envioGratisDescontado'
import { rutaSeguimiento, tokenSeguimiento } from '@/lib/orders/tokenSeguimiento'
import { momentoPedido } from '@/lib/restaurant/ventanaPedido'
import { insertarConNumero } from '@/lib/orders/numeroPedido'
import { buscarMesaDeOrganizacion, notaMesa, type MesaPedido } from '@/lib/orders/mesaPedido'
import { etiquetaMesa } from '@/lib/orders/nombreMesa'
import { leerFacturaDelPedido } from '@/components/site/checkout/facturaEmpresa'
import { guardarDocumentoPedido } from '@/lib/orders/documentoCliente'
import { faltantesFormularioPedido, mensajeFaltantes } from '@/lib/orders/formularioPedido'
import { avisarErpRondaMesa, buscarRondaPorClave, claveRondaValida, comensalDeRonda, esRondaDuplicada, filasConComensal, filasSinComensal, rechazaClaveRonda, rechazaComensal, tieneCorreo, type ResultadoRondaMesa } from '@/lib/orders/rondaMesa'

export const dynamic = 'force-dynamic'

function getSupabase() {
  return createAdminClient() || createPublicClient()
}

/** Importe opcional del cliente (envío, propina): ausente = 0; negativo o ilegible = inválido. */
function importeNoNegativo(valor: unknown): number | null {
  if (valor === undefined || valor === null || valor === '') return 0
  const n = Number(valor)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Motivos que significan «este producto no se puede pedir» (el resto: la línea está mal armada). */
const MOTIVOS_PRODUCTO: ReadonlySet<MotivoProblema> = new Set<MotivoProblema>([
  'no_disponible', 'inactivo', 'sin_precio', 'no_disponible_en_sede',
])

const redondear2 = (n: number): number => Math.round(n * 100) / 100

/** Pasarelas cuyo webhook envía el correo al pasar el pago a `paid` (app/api/webhooks/wompi_co). */
const PASARELAS_CON_CORREO_AL_PAGAR: ReadonlySet<string> = new Set(['wompi', 'wompi_co'])

/** Mensajes de los domicilios que el servidor no acepta (logística Fase 1, zonas). */
const MENSAJE_BLOQUEO_ENVIO: Record<string, string> = {
  FUERA_DE_COBERTURA: 'Tu dirección está fuera de nuestras zonas de domicilio. Elige otra dirección, transportadora o recoger.',
  PEDIDO_MINIMO_DOMICILIO: 'Tu pedido no llega al mínimo para domicilio en tu zona.',
  TARIFA_ENVIO_INVALIDA: 'La tarifa de envío cambió. Vuelve a elegir cómo recibir tu pedido.',
}

/**
 * El insert con `dine_in` falló porque la base aún no tiene la migración E1: CHECK de
 * `delivery_type` (23514) o columna `restaurant_table_id` inexistente (PGRST204 / 42703).
 */
function rechazaComerAqui(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  const msg = String(error.message || '')
  if (error.code === '23514') return msg.includes('delivery_type')
  return (error.code === 'PGRST204' || error.code === '42703') && msg.includes('restaurant_table_id')
}

/**
 * POST /api/orders — crea un pedido web.
 *
 * Todo lo que es dinero se calcula aquí (lib/products/precio-servidor.ts):
 * - Precio de cada línea: `web_price` de la sede → precio vigente que muestra el sitio (o el del
 *   padre si la variante no tiene). Extras de modificadores: los de la base, validados contra el
 *   producto de la línea. El `price` y los `extraPrice` del cliente solo sirven para detectar
 *   que vio otro precio: en ese caso 409 PRECIOS_CAMBIARON con los precios nuevos.
 * - Subtotal, impuesto, promociones y cupón se recalculan sobre esos precios. El `subtotal`, el
 *   `total` y el `couponDiscount` del cliente se ignoran (solo se registra el desfase).
 * - Envío: lo decide SIEMPRE el servidor; el `shipping` del navegador se ignora (antes se cobraba
 *   salvo con ORDERS_ENFORCE_SERVER_SHIPPING=true y aceptaba `shipping: 0`). Domicilio propio con
 *   zonas configuradas: `logistica_cotizar_envio` (lib/shipping/cotizarZonas.ts); fuera de
 *   cobertura o bajo el mínimo, 422. Sin zonas, transportadora o sin cotización: la tarifa elegida
 *   o la plana (lib/shipping/resolveShipping.ts), como antes.
 *   Propina: sale del cliente, nunca negativa.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const {
      organizationId, branchId, customer, customerId: authCustomerId, items: itemsCliente,
      subtotal, shipping, total, paymentMethod: paymentMethodCliente,
      deliveryType, deliveryAddress,
      tipAmount, isScheduled, scheduledAt, tableName, tableRef, shippingRateId,
      couponCode, couponId, couponDiscount, grupoEnvio,
      promoDiscount, promotionIds, dinerLabel, roundKey, anticipoPasarela,
      factura: facturaBody
    } = body
    // Mismo trim que /api/promotions/check: el código se valida, se evalúa en promociones y se guarda limpio.
    const paymentMethod = typeof paymentMethodCliente === 'string' ? paymentMethodCliente.trim() : paymentMethodCliente

    // Límite de pedidos por IP y por correo (CLAUDE.md: /api/orders). Generoso por IP porque
    // en un restaurante muchos clientes piden en mesa desde la misma red; en memoria por
    // instancia: frena ráfagas, no reemplaza un limitador distribuido.
    const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'sin-ip'
    const correo = typeof customer?.email === 'string' ? customer.email.trim().toLowerCase() : ''
    const porIp = checkRateLimit(`orders:ip:${ip}`, 60, 10 * 60 * 1000)
    const porCorreo = correo ? checkRateLimit(`orders:email:${correo}`, 10, 10 * 60 * 1000) : { allowed: true }
    if (!porIp.allowed || !porCorreo.allowed) {
      console.warn('[Orders] Límite de pedidos alcanzado', { ip, porCorreo: !porCorreo.allowed })
      return NextResponse.json(
        { error: 'Recibimos demasiados pedidos seguidos. Espera unos minutos e inténtalo de nuevo.', code: 'DEMASIADOS_PEDIDOS' },
        { status: 429 }
      )
    }

    if (!organizationId || !customer || !Array.isArray(itemsCliente) || itemsCliente.length === 0) {
      return NextResponse.json(
        { error: 'Faltan campos requeridos' },
        { status: 400 }
      )
    }
    const items: LineaCliente[] = itemsCliente

    // ── Organización del contexto (host), nunca la del body ──
    // Si el host resuelve una organización y el body trae otra: 403 y se registra.
    // Si el host no resuelve (p. ej. localhost sin subdominio), se conserva el
    // comportamiento anterior: se usa la del body.
    const hostOrgId = await getOrgIdDelHost()
    if (hostOrgId !== null && Number(organizationId) !== hostOrgId) {
      console.warn('[Orders] organizationId del body distinto al del host', {
        hostOrgId, bodyOrgId: organizationId,
      })
      return NextResponse.json(
        { error: 'La organización del pedido no corresponde a este sitio' },
        { status: 403 }
      )
    }
    const contextOrgId: number = hostOrgId ?? Number(organizationId)
    if (!Number.isInteger(contextOrgId) || contextOrgId <= 0) {
      return NextResponse.json({ error: 'Organización inválida' }, { status: 400 })
    }

    // ── Envío y propina: importes del cliente, nunca negativos (restarían del total) ──
    let resolvedShipping = importeNoNegativo(shipping)
    const resolvedTip = importeNoNegativo(tipAmount)
    if (resolvedShipping === null || resolvedTip === null) {
      console.warn('[Orders] Envío o propina inválidos', { organizationId: contextOrgId, shipping, tipAmount })
      return NextResponse.json({ error: 'El valor del envío o de la propina no es válido' }, { status: 400 })
    }

    const supabase = getSupabase()

    // ── F5: Validar branchId pertenece a la organización ──
    // Si el cliente envía un branchId numérico (outlet), verificar que la
    // sucursal existe y pertenece a la organización antes de usarlo.
    if (Number.isFinite(branchId)) {
      const { data: validBranch } = await (supabase as any)
        .from('branches')
        .select('id')
        .eq('id', branchId)
        .eq('organization_id', contextOrgId)
        .maybeSingle()

      if (!validBranch) {
        return NextResponse.json(
          { error: 'branch_id no pertenece a la organización' },
          { status: 400 }
        )
      }
    }

    // ── Obtener branch_id (necesario para stock) ──
    // Prioridad: sucursal marcada como fuente de inventario web > principal > primera.
    // F5: Si branchId es numérico y válido, se usa explícitamente sin fallback.
    let resolvedBranchId = branchId
    if (!Number.isFinite(resolvedBranchId)) {
      const { data: branches } = await (supabase as any)
        .from('branches')
        .select('id, is_main, is_web_stock_source')
        .eq('organization_id', contextOrgId)
        .eq('is_active', true)
        .order('id', { ascending: true })

      resolvedBranchId = sedeDePedidoWeb<{ id: number; is_main: boolean | null; is_web_stock_source: boolean | null }>(branches)
    }

    const sedeExplicita: number | null = Number.isFinite(branchId) ? Number(branchId) : null
    // Sede cuya carta y precios aplican al pedido (contrato de B, lib/products/carta-sede.ts): la
    // de la página o, en el sitio principal, la sede principal — la misma que edita el negocio en
    // «Carta por sede» y la que pinta la carta. No es `resolvedBranchId` (que prioriza la sede
    // fuente de inventario web): esa sigue mandando para el stock.
    const sedeCarta = await resolverSedeCarta(contextOrgId, sedeExplicita)

    // ── Comer aquí: la mesa se valida en el servidor (lib/orders/mesaPedido.ts) ──
    // Solo con deliveryType 'dine_in'. La referencia (uuid que guardó useMesaQR, o el nombre de
    // un QR antiguo en `tableName`) debe ser una mesa de esta organización y de la sede de la
    // carta; si no, 400 MESA_INVALIDA. La sede del pedido pasa a ser la de la mesa. Cualquier otro
    // tipo ignora la mesa: un QR viejo ya no convierte un domicilio en «comer aquí».
    let mesaPedido: MesaPedido | null = null
    if (deliveryType === 'dine_in') {
      const ref = tableRef ?? tableName
      if (!ref) {
        return NextResponse.json(
          { error: 'Indica tu mesa para pedir «Comer aquí».', code: 'MESA_REQUERIDA' },
          { status: 400 }
        )
      }
      const resultadoMesa = await buscarMesaDeOrganizacion(supabase as any, contextOrgId, ref, sedeCarta)
      if (!resultadoMesa.ok) {
        console.warn('[Orders] Mesa no válida', { organizationId: contextOrgId, sedeCarta, motivo: resultadoMesa.motivo })
        return NextResponse.json(
          {
            error: resultadoMesa.motivo === 'otra_sede'
              ? 'Esa mesa es de otra sede. Escanea el QR de tu mesa o elige otra forma de entrega.'
              : 'No encontramos esa mesa. Escanea de nuevo el QR de tu mesa o elige otra forma de entrega.',
            code: 'MESA_INVALIDA',
          },
          { status: resultadoMesa.motivo === 'error' ? 503 : 400 }
        )
      }
      mesaPedido = resultadoMesa.mesa
      resolvedBranchId = mesaPedido.branch_id
      // En la mesa no hay envío, diga lo que diga el cliente.
      resolvedShipping = 0
    } else {
      // Domicilio o recoger: sin mesa, exactamente como antes.
    }

    // ── Formulario del checkout del ERP (Parte F; lib/orders/formularioPedido.ts) ──
    // Solo si la organización lo configuró: los indispensables siempre (correo, nombre; dirección y
    // municipio a domicilio) y lo que el ERP volvió obligatorio. Sin configuración, la ronda de la
    // mesa o un fallo de lectura: nada nuevo, exactamente como antes.
    if (!mesaPedido) {
      const faltan = await faltantesFormularioPedido(supabase as any, contextOrgId, {
        email: customer.email,
        phone: customer.phone,
        firstName: customer.firstName,
        address: deliveryType === 'delivery' ? (deliveryAddress?.address ?? customer.address) : customer.address,
        city: deliveryType === 'delivery' ? (deliveryAddress?.city ?? customer.city) : customer.city,
        notes: customer.notes,
        entrega: deliveryType,
      })
      if (faltan.length > 0) {
        console.warn('[Orders] Pedido sin los datos del formulario del checkout', { organizationId: contextOrgId, faltan })
        return NextResponse.json({ error: mensajeFaltantes(faltan), code: 'DATOS_INCOMPLETOS', campos: faltan }, { status: 400 })
      } else {
        // Completo (o sin configuración): sigue como siempre.
      }
    } else {
      // Ronda de la mesa (Carta QR): no pide estos datos, como antes.
    }

    // ── Carta QR: idempotencia de la ronda (lib/orders/rondaMesa.ts) ──
    // Misma `roundKey` en esta mesa con un pedido vivo = doble clic o reintento: se devuelve ese
    // pedido y no se crea otro. La mesa y la organización son las validadas aquí, no las del body.
    const claveRonda = claveRondaValida(roundKey, !!mesaPedido)
    if (mesaPedido && claveRonda) {
      const previa = await buscarRondaPorClave(supabase as any, contextOrgId, mesaPedido.id, claveRonda)
      if (previa) {
        console.warn('[Orders] Ronda de mesa repetida: se devuelve la ya creada', { organizationId: contextOrgId, orderId: previa.id })
        return NextResponse.json({
          success: true,
          duplicada: true,
          orderId: previa.id,
          orderNumber: previa.order_number,
          trackingToken: tokenSeguimiento(contextOrgId, previa.id),
          message: 'Esta ronda ya estaba enviada',
        })
      } else {
        // Primera vez que llega esta ronda: sigue el flujo de siempre.
      }
    } else {
      // Sin mesa o sin clave: exactamente como antes.
    }

    // ── Método de pago por sede (ERP 20261028180000: branch_ids NULL = todas) ──
    // El checkout ya oculta los métodos de otra sede; aquí se impide que un cliente manipulado (o
    // una pestaña vieja) cree el pedido con uno no habilitado en la sede donde queda el pedido.
    // Sin columna, sin fila del método (pasarelas) o si la lectura falla: se acepta como antes.
    if (typeof paymentMethod === 'string' && paymentMethod.trim() && Number.isFinite(Number(resolvedBranchId))) {
      const { data: filasMetodo, error: errorMetodo } = await (supabase as any)
        .from('organization_payment_methods')
        .select('branch_ids, website_display_name, payment_methods (name)')
        .eq('organization_id', contextOrgId)
        .eq('payment_method_code', paymentMethod)
      if (errorMetodo) {
        if (!esColumnaAusente(errorMetodo, 'branch_ids')) {
          console.error('[Orders] No se pudo validar el método de pago por sede; se acepta', {
            organizationId: contextOrgId, branchId: resolvedBranchId, error: errorMetodo.message,
          })
        }
      } else {
        const validacion = validarMetodoEnSede(filasMetodo, paymentMethod, Number(resolvedBranchId))
        if (!validacion.ok) {
          console.warn('[Orders] Método de pago no habilitado en la sede', {
            organizationId: contextOrgId, branchId: resolvedBranchId, paymentMethod,
          })
          return NextResponse.json({ error: validacion.error, code: validacion.code }, { status: 422 })
        }
      }
    }

    // ── Contexto del pedido: organización, ajustes de venta y sede (filtrados por la org del host) ──
    const contexto = await leerContextoPedido(
      supabase as any, contextOrgId, Number.isFinite(resolvedBranchId) ? Number(resolvedBranchId) : null, sedeExplicita,
    )

    // ── Disponibilidad: pedido en línea apagado (403) y horario de la sede (422) ──
    // Solo restaurante (lib/orders/disponibilidadPedido.ts): «lo antes posible» con la sede cerrada
    // → 422 SEDE_CERRADA con la próxima apertura; hora programada ilegible, pasada, fuera del
    // horario de la sede (en su zona) o a más de 2 días → 422 HORA_PROGRAMADA_INVALIDA. Sin fila de
    // ajustes, sede sin horario u otras verticales: se acepta exactamente como antes.
    const disponibilidad = evaluarDisponibilidadPedido({
      esRestaurante: contexto.esRestaurante,
      pedidoEnLinea: contexto.ajustes?.pedidoEnLinea ?? null,
      // En la mesa el cliente ya está en el local: no se le pide programar aunque el horario guardado
      // diga otra cosa (los horarios por defecto del ERP no siempre son los reales). Fuera de la mesa,
      // horarioDeSede: el horario por defecto del ERP (sin revisar) cuenta como «sin horario» y no
      // rechaza nada, la misma regla que el checkout (app/checkout/page.tsx).
      horario: mesaPedido ? null : horarioDeSede(contexto.horarioSede),
      zona: contexto.zona,
      programadoPara: isScheduled && scheduledAt ? String(scheduledAt) : null,
    })
    // El horario de la sede va detrás de ORDERS_ENFORCE_BRANCH_HOURS (horarioSedeObligatorio): sin
    // él, un rechazo por horario solo se registra y el pedido sigue con la hora del cliente. El 403
    // de pedido en línea apagado se aplica siempre.
    const rechazoSoloObservado = !disponibilidad.ok && disponibilidad.status === 422 && !horarioSedeObligatorio()
    if (!disponibilidad.ok && !rechazoSoloObservado) {
      console.warn('[Orders] Pedido rechazado por disponibilidad', {
        organizationId: contextOrgId, branchId: resolvedBranchId, code: disponibilidad.code,
      })
      return NextResponse.json(
        { error: disponibilidad.error, code: disponibilidad.code, proximaApertura: disponibilidad.proximaApertura },
        { status: disponibilidad.status }
      )
    } else if (rechazoSoloObservado) {
      console.warn('[Orders] OBSERVACIÓN horario de sede: se habría rechazado (no se aplica)', {
        organizationId: contextOrgId, branchId: resolvedBranchId, code: disponibilidad.ok ? null : disponibilidad.code,
      })
    } else {
      // Disponible: sigue el flujo de siempre.
    }
    // Hora programada que se guarda: la validada (ISO) o, en observación, la del cliente normalizada.
    const programadoParaGuardado: string | null = disponibilidad.ok
      ? disponibilidad.programadoPara
      : (isScheduled && scheduledAt && !Number.isNaN(new Date(String(scheduledAt)).getTime())
          ? new Date(String(scheduledAt)).toISOString()
          : null)

    // ── B0: Productos, precios y modificadores del servidor ──
    // Falla cerrado: sin poder leer precios no se puede cobrar.
    const productIds: number[] = Array.from(new Set<number>(
      items.map(productIdDeLinea).filter((id) => !Number.isNaN(id))
    ))
    const lectura = await leerDatosPrecio(supabase, contextOrgId, productIds, sedeCarta)
    if (!lectura.ok) {
      console.error('[Orders] No se pudieron leer los precios del carrito', {
        organizationId: contextOrgId, error: lectura.error,
      })
      return NextResponse.json(
        { error: 'No pudimos confirmar los precios de tu carrito. Intenta de nuevo en un momento.' },
        { status: 503 }
      )
    }

    // ── B0.1: Carta por sede (website_branch_products) ──
    // Con la sede de la carta: la explícita (ya validada contra la organización, F5) o, en el sitio
    // principal, la sede principal (antes lo que el negocio ajustaba ahí nunca llegaba al cobro).
    // `web_price` de la sede manda sobre el precio vigente; oculto o agotado en la sede → 422.
    let carta: CartaSede | null = null
    if (esSede(sedeCarta)) {
      const lecturaCarta = await leerCartaSede(supabase, contextOrgId, sedeCarta, productIds)
      if (!lecturaCarta.ok) {
        // Sin carta legible se cobra el precio vigente del producto, igual que en cualquier sitio
        // sin carta: un fallo de lectura no puede tumbar los pedidos de los sitios que nunca la
        // configuraron. Si el cliente vio el precio de la sede, el 409 de abajo se lo muestra.
        console.error('[Orders] No se pudo leer la carta de la sede; se sigue sin carta', {
          organizationId: contextOrgId, branchId: sedeCarta, error: lecturaCarta.error,
        })
      } else {
        carta = lecturaCarta.carta
      }
    } else {
      // Sin sede de carta (organización sin sede principal activa): sin carta, exactamente como antes.
    }

    const { lineas, problemas } = resolverLineasPedido(items, lectura.datos, {
      organizationId: contextOrgId,
      carta,
    })

    if (problemas.length > 0) {
      const soloProductos = problemas.every((p) => MOTIVOS_PRODUCTO.has(p.motivo))
      const lista = problemas.map((p) => `${p.nombre} (${p.detalle})`).join(', ')
      console.warn('[Orders] Carrito con líneas que no se pueden cobrar', {
        organizationId: contextOrgId, branchId, problemas,
      })
      return NextResponse.json(
        {
          error: soloProductos
            ? `Algunos productos de tu carrito no se pueden pedir: ${lista}. Quítalos del carrito para continuar.`
            : `Revisa tu carrito: ${lista}.`,
          code: soloProductos ? 'PRODUCTOS_NO_DISPONIBLES' : 'LINEAS_NO_VALIDAS',
          productIds: Array.from(new Set(problemas.map((p) => p.productId).filter((id): id is number => id !== null))),
          productos: problemas,
        },
        { status: 422 }
      )
    }

    // ── B0.2: El cliente vio otro precio → se le muestra antes de cobrar ──
    const desfases = desfasesDePrecio(lineas)
    if (desfases.length > 0) {
      console.warn('[Orders] Precio del cliente distinto al del servidor; se piden los precios nuevos', {
        organizationId: contextOrgId, branchId, desfases,
      })
      return NextResponse.json(
        {
          error: desfases.length === 1
            ? `El precio de ${desfases[0].nombre} cambió. Revisa tu carrito y confirma de nuevo.`
            : 'Algunos precios de tu carrito cambiaron. Revísalos y confirma de nuevo.',
          code: 'PRECIOS_CAMBIARON',
          lineas: desfases,
        },
        { status: 409 }
      )
    }

    // ── B1: Validación de stock (solo productos con track_stock=true) ──
    const trackStockMap = new Map<number, boolean>(
      lineas.map((l) => [l.productId, l.trackStock] as [number, boolean])
    )
    const trackableProductIds = productIds.filter((id: number) => trackStockMap.get(id) === true)

    // Cantidad solicitada por producto real (varias líneas del carrito pueden apuntar al mismo
    // producto con distintos modificadores).
    const requestedMap = new Map<number, number>()
    for (const l of lineas) {
      if (!l.trackStock) continue
      requestedMap.set(l.productId, (requestedMap.get(l.productId) || 0) + l.cantidad)
    }

    if (resolvedBranchId && trackableProductIds.length > 0) {
      const { data: stockData } = await (supabase as any)
        .from('stock_levels')
        .select('product_id, qty_on_hand, qty_reserved')
        .eq('branch_id', resolvedBranchId)
        .in('product_id', trackableProductIds)

      // Acumular por producto: un producto puede tener varias filas (lotes)
      const stockMap = new Map<number, number>()
      for (const s of stockData || []) {
        const available = Number(s.qty_on_hand) - Number(s.qty_reserved)
        stockMap.set(s.product_id, (stockMap.get(s.product_id) || 0) + available)
      }

      const outOfStock: string[] = []
      for (const [pid, requested] of requestedMap) {
        // Producto que rastrea inventario sin fila de stock = 0 disponible
        const available = stockMap.get(pid) ?? 0
        if (available < requested) {
          const linea = lineas.find((l) => l.productId === pid)
          outOfStock.push(`${linea?.nombre ?? `Producto ${pid}`} (disponible: ${Math.max(0, Math.floor(available))}, solicitado: ${requested})`)
        }
      }
      if (outOfStock.length > 0) {
        return NextResponse.json(
          { error: 'Stock insuficiente', details: outOfStock },
          { status: 409 }
        )
      }
    }

    // ── B2: Obtener impuesto default de la org (cacheado 300s) ──
    let taxRate = 0
    let taxName = 'IVA'
    const defaultTax = await getDefaultTax(contextOrgId)
    let taxIncluded = false
    if (defaultTax) {
      taxRate = Number(defaultTax.rate)
      taxName = defaultTax.name
      taxIncluded = defaultTax.taxIncluded === true
    }

    // ── Cliente: el de la sesión, nunca el `customerId` del body ──
    // getAuthCustomer filtra por la organización del host y el user_id de la cookie de sesión. El
    // id del body solo se compara para registrar un desfase (sin datos personales).
    const authCustomer = await getAuthCustomer(contextOrgId)
    if (authCustomerId && String(authCustomerId) !== String(authCustomer?.id ?? '')) {
      console.warn('[Orders] customerId del body distinto al de la sesión; se ignora', {
        organizationId: contextOrgId, conSesion: !!authCustomer,
      })
    }
    let customerId: string | null = authCustomer?.id ?? null
    if (!customerId && mesaPedido && !tieneCorreo(customer.email)) {
      // Ronda de la Carta QR sin correo (en la mesa no se pide): sin ficha de cliente. Antes se
      // habría buscado por correo vacío y creado una ficha vacía por ronda.
    } else if (!customerId) {
      // Invitado: búsqueda o alta por correo, como antes.
      customerId = await buscarOCrearCliente(supabase as any, contextOrgId, Number.isFinite(branchId) ? branchId : null, customer)
    } else {
      // Con sesión: el pedido queda ligado a su ficha.
    }

    // ── Auto-guardar dirección como principal si no tiene ninguna ──
    if (customerId && customer.address) {
      await guardarDireccionPrincipal(supabase as any, contextOrgId, customerId, customer)
    }

    // Subtotal e impuesto con precios del servidor
    const calculatedSubtotal = subtotalDeLineas(lineas)

    // ── Cupón: misma regla que /api/coupons/validate, sobre el subtotal del servidor ──
    // Antes se cobraba el `couponDiscount` que mandaba el cliente.
    let resolvedCouponDiscount = 0
    let resolvedCoupon: { id: string; code: string } | null = null
    if (typeof couponCode === 'string' && couponCode.trim()) {
      const cupon = await validarCupon(supabase as any, {
        code: couponCode,
        organizationId: contextOrgId,
        subtotal: calculatedSubtotal,
        customerId,
      })
      if (!cupon.valid) {
        console.warn('[Orders] Cupón no válido al cobrar', { organizationId: contextOrgId, couponCode, motivo: cupon.error })
        return NextResponse.json(
          { error: `${cupon.error}. Quita el cupón para continuar.`, code: 'CUPON_NO_VALIDO' },
          { status: 409 }
        )
      }
      resolvedCoupon = { id: cupon.coupon.id, code: cupon.coupon.code }
      resolvedCouponDiscount = cupon.discount
      if (couponId && String(couponId) !== String(cupon.coupon.id)) {
        console.warn('[Orders] couponId del cliente distinto al del código', { organizationId: contextOrgId, couponId, servidor: cupon.coupon.id })
      }
    }
    const clientCouponDiscount = Number(couponDiscount) || 0
    if (clientCouponDiscount !== resolvedCouponDiscount) {
      console.warn('[Orders] Descuento de cupón distinto al del cliente', {
        organizationId: contextOrgId, cliente: clientCouponDiscount, servidor: resolvedCouponDiscount,
      })
    }

    // Promociones automáticas: se recalculan en servidor con el mismo motor que
    // usa /api/promotions/check (lib/promotions.ts), sobre los precios del servidor.
    // El `promoDiscount` que manda el cliente solo sirve para detectar desfases.
    const promoEval = await evaluateCartPromotions(supabase, {
      organizationId: contextOrgId,
      // La sede en la que queda el pedido (outlet, mesa o sede por defecto),
      // la misma que resolvió /api/promotions/check. Una promo limitada a esa
      // sede aplica; una de otra sede, no. Sin sucursales sigue aplicando.
      branchId: Number.isFinite(Number(resolvedBranchId)) ? Number(resolvedBranchId) : null,
      // Una promoción con payment_method_codes solo aplica con el método del pedido (NULL = cualquiera).
      paymentMethod: typeof paymentMethod === 'string' ? paymentMethod : null,
      // Promociones «solo para el grupo …» y con usos por cliente (ERP 20261124200000): SOLO el
      // cliente de la sesión. El invitado que se busca o crea por correo (`customerId`) no cuenta:
      // escribir el correo de otro no puede darle su precio.
      sessionCustomerId: authCustomer?.id ?? null,
      items: lineas.map((l) => ({
        id: l.productId, productId: l.productId, name: l.nombre, price: l.precioUnitario, quantity: l.cantidad,
      })),
    })
    const resolvedPromoDiscount = promoEval.totalDiscount
    const clientPromoDiscount = Number(promoDiscount) || 0
    if (clientPromoDiscount !== resolvedPromoDiscount) {
      console.warn('[Orders] Descuento de promociones distinto al del cliente', {
        organizationId: contextOrgId, cliente: clientPromoDiscount, servidor: resolvedPromoDiscount,
        promotionIdsCliente: promotionIds, promotionIdsServidor: promoEval.promotions.map(p => p.id),
      })
    }
    const totalDiscountAmount = resolvedCouponDiscount + resolvedPromoDiscount
    // Impuesto sobre la base con descuento (cupón + promociones prorrateados por línea), con la
    // regla del POS (lib/orders/impuestoPedido.ts). Cada línea usa el impuesto de su producto
    // (`product_tax_relations`). Si esa lectura falla, sigue la tarifa predeterminada de la
    // organización, que es lo que se cobraba antes.
    const brutosPedido = lineas.map((l) => redondear2(l.precioUnitario * l.cantidad))
    const tarifasProducto = await leerTarifasProductos(supabase as never, contextOrgId, lineas.map((l) => l.productId))
    const impuesto = tarifasProducto
      ? calcularImpuestoPedido({
          brutos: brutosPedido,
          descuento: totalDiscountAmount,
          tasa: tarifasProducto.predeterminado.tasa,
          incluido: tarifasProducto.predeterminado.incluido,
          lineas: lineas.map((l) => tarifasProducto.porProducto.get(l.productId) ?? null),
        })
      : calcularImpuestoPedido({
          brutos: brutosPedido,
          descuento: totalDiscountAmount,
          tasa: taxRate,
          incluido: taxIncluded,
        })
    const taxTotal = impuesto.total
    const taxForTotal = impuesto.sumaAlTotal
    // Envío gratis medido DESPUÉS de promociones y cupón (decisión del dueño 2026-11-24,
    // lib/shipping/envioGratisDescontado.ts). Solo decide el envío gratis: el pedido mínimo y las
    // reglas de la zona siguen con `calculatedSubtotal`.
    const subtotalEnvioGratis = subtotalParaEnvioGratis(calculatedSubtotal, totalDiscountAmount)
    // ── Envío: decidido SIEMPRE en el servidor ──
    // El `shipping` del navegador solo sirve para registrar el desfase (y para inferir el tipo de
    // entrega de un checkout viejo sin `deliveryType`): nunca se cobra.
    // 1. Domicilio propio con zonas (logística Fase 1): la zona de la dirección
    //    (`logistica_cotizar_envio`, canal web, subtotal del servidor). Fuera de cobertura o bajo
    //    el pedido mínimo: 422.
    // 2. Sin zonas, transportadora o cotización caída: la tarifa que eligió el checkout
    //    (`shippingRateId`, de esta organización, vigente y aplicable a la ciudad) o la tarifa plana
    //    de los ajustes (lib/shipping/resolveShipping.ts, la misma de /api/shipping/calculate). Una
    //    tarifa ajena o inexistente: 409 para que el checkout la vuelva a pedir.
    // Domicilio o Transportadora (lib/shipping/opcionesDomicilio.ts): el grupo que eligió el
    // cliente, validado contra «Cómo reciben el pedido» de la tienda.
    const tiposEntrega = contexto.ajustes?.tiposEntrega ?? null
    const tipoGuardado = mesaPedido ? 'dine_in' : tipoEntregaCliente(deliveryType, resolvedShipping, tiposEntrega, grupoEnvio)
    const envioCliente = resolvedShipping
    let zonaEnvio: { id: string | null; nombre: string | null } | null = null
    if (!mesaPedido) {
      let envioDecidido: number | null = null
      let fuenteEnvio = 'sin_envio'
      if (tipoGuardado === 'delivery_own') {
        const direccionEnvio = (deliveryAddress && typeof deliveryAddress === 'object' ? deliveryAddress : {}) as Record<string, unknown>
        const leer = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
        const cotizacion = await cotizarDomicilioWeb(supabase as any, {
          organizationId: contextOrgId,
          branchId: Number.isFinite(Number(resolvedBranchId)) ? Number(resolvedBranchId) : null,
          subtotal: calculatedSubtotal,
          subtotalEnvioGratis,
          metodoPago: typeof paymentMethod === 'string' ? paymentMethod : null,
          // Las líneas ya validadas por el servidor: la base suma su peso (reglas por peso).
          items: lineas.map((l) => ({ product_id: l.productId, cantidad: l.cantidad })),
          direccion: {
            ciudad: leer(direccionEnvio.city) ?? leer(customer.city),
            pais: leer(direccionEnvio.country) ?? leer(customer.countryCode),
            departamento: leer(direccionEnvio.state_code) ?? leer(customer.stateCode),
            barrio: leer(direccionEnvio.neighborhood) ?? leer(customer.neighborhood),
            codigoPostal: leer(direccionEnvio.postal_code),
          },
        })
        if (usaZonas(cotizacion)) {
          const envio = envioDeZona(cotizacion)
          if (!envio.ok) {
            console.warn('[Orders] Domicilio rechazado por la zona', { organizationId: contextOrgId, codigo: envio.codigo })
            return NextResponse.json({ error: MENSAJE_BLOQUEO_ENVIO[envio.codigo], code: envio.codigo }, { status: 422 })
          }
          envioDecidido = envio.costo
          fuenteEnvio = envio.fueraDeZona ? 'tarifa_general' : 'zona'
          zonaEnvio = { id: envio.zonaId, nombre: envio.zonaNombre }
        }
      }
      if (envioDecidido === null) {
        const envioServidor = await resolverEnvio(supabase as any, {
        organizationId: contextOrgId,
        esDomicilio: esDomicilio(tipoGuardado),
        tarifaId: typeof shippingRateId === 'string' && shippingRateId ? shippingRateId : null,
        grupo: tipoGuardado === 'delivery_third_party' ? 'third_party' : tipoGuardado === 'delivery_own' ? 'own' : null,
        activos: gruposActivos(tiposEntrega),
        ciudad: String(deliveryAddress?.city ?? customer.city ?? ''),
        // En resolverEnvio el subtotal SOLO decide el envío gratis (tarifa plana y de Transporte).
        subtotal: subtotalEnvioGratis,
        ajustes: contexto.ajustes,
        hoy: hoyEnZona(contexto.zona),
      })
        if (envioServidor) {
          envioDecidido = envioServidor.costo
          fuenteEnvio = envioServidor.fuente
        } else if (typeof shippingRateId === 'string' && shippingRateId) {
          // Tarifa ajena, vencida o de otro grupo: no se cobra lo que diga el navegador.
          console.warn('[Orders] Tarifa de envío inválida', { organizationId: contextOrgId, shippingRateId })
          return NextResponse.json({ error: MENSAJE_BLOQUEO_ENVIO.TARIFA_ENVIO_INVALIDA, code: 'TARIFA_ENVIO_INVALIDA' }, { status: 409 })
        } else {
          // Sin ajustes del sitio (sin fila de website_settings): no hay envío configurado que cobrar.
          envioDecidido = 0
          fuenteEnvio = 'sin_ajustes'
        }
      }
      if (Math.abs(envioDecidido - envioCliente) > 0.5) {
        console.warn('[Orders] Envío del cliente distinto al del servidor (se cobra el del servidor)', {
          organizationId: contextOrgId, cliente: envioCliente, servidor: envioDecidido, fuente: fuenteEnvio,
        })
      }
      resolvedShipping = envioDecidido
    } else {
      // Comer aquí: sin envío (ya puesto en 0 al validar la mesa).
    }
    const calculatedTotal = redondear2(calculatedSubtotal + taxForTotal + resolvedShipping + resolvedTip - totalDiscountAmount)

    // El subtotal/total del cliente no se usan: solo se registra si no coinciden.
    const clientSubtotal = Number(subtotal)
    const clientTotal = Number(total)
    if (
      (Number.isFinite(clientSubtotal) && Math.abs(clientSubtotal - calculatedSubtotal) > 0.5) ||
      (Number.isFinite(clientTotal) && Math.abs(clientTotal - calculatedTotal) > 0.5)
    ) {
      console.warn('[Orders] Subtotal/total del cliente distinto al del servidor (se cobra el del servidor)', {
        organizationId: contextOrgId,
        cliente: { subtotal, total },
        servidor: { subtotal: calculatedSubtotal, total: calculatedTotal },
      })
    }

    // ── Contraentrega con condiciones (ERP 20261124230000, lib/contraentrega) ──
    // Solo «Efectivo» (`cash`) a domicilio y solo si la sede tiene condiciones: el SERVIDOR decide si
    // se ofrece y el anticipo, con sus montos (nunca los del navegador). Sin condiciones: como hoy.
    let contraentrega: EvaluacionServidor | null = null
    let anticipoPedido: { monto: number; pasarela: string; venceEn: string; plazoMinutos: number } | null = null
    if (paymentMethod === 'cash' && !mesaPedido && esDomicilio(tipoGuardado)) {
      contraentrega = await evaluarContraentregaServidor(supabase as any, {
        organizationId: contextOrgId,
        branchId: Number.isFinite(Number(resolvedBranchId)) ? Number(resolvedBranchId) : null,
        tipoEntrega: tipoGuardado as TipoEntregaPedido,
        subtotalProductos: redondear2(calculatedSubtotal + taxForTotal - totalDiscountAmount),
        envio: resolvedShipping,
        total: calculatedTotal,
        zonaId: zonaEnvio?.id ?? null,
        items: lineas.map((l) => ({ productId: l.productId, nombre: l.nombre })),
        customerId: authCustomer?.id ?? null,
      })
      const r = contraentrega.resultado
      if (!r.disponible) {
        const motivo = textoMotivo(r.motivos[0], (n) => `$ ${n.toLocaleString('es-CO')}`)
        console.warn('[Orders] Contraentrega no disponible', { organizationId: contextOrgId, motivos: r.motivos.map((m) => m.codigo) })
        return NextResponse.json({ error: motivo.texto, code: 'CONTRAENTREGA_NO_DISPONIBLE', motivos: r.motivos }, { status: 422 })
      } else if (r.anticipo) {
        const pasarela = pasarelaElegida(r.anticipo.pasarelas, anticipoPasarela) as string
        anticipoPedido = {
          monto: r.anticipo.monto,
          pasarela,
          plazoMinutos: r.anticipo.plazoMinutos,
          venceEn: new Date(Date.now() + r.anticipo.plazoMinutos * 60_000).toISOString(),
        }
      } else {
        // Contraentrega sin anticipo: se crea como hoy (todo se cobra al recibir).
      }
    } else {
      // Otro método, recoger o comer aquí: sin condiciones, como hoy.
    }

    // Crear web_order
    const filaPedido: Record<string, unknown> = {
        organization_id: contextOrgId,
        branch_id: resolvedBranchId,
        customer_id: customerId,
        status: 'pending',
        source: 'website',
        subtotal: calculatedSubtotal,
        tax_total: taxTotal,
        delivery_fee: resolvedShipping,
        total: calculatedTotal,
        // Comer aquí: `dine_in` real con la mesa (migración E1 del ERP). Si la base aún no lo admite,
        // se reintenta abajo con el mapeo temporal a `pickup`.
        delivery_type: tipoGuardado,
        ...(mesaPedido && { restaurant_table_id: mesaPedido.id }),
        delivery_address: mesaPedido ? {} : {
          ...(deliveryAddress || {
            address: customer.address,
            city: customer.city,
            ...(customer.countryCode && { country: customer.countryCode }),
            ...(customer.stateName && { state: customer.stateName, department: customer.department || customer.stateName }),
            ...(customer.stateCode && { state_code: customer.stateCode }),
          }),
          // Zona con que el SERVIDOR cotizó el domicilio (logística Fase 1); nunca la del navegador.
          // `undefined` pisa (y JSON quita) una zona que viniera en la dirección del navegador.
          shipping_zone_id: zonaEnvio?.id ?? undefined,
          shipping_zone: zonaEnvio?.nombre ?? undefined,
        },
        payment_status: 'pending',
        payment_method: paymentMethod,
        customer_name: `${customer.firstName} ${customer.lastName || ''}`.trim(),
        customer_email: customer.email,
        customer_phone: customer.phone,
        customer_notes: customer.notes || null,
        ...(resolvedTip > 0 && { tip_amount: resolvedTip }),
        // Hora programada ya validada y normalizada a ISO (UTC) por evaluarDisponibilidadPedido.
        ...(isScheduled && programadoParaGuardado && { is_scheduled: true, scheduled_at: programadoParaGuardado }),
        // Mesa validada (respaldo legible para el ERP y la cocina: «[Comer aquí] Mesa: 4 (Terraza)»).
        ...(mesaPedido && { internal_notes: notaMesa(mesaPedido) }),
        // Carta QR: quién de la mesa pidió la ronda (migración 20261007090100 del ERP).
        ...(comensalDeRonda(dinerLabel, !!mesaPedido) && { diner_label: comensalDeRonda(dinerLabel, !!mesaPedido) }),
        // Carta QR: clave de idempotencia de la ronda (migración 20261007170528 del ERP).
        ...(claveRonda && { round_key: claveRonda }),
        ...(resolvedCoupon && { coupon_code: resolvedCoupon.code }),
        ...(totalDiscountAmount > 0 && { discount_total: totalDiscountAmount }),
        // Contraentrega con anticipo: vence en el plazo (30 min) igual que un pago en línea; el método
        // sigue siendo efectivo. Sin anticipo no se escribe nada de esto (como hoy).
        ...(anticipoPedido && {
          advance_amount: anticipoPedido.monto,
          advance_status: 'pending',
          advance_due_at: anticipoPedido.venceEn,
          advance_gateway: anticipoPedido.pasarela,
        }),
    }
    // `order_number` (la referencia de la pasarela) con el formato de la organización (ERP ›
    // Configuración › POS › Número de pedido); si choca con uno existente, se pide otro.
    const insertarPedido = (fila: Record<string, unknown>) =>
      insertarConNumero<any>(supabase as any, contextOrgId, (numero) =>
        (supabase as any).from('web_orders').insert({ ...fila, order_number: numero }).select('id, order_number').single(),
      )
    let { data: webOrder, error: orderError } = await insertarPedido(filaPedido)
    if (orderError && mesaPedido && rechazaComerAqui(orderError)) {
      // E1 sin aplicar: el CHECK aún no admite 'dine_in' o falta restaurant_table_id. Mapeo
      // temporal: se guarda como `pickup` y la mesa queda en internal_notes con la marca.
      console.warn('[Orders] web_orders aún no admite dine_in; se guarda como pickup con la mesa en notas', {
        organizationId: contextOrgId, code: orderError.code,
      })
      const { restaurant_table_id: _sinColumna, ...filaTemporal } = filaPedido
      ;({ data: webOrder, error: orderError } = await insertarPedido({ ...filaTemporal, delivery_type: 'pickup' }))
    } else if (orderError && rechazaClaveRonda(orderError)) {
      // La base aún no tiene web_orders.round_key: se guarda la ronda sin la clave (el cliente
      // igual bloquea el reenvío de los mismos platos mientras esperan confirmación).
      console.warn('[Orders] web_orders aún no admite round_key; se guarda sin la clave', { organizationId: contextOrgId })
      const { round_key: _sinClave, ...filaSinClave } = filaPedido
      ;({ data: webOrder, error: orderError } = await insertarPedido(filaSinClave))
    } else if (orderError && rechazaComensal(orderError)) {
      // La base aún no tiene web_orders.diner_label: se guarda la ronda sin el comensal.
      console.warn('[Orders] web_orders aún no admite diner_label; se guarda sin el comensal', { organizationId: contextOrgId })
      const { diner_label: _sinComensal, ...filaSinComensal } = filaPedido
      ;({ data: webOrder, error: orderError } = await insertarPedido(filaSinComensal))
    } else {
      // Sin mesa, o la base aceptó dine_in: el resultado del insert es el definitivo.
    }

    if (orderError && mesaPedido && claveRonda && esRondaDuplicada(orderError)) {
      // Dos peticiones simultáneas con la misma ronda: la otra ganó el índice único. Se devuelve esa.
      const previa = await buscarRondaPorClave(supabase as any, contextOrgId, mesaPedido.id, claveRonda)
      if (previa) {
        return NextResponse.json({
          success: true,
          duplicada: true,
          orderId: previa.id,
          orderNumber: previa.order_number,
          trackingToken: tokenSeguimiento(contextOrgId, previa.id),
          message: 'Esta ronda ya estaba enviada',
        })
      } else {
        // La otra petición ya no está viva (se canceló): cae en el error de siempre.
      }
    } else {
      // Sin choque de la clave de ronda: el error (o el éxito) de siempre.
    }

    if (orderError) {
      console.error('Error creating web_order:', orderError)
      return NextResponse.json(
        { error: `Error al crear el pedido: ${orderError.message || orderError.code || JSON.stringify(orderError)}` },
        { status: 500 }
      )
    }

    // ── Pasos críticos: líneas del pedido y reserva de stock ──
    // Fuera del try de post-procesamiento: un pedido sin líneas (o con la reserva a medias) no
    // puede responder `success` ni llegar a /api/checkout/init. Si fallan, el pedido se cancela y
    // se responde con error. Así quedaron 2 pedidos sin líneas, uno de ellos pagado.
    // Crear web_order_items con el precio unitario real (base + extras, una sola vez)
    // Carta QR: el comensal de cada línea («¿Para quién es?»). Sin mesa, las filas de siempre.
    const orderItems = filasConComensal(
      construirFilasPedido(lineas, webOrder.id, impuesto.porLinea) as unknown as Record<string, unknown>[],
      lineas.map((l) => l.indice), itemsCliente as { diner?: unknown }[], !!mesaPedido,
    )
    let itemsError: unknown = null
    try {
      // Las filas van tipadas (`WebOrderItemInsert`, columnas verificadas por MCP) desde
      // construirFilasPedido; el cliente genérico sigue sin inferir tablas de types/database.ts.
      let { error } = await (supabase as any)
        .from('web_order_items')
        .insert(orderItems)
      if (error && rechazaComensal(error)) {
        // La base aún no tiene web_order_items.diner_label: las líneas sin el comensal.
        ;({ error } = await (supabase as any).from('web_order_items').insert(filasSinComensal(orderItems)))
      } else {
        // Insert de siempre: su resultado es el definitivo.
      }
      itemsError = error
    } catch (err) {
      itemsError = err
    }
    if (itemsError) {
      console.error('[Orders] No se pudieron guardar las líneas del pedido; se cancela', {
        organizationId: contextOrgId, webOrderId: webOrder.id, error: itemsError,
      })
      await cancelarPedidoWeb(supabase as any, webOrder.id, 'Error al guardar los ítems del pedido')
      return NextResponse.json(
        { error: 'No pudimos registrar tu pedido. No se hizo ningún cobro; intenta de nuevo en un momento.', code: 'PEDIDO_SIN_LINEAS' },
        { status: 500 }
      )
    } else {
      // Líneas guardadas: sigue el flujo de siempre.
    }

    // Reservar stock atómicamente via RPC (FOR UPDATE evita overselling)
    // Restaurante: van TODAS las líneas, no solo las de productos con track_stock. El núcleo
    // (fn_inv_int_expandir_items) expande la receta de cada plato y se queda solo con lo que
    // rastrea inventario: un plato con receta reserva sus insumos en la sede, que antes se vendían
    // aunque faltaran; un producto simple sin rastreo no reserva nada. La validación previa (B1)
    // sigue para los productos rastreados directos; la RPC es el todo o nada.
    // Otras verticales: solo las líneas con track_stock, exactamente como antes. Una tienda con
    // recetas (MCP 2026-10-06: org 144, type_id 3, 27 productos con receta) no empieza a rechazar
    // pedidos por insumos sin existencias por un cambio pensado para la carta del restaurante.
    let cantidadPorProducto: Map<number, number>
    if (contexto.esRestaurante) {
      cantidadPorProducto = new Map<number, number>()
      for (const l of lineas) {
        cantidadPorProducto.set(l.productId, (cantidadPorProducto.get(l.productId) || 0) + l.cantidad)
      }
    } else {
      cantidadPorProducto = requestedMap
    }
    if (resolvedBranchId && cantidadPorProducto.size > 0) {
      const rpcItems = Array.from(cantidadPorProducto.entries()).map(([pid, qty]) => ({
        product_id: pid,
        quantity: qty,
      }))

      let reserveResult: any = null
      let reserveError: unknown = null
      try {
        const r = await (supabase as any)
          .rpc('reserve_stock_for_web_order', {
            p_organization_id: contextOrgId,
            p_branch_id: resolvedBranchId,
            p_order_id: webOrder.id,
            p_items: rpcItems,
          })
        reserveResult = r.data
        reserveError = r.error
      } catch (err) {
        // Una excepción (red, timeout) se trata igual que un error de la RPC: sin reserva no hay pedido.
        reserveError = err
      }

      if (reserveError) {
        // La RPC falló (red, timeout, error de la base): no es falta de stock. Se cancela igual
        // (sin reserva no hay pedido) y se responde 503 con un mensaje genérico, sin detalles.
        console.error('[Orders] La reserva de stock falló por un error, no por faltantes', {
          organizationId: contextOrgId, webOrderId: webOrder.id, error: reserveError,
        })
        await cancelarPedidoWeb(supabase as any, webOrder.id, 'Error al reservar el stock')
        return NextResponse.json(
          { error: 'No pudimos registrar tu pedido. No se hizo ningún cobro; intenta de nuevo en un momento.', code: 'RESERVA_NO_DISPONIBLE' },
          { status: 503 }
        )
      } else if (!reserveResult?.ok) {
        // Faltante real: cancelar la orden y devolver 409, como siempre.
        console.error('[Orders] Reserva atómica sin stock:', reserveResult?.shortages)
        await cancelarPedidoWeb(supabase as any, webOrder.id, 'Stock insuficiente al reservar')

        const shortages: { product_id: number; available: number; requested: number }[] = reserveResult?.shortages || []
        // Nombres para el cliente: los del carrito y, si falta un insumo de receta, el del insumo
        // (sin cantidades exactas del inventario de la sede).
        const idsInsumo = shortages.map((f) => Number(f.product_id)).filter((id) => !lineas.some((l) => l.productId === id))
        const nombresInsumo = new Map<number, string>()
        if (idsInsumo.length > 0) {
          const { data: insumos } = await (supabase as any)
            .from('products').select('id, name').eq('organization_id', contextOrgId).in('id', idsInsumo)
          for (const p of insumos || []) nombresInsumo.set(Number(p.id), String(p.name))
        }
        const outOfStock = shortages.map((f) => {
          const linea = lineas.find((l) => l.productId === Number(f.product_id))
          if (linea) return `${linea.nombre} (disponible: ${Math.max(0, Math.floor(f.available))}, solicitado: ${f.requested})`
          return `No alcanza ${nombresInsumo.get(Number(f.product_id)) ?? 'un ingrediente'} en esta sede para preparar tu pedido`
        })
        return NextResponse.json(
          { error: 'Stock insuficiente', details: outOfStock },
          { status: 409 }
        )
      }
    }

    // Post-procesamiento: propina, cupones, promociones, email
    // Envolvemos en try/catch para que si algo falla aquí, la orden ya creada no se pierda
    try {
      // Factura electrónica del checkout (2026-11-25, pedido del dueño): el documento va a la ficha
      // del cliente sin sobrescribir uno distinto, y los datos estructurados al pedido
      // (`billing_data`, con los que Factus factura y las pasarelas prellenan). Una RPC del ERP
      // (lib/orders/documentoCliente.ts); nunca lanza y la línea de las notas se conserva.
      const facturaPedido = leerFacturaDelPedido(facturaBody)
      if (facturaPedido) {
        await guardarDocumentoPedido(supabase as any, contextOrgId, webOrder.id, facturaPedido)
      } else {
        // Sin factura pedida (o incompleta): como hoy, solo la línea de las notas.
      }

      // La propina NO se inserta aquí en `tips`: viaja en `web_orders.tip_amount` y el ERP crea la
      // fila al confirmar el pedido (webOrderConfirmationService). El insert de antes violaba la FK
      // de `server_id` y, con `.catch` sobre un builder sin ese método, lanzaba un TypeError que
      // saltaba la reserva de stock, el cupón y el correo de todo pedido con propina.

      // Cupón: aquí NO se registra la redención. `coupon_redemptions.sale_id` es FK a
      // `sales(id)` y el pedido web aún no tiene venta: el insert de antes usaba el uuid del
      // pedido y la FK lo rechazaba (23503) en todos los pedidos con cupón. El pedido guarda
      // `coupon_code` (arriba) y el ERP redime el cupón contra la venta al confirmar, por el
      // botón «Confirmar pedido» o por la pasarela (`redimirCuponPedidoWeb` del ERP), y el
      // trigger `trg_coupon_redemption_increment` suma el uso.

      // Registrar uso de promociones automáticas (las que aplicó el servidor).
      // Sin esto el descuento llegaba al ERP pero "Usos" seguía en 0 en el POS
      // y no había forma de saber de dónde salía el descuento del pedido.
      // La RPC `increment_promotion_usage` (migración 20260911020000 del ERP)
      // hace un solo UPDATE `usage_count + 1`: atómico, dos pedidos
      // simultáneos cuentan 2. Solo toca promociones de esta organización.
      if (resolvedPromoDiscount > 0 && promoEval.promotions.length > 0) {
        const { error: promoUsageError } = await (supabase as any).rpc('increment_promotion_usage', {
          p_organization_id: contextOrgId,
          p_promotion_ids: promoEval.promotions.map(p => p.id),
        })
        if (promoUsageError) console.error('[Orders] Promotion usage error:', promoUsageError)
        // Usos por cliente (ERP 20261124200000, `promotion_customer_uses`). Un fallo solo se registra.
        if (customerId) {
          const { error: usoClienteError } = await (supabase as any).rpc('register_promotion_customer_use', {
            p_organization_id: contextOrgId,
            p_promotion_ids: promoEval.promotions.map(p => p.id),
            p_customer_id: customerId,
          })
          if (usoClienteError) console.error('[Orders] Promotion customer usage error:', usoClienteError)
        } else {
          // Sin ficha de cliente (ronda de la Carta QR sin correo): como antes, solo usage_count.
        }
      }

      // Correo al cliente (fire-and-forget). Pago fuera de línea (efectivo, contraentrega,
      // transferencia…): «Recibimos tu pedido» ahora. Wompi: lo envía el webhook cuando el pago
      // pasa a `paid` («Pago confirmado»), así nadie recibe un «confirmado» de un pago que falló.
      // Las demás pasarelas aún no envían correo desde su webhook: siguen recibiéndolo aquí.
      if (mesaPedido && !tieneCorreo(customer.email)) {
        // Ronda de la Carta QR sin correo: no hay a quién escribir. Sigue en la pantalla de la mesa.
      } else if (anticipoPedido) {
        // Contraentrega con anticipo pendiente: «Recibimos tu pedido» con «Falta el anticipo de $ X»,
        // la hora límite y «Pagar anticipo» (lib/contraentrega/correoAnticipo.ts). El recordatorio y el
        // de anticipo pagado salen aparte (cron y webhook). Se espera: nunca lanza.
        if (tieneCorreo(customer.email)) {
          await enviarCorreoAnticipoPendiente(webOrder.id)
        } else {
          // Sin correo: no hay a quién escribir (como hoy).
        }
      } else if (!PASARELAS_CON_CORREO_AL_PAGAR.has(String(paymentMethod))) {
        const origin = request.headers.get('origin') || request.headers.get('referer')?.replace(/\/[^/]*$/, '') || ''
        // Marca y clave de envío: From pedidos@<dominio verificado> con Reply-To de la tienda, como el
        // correo de pago confirmado. Si alguna falla, el correo sale como antes (respaldo de la plataforma).
        const sbCorreo = supabase as any
        // `faltaPagoEnLinea`: Mercado Pago, Bold… (Wompi no llega aquí): el correo dice que falta el
        // pago en vez de «lo estamos revisando». Si la consulta falla, false: el texto de siempre.
        const [marca, apiKey, faltaPagoEnLinea, lineasCorreo] = await Promise.all([
          cargarMarcaPedido(sbCorreo, contextOrgId, resolvedBranchId ?? null).catch(() => null),
          claveResend(sbCorreo).catch(() => null),
          consultarMetodoPasarela(sbCorreo, contextOrgId, typeof paymentMethod === 'string' ? paymentMethod : null).catch(() => false),
          // Con la foto de cada producto, como los demás correos del pedido; si falla, sin foto (como antes).
          origenSitio(sbCorreo, contextOrgId)
            .then((origenFotos) => lineasResueltasConFoto(sbCorreo, contextOrgId, origenFotos || origin, lineas))
            .catch(() => lineasCorreoPedido(lineas)),
        ])
        sendOrderConfirmationEmail({
          orderNumber: webOrder.order_number,
          customerEmail: customer.email,
          customerName: `${customer.firstName} ${customer.lastName || ''}`.trim(),
          items: lineasCorreo,
          subtotal: calculatedSubtotal,
          tax: taxTotal,
          shipping: resolvedShipping,
          tip: resolvedTip || 0,
          discount: totalDiscountAmount,
          promotions: promoEval.promotions.map(p => ({ name: p.name, discount: p.discount })),
          ...(resolvedCoupon && resolvedCouponDiscount > 0 ? { couponCode: resolvedCoupon.code, couponDiscount: resolvedCouponDiscount } : {}),
          total: calculatedTotal,
          organizationName: contexto.nombreOrganizacion,
          ...(marca ? { marca } : {}),
          trackingUrl: `${origin}${rutaSeguimiento(contextOrgId, webOrder)}`,
          paymentStatus: 'pending',
          esRestaurante: contexto.esRestaurante,
          faltaPagoEnLinea,
          tipoEntrega: `${etiquetaTipoEntrega(tipoGuardado, contexto.esRestaurante)}${mesaPedido ? ` · ${etiquetaMesa(mesaPedido.name)}` : ''}`,
          programadoPara: isScheduled && programadoParaGuardado ? momentoPedido(programadoParaGuardado, contexto.zona) : null,
          // Contraentrega con condiciones y sin anticipo: «Pagas al recibir $ X». Sin condiciones, null (como hoy).
          contraentrega: contraentrega?.resultado.conCondiciones
            ? { anticipoPagado: 0, pasarela: null, alRecibir: contraentrega.resultado.alRecibir, medios: `${fraseMedios(contraentrega.resultado.medios)}.` }
            : null,
        }, { apiKey }).catch(err => console.error('[Orders] Email error:', err))
      } else {
        // Wompi: el correo sale del webhook al confirmarse el pago.
      }
    } catch (postErr) {
      console.error('[Orders] Post-processing error (order already created):', postErr)
    }

    // Carta QR: si la sede deja que las rondas entren solas y la mesa está abierta, el ERP la mete
    // en la cuenta de la mesa y en cocina ya (reutiliza su confirmación). Sin eso, como hoy: la
    // confirma el equipo en POS › Pedidos online.
    let rondaMesa: ResultadoRondaMesa | null = null
    if (mesaPedido) {
      rondaMesa = await avisarErpRondaMesa(webOrder.id)
    } else {
      // Sin mesa: nada que avisar.
    }

    return NextResponse.json({
      success: true,
      orderId: webOrder.id,
      ...(rondaMesa ? { rondaMesa } : {}),
      orderNumber: webOrder.order_number,
      // Enlace de seguimiento con su token (lib/orders/tokenSeguimiento.ts): con él, /pedido/<n>
      // muestra también dirección, conductor y entrega. Sin secreto configurado, null.
      trackingToken: tokenSeguimiento(contextOrgId, webOrder.id),
      // Contraentrega con anticipo: el checkout abre la pasarela por el anticipo (/api/checkout/init,
      // source 'anticipo_pedido'). Sin anticipo no sale (respuesta de siempre).
      ...(anticipoPedido ? { anticipo: anticipoPedido } : {}),
      message: 'Pedido creado exitosamente'
    })
  } catch (error) {
    console.error('Orders API error:', error)
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }
}
