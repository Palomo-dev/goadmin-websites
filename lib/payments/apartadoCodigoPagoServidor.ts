/**
 * Servidor: apartar un pedido web por el código de su pago (Efecty de Mercado Pago) o devolverlo al
 * plazo normal. Reglas en `lib/payments/apartadoCodigoPago.ts`; la escritura, en la base
 * (`fn_web_order_apartar_por_codigo`, solo service_role: nunca revive un pedido vencido, pagado o con
 * anticipo, y valida que el pedido sea de la organización).
 *
 * Nunca lanza: si la base falla, el pedido sigue con su plazo de siempre y el pago no se detiene.
 */
import { quedoApartado } from '@/lib/payments/apartadoCodigoPago'

type ClienteRpc = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

/**
 * Con `venceCodigo` (ISO de Mercado Pago): aparta el pedido hasta esa fecha + 1 h. Con null: plazo
 * normal (el Efecty se canceló porque el comprador eligió otro medio). Devuelve true solo si el
 * pedido quedó apartado por el código.
 */
export async function apartarPedidoPorCodigo(
  supabase: unknown,
  pedido: { id: string | number; organization_id: number | string },
  venceCodigo: string | null,
): Promise<boolean> {
  try {
    const { data, error } = await (supabase as ClienteRpc).rpc('fn_web_order_apartar_por_codigo', {
      p_organization_id: Number(pedido.organization_id),
      p_order_id: String(pedido.id),
      p_vence: venceCodigo,
    })
    if (error) {
      console.error('[Apartado por código] La base no apartó el pedido', { error: error.message })
      return false
    }
    return quedoApartado(data)
  } catch (e) {
    console.error('[Apartado por código] Error', e instanceof Error ? e.message : 'desconocido')
    return false
  }
}
