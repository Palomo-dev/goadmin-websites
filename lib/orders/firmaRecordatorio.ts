/**
 * Enlace firmado de la baja de recordatorios de la tienda («No quiero recibir más recordatorios»):
 * «Tu compra quedó pendiente» y «Tu carrito te espera» (Figma 3336:98648). HMAC sin estado, solo
 * servidor, como la baja de las reseñas (`lib/resenas/firmaResena.ts`).
 *
 * Firma `organization_id` + el origen (`p` = pedido web, `c` = carrito guardado) + su id. No vence:
 * una baja tiene que funcionar siempre. El correo o el celular no viajan en el enlace: la ruta los
 * lee del pedido o del carrito con la organización del host.
 *
 * Secreto: `REMINDER_LINK_SECRET`; si no está, se deriva de la service role key con un prefijo
 * propio. Sin ninguno de los dos no se firma (el correo sale sin enlace de baja y no se envía: ver
 * quien llama).
 */

import { createHash, createHmac, timingSafeEqual } from 'crypto'

export type OrigenRecordatorio = 'p' | 'c'

function secreto(): Buffer | null {
  const propio = process.env.REMINDER_LINK_SECRET
  if (propio && propio.length >= 16) return Buffer.from(propio)
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (serviceRole) return createHash('sha256').update(`baja-recordatorios:${serviceRole}`).digest()
  return null
}

export function firmarBajaRecordatorios(organizationId: number, origen: OrigenRecordatorio, id: string): string | null {
  const s = secreto()
  if (!s) return null
  return createHmac('sha256', s).update(`baja-recordatorios:${organizationId}:${origen}:${id}`).digest('base64url').slice(0, 32)
}

export function bajaRecordatoriosValida(organizationId: number, origen: OrigenRecordatorio, id: string, token: unknown): boolean {
  if (typeof token !== 'string' || token.length !== 32) return false
  const esperada = firmarBajaRecordatorios(organizationId, origen, id)
  return !!esperada && esperada.length === token.length && timingSafeEqual(Buffer.from(esperada), Buffer.from(token))
}

/** `https://tienda.co/api/recordatorios/baja?p=<id>&t=<firma>`; `null` sin secreto. */
export function enlaceBajaRecordatorios(origenSitio: string, organizationId: number, origen: OrigenRecordatorio, id: string): string | null {
  const t = firmarBajaRecordatorios(organizationId, origen, id)
  if (!t) return null
  return `${origenSitio}/api/recordatorios/baja?${origen}=${encodeURIComponent(id)}&t=${encodeURIComponent(t)}`
}

/** Solo los dígitos de un celular (7 a 15), o `null`. Igual que el CHECK de `web_reminder_optouts`. */
export function celularParaBaja(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  const d = valor.replace(/\D/g, '')
  return d.length >= 7 && d.length <= 15 ? d : null
}

/**
 * Enlace «Terminar mi compra» del carrito sin terminar: firma organización + carrito. Vence con el
 * carrito (`carts.expires_at`, 7 días después del último movimiento): lo comprueba la página.
 */
export function firmarEnlaceCarrito(organizationId: number, cartId: string): string | null {
  const s = secreto()
  if (!s) return null
  return createHmac('sha256', s).update(`enlace-carrito:${organizationId}:${cartId}`).digest('base64url').slice(0, 32)
}

export function enlaceCarritoValido(organizationId: number, cartId: string, token: unknown): boolean {
  if (typeof token !== 'string' || token.length !== 32) return false
  const esperada = firmarEnlaceCarrito(organizationId, cartId)
  return !!esperada && esperada.length === token.length && timingSafeEqual(Buffer.from(esperada), Buffer.from(token))
}

/** `/retomar/carrito/<id>?t=<firma>`; `null` sin secreto. */
export function rutaCarritoGuardado(organizationId: number, cartId: string): string | null {
  const t = firmarEnlaceCarrito(organizationId, cartId)
  return t ? `/retomar/carrito/${cartId}?t=${encodeURIComponent(t)}` : null
}
