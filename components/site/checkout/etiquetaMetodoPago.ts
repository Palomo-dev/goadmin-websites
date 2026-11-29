/**
 * Etiqueta de promoción en la tarjeta de un método de pago del checkout («−30%» en Mercado Pago).
 *
 * Código puro (sin React): el texto sale de `paymentMethodHints` de `/api/promotions/check`, que
 * calcula el MISMO motor que cobra (`pistasMetodoPago` de lib/promotions.ts). Sin pistas → sin
 * etiqueta: solo aparece cuando el carrito ya cumple la promoción con ese método.
 */
import { PREFIJO_ETIQUETA, type PaymentMethodHint } from '../../../lib/promotions'
import { contraste, hexARgb } from '../../../lib/website/v2/contrasteColor'
import { textoSobreAcentoSiHex } from '../../../lib/website/v2/textoSobreAcento'

function textoDePista(p: PaymentMethodHint, fmt?: (n: number) => string): string {
  // El monto fijo se vuelve a formatear con la moneda que ve el cliente (el servidor lo arma en pesos).
  if (fmt && p.promotion_type === 'fixed_amount' && Number(p.discount) > 0) return `${PREFIJO_ETIQUETA}${fmt(Number(p.discount))}`
  return String(p.label ?? '').trim()
}

/**
 * Una promoción → su etiqueta. Dos → «−30% · Envío gratis». Tres o más → la que más descuenta + « +N».
 * Sin pistas (o lista vacía) → null: la tarjeta queda como siempre.
 */
export function textoDeEtiqueta(pistas: readonly PaymentMethodHint[] | null | undefined, fmt?: (n: number) => string): string | null {
  if (!Array.isArray(pistas)) return null
  const validas = pistas.filter((p) => p && textoDePista(p, fmt))
  if (validas.length === 0) return null
  if (validas.length === 1) return textoDePista(validas[0], fmt)
  if (validas.length === 2) return `${textoDePista(validas[0], fmt)} · ${textoDePista(validas[1], fmt)}`
  const mayor = [...validas].sort((a, b) => Number(b.discount) - Number(a.discount))[0]
  return `${textoDePista(mayor, fmt)} +${validas.length - 1}`
}

/** Texto oscuro cuando el color de la tienda casi no se lee sobre blanco (amarillos, pasteles). */
const TEXTO_OSCURO = '#111827'
const CONTRASTE_MIN_TEXTO_PEQUENO = 3

/**
 * Colores de la pastilla. Sin seleccionar: fondo del color de la tienda al ~8 % y texto del color
 * (oscuro si casi no se lee). Seleccionada: fondo sólido y texto blanco o negro según contraste.
 */
export function coloresEtiqueta(color: string, seleccionada: boolean): { backgroundColor: string; color: string } {
  const esHex = !!hexARgb(color)
  if (seleccionada) return { backgroundColor: color, color: textoSobreAcentoSiHex(color) ?? '#FFFFFF' }
  const legible = esHex ? (contraste(color, '#FFFFFF') ?? 0) >= CONTRASTE_MIN_TEXTO_PEQUENO : true
  return { backgroundColor: esHex ? `${color}14` : 'rgba(17, 24, 39, 0.06)', color: legible ? color : TEXTO_OSCURO }
}
