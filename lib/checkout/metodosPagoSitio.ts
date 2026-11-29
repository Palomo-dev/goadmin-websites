/**
 * Medios de pago del sitio web: los de `organization_payment_methods` visibles en el sitio y las
 * pasarelas conectadas que no tienen fila propia.
 *
 * Visibilidad (t582u): si una pasarela conectada tiene fila propia en Finanzas › Métodos de pago
 * (por `integration_connection_id` o por el mismo proveedor: mp↔mp_checkout/mercadopago,
 * wompi↔wompi_co, bold↔bold_link), MANDA LA FILA: apagada («Activo» o «Tienda web» en no), la
 * pasarela no sale. Una fila de pasarela sin conexión activa/conectada no sale como método nativo
 * (no puede cobrar). La conexión sin ninguna fila propia sale como siempre. Solo cambia QUÉ se
 * lista; el cobro, el orden y la forma de cada método son los de siempre. Extraído tal cual de app/checkout/page.tsx
 * (checkout de 83 sitios: extracción primero, cambios en un commit aparte). Lo usan el checkout y
 * la consulta del pedido («Pagar con otro medio»).
 */

import { esColumnaAusente } from '@/lib/payments/metodosPorSucursal'
import { usoTienda } from '@/lib/payments/usoPasarela'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'

const CONECTORES_PASARELA = ['wompi_co', 'mp_checkout', 'payu_co', 'stripe_payments', 'paypal_checkout', 'bold_link']
const ESTADOS_CONECTADA = ['active', 'connected']

/** Proveedor (código de conector) de un código de método de pago; null si no es una pasarela. */
export function proveedorDeCodigo(codigo: string | null | undefined): string | null {
  switch ((codigo || '').trim()) {
    case 'mp':
    case 'mercadopago':
    case 'mp_checkout':
      return 'mp_checkout'
    case 'wompi':
    case 'wompi_co':
      return 'wompi_co'
    case 'bold':
    case 'bold_link':
      return 'bold_link'
    case 'payu_co':
      return 'payu_co'
    case 'stripe_payments':
      return 'stripe_payments'
    case 'paypal_checkout':
      return 'paypal_checkout'
    default:
      return null
  }
}

export async function getWebsitePaymentMethods(organizationId: number) {
  const supabase = createAdminClient() || createPublicClient()

  // 1. Métodos de pago nativos (cash, transfer, card, etc.) habilitados para website
  // `branch_ids` (métodos por sucursal, ERP 20261028180000) solo si la columna ya existe.
  const leer = (extra: string) => (supabase as any)
    .from('organization_payment_methods')
    .select(`
      id, payment_method_code, is_active, show_on_website,
      website_display_order, website_display_name, website_description, website_icon,
      integration_connection_id,
      payment_methods (name, requires_reference)${extra}
    `)
    .eq('organization_id', organizationId)
    // TODAS las filas (también las apagadas): una apagada debe poder ocultar su pasarela.
    .order('website_display_order', { ascending: true, nullsFirst: false })
  // `website_usage` («Usar en la tienda para», ERP 20261126120000): si la columna aún no existe,
  // se lee como antes y todas las pasarelas quedan en `ambos` (lo de siempre).
  let { data: orgMethods, error: orgError } = await leer(', branch_ids, website_usage')
  if (orgError && esColumnaAusente(orgError, 'website_usage')) {
    ({ data: orgMethods, error: orgError } = await leer(', branch_ids'))
  } else {
    // Con la columna (o con otro error, que sigue su camino de siempre).
  }
  if (orgError && esColumnaAusente(orgError, 'branch_ids')) {
    ({ data: orgMethods, error: orgError } = await leer(''))
  }

  // 2. Pasarelas de pago online (integration_connections activas/conectadas)
  const { data: gateways } = await (supabase as any)
    .from('integration_connections')
    .select(`
      id, environment, status,
      integration_connectors!inner (code, name)
    `)
    .eq('organization_id', organizationId)
    .in('status', ['active', 'connected'])
    .in('integration_connectors.code', CONECTORES_PASARELA)
  // `any` como antes: el tipo que ven el checkout y la consulta del pedido no cambia.
  const conexiones: any = ((gateways || []) as any[]).filter(
    (conn) => ESTADOS_CONECTADA.includes(conn?.status) && CONECTORES_PASARELA.includes(conn?.integration_connectors?.code),
  )
  const conexionesActivas = new Set((conexiones as any[]).map((conn) => conn.id))

  const filas = (orgMethods || []) as any[]
  const visible = (m: any) => m.is_active === true && m.show_on_website === true
  // Una fila de pasarela solo cobra si su conexión está activa/conectada.
  const puedeCobrar = (m: any) =>
    !proveedorDeCodigo(m.payment_method_code) || (!!m.integration_connection_id && conexionesActivas.has(m.integration_connection_id))

  const methods = filas.filter((m) => visible(m) && puedeCobrar(m)).map((m: any) => ({
    code: m.payment_method_code,
    name: m.website_display_name || m.payment_methods?.name || m.payment_method_code,
    description: m.website_description || null,
    icon: m.website_icon || null,
    requiresReference: m.payment_methods?.requires_reference || false,
    connectionId: m.integration_connection_id || null,
    type: m.integration_connection_id ? 'gateway' as const : 'native' as const,
    branchIds: Array.isArray(m.branch_ids) && m.branch_ids.length > 0 ? (m.branch_ids as number[]) : null,
    uso: usoTienda(m.website_usage),
  }))

  // Solo se agregan las conexiones que NO tienen fila propia, o cuya fila propia (por proveedor,
  // sin enlace a otra conexión activa) está encendida.
  const enlazadas = new Set(filas.map((m) => m.integration_connection_id).filter(Boolean))
  const gatewayMethods = conexiones
    .filter((conn: any) => {
      if (enlazadas.has(conn.id)) return false // manda su fila (encendida ya salió arriba; apagada no sale)
      const proveedor = conn.integration_connectors.code
      const propias = filas.filter((m) =>
        proveedorDeCodigo(m.payment_method_code) === proveedor &&
        !(m.integration_connection_id && conexionesActivas.has(m.integration_connection_id)),
      )
      return propias.length === 0 || propias.some(visible)
    })
    .map((conn: any) => ({
      code: conn.integration_connectors.code,
      name: conn.integration_connectors.name,
      description: null,
      icon: null,
      requiresReference: false,
      connectionId: conn.id,
      type: 'gateway' as const,
      // Sin fila propia no hay uso guardado: pago completo y anticipo, como siempre.
      uso: usoTienda(null),
    }))

  return [...methods, ...gatewayMethods]
}
