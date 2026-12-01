/**
 * Navegador: el Payment Brick de Mercado Pago (Checkout Bricks) dentro del checkout. Carga el SDK
 * oficial una sola vez (https://sdk.mercadopago.com/js/v2), crea el Brick con la llave PÚBLICA de la
 * organización y lo desmonta al salir (la documentación pide `unmount()` siempre que el Brick deja de
 * verse). Si el SDK no carga, quien llama vuelve a la redirección de siempre.
 *
 * Medios: tarjeta de crédito y débito (con cuotas), PSE y Efecty. La cuenta de Mercado Pago no va: el
 * Brick la cobra con una preferencia, que es la redirección de hoy.
 */

export const URL_SDK_MERCADOPAGO = 'https://sdk.mercadopago.com/js/v2'

export interface ControladorBrick {
  unmount: () => void
}

interface ConstructorMercadoPago {
  new (publicKey: string, opciones?: { locale?: string }): {
    bricks: () => { create: (tipo: 'payment', contenedor: string, ajustes: unknown) => Promise<ControladorBrick> }
  }
}

function constructorMp(): ConstructorMercadoPago | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { MercadoPago?: ConstructorMercadoPago }
  return typeof w.MercadoPago === 'function' ? w.MercadoPago : null
}

let cargando: Promise<void> | null = null

/** Carga el SDK una sola vez; resuelve cuando `MercadoPago` existe. */
export function cargarSdkMercadoPago(): Promise<void> {
  if (constructorMp()) return Promise.resolve()
  if (cargando) return cargando
  cargando = new Promise<void>((resolve, reject) => {
    const listo = () => (constructorMp() ? resolve() : reject(new Error('MercadoPago no disponible')))
    let script = document.querySelector<HTMLScriptElement>(`script[src="${URL_SDK_MERCADOPAGO}"]`)
    if (script) {
      script.addEventListener('load', listo, { once: true })
      script.addEventListener('error', () => reject(new Error('No cargó el SDK de Mercado Pago')), { once: true })
      setTimeout(() => constructorMp() && resolve(), 0)
      return
    }
    script = document.createElement('script')
    script.src = URL_SDK_MERCADOPAGO
    script.async = true
    script.onload = listo
    script.onerror = () => {
      script?.remove()
      reject(new Error('No cargó el SDK de Mercado Pago'))
    }
    document.head.appendChild(script)
  }).catch((err) => {
    cargando = null
    throw err
  })
  return cargando
}

export interface DatosEnvioBrick {
  selectedPaymentMethod?: unknown
  formData?: unknown
}

export interface OpcionesBrick {
  publicKey: string
  contenedor: string
  /** Total del pedido que ve el comprador (el servidor cobra el del pedido y compara). */
  monto: number
  correo?: string | null
  nombre?: string | null
  apellido?: string | null
  alListo: () => void
  /** Resolver = el Brick termina; rechazar = el Brick muestra su error y deja intentar de nuevo. */
  alEnviar: (datos: DatosEnvioBrick) => Promise<void>
  alError: (error: unknown) => void
}

/** Crea el Payment Brick en el contenedor. Lanza si el SDK no carga o el Brick no se crea. */
export async function crearBrickPago(o: OpcionesBrick): Promise<ControladorBrick> {
  await cargarSdkMercadoPago()
  const MercadoPago = constructorMp()
  if (!MercadoPago) throw new Error('MercadoPago no disponible')
  const mp = new MercadoPago(o.publicKey, { locale: 'es-CO' })
  const payer: Record<string, string> = { entityType: 'individual' }
  if (o.correo) payer.email = o.correo
  if (o.nombre) payer.firstName = o.nombre
  if (o.apellido) payer.lastName = o.apellido
  return mp.bricks().create('payment', o.contenedor, {
    initialization: { amount: o.monto, payer },
    customization: {
      paymentMethods: {
        creditCard: 'all',
        debitCard: 'all',
        prepaidCard: 'all',
        bankTransfer: 'all',
        ticket: 'all',
      },
    },
    callbacks: {
      onReady: () => o.alListo(),
      onSubmit: (datos: DatosEnvioBrick) => o.alEnviar(datos),
      onError: (error: unknown) => o.alError(error),
    },
  })
}
