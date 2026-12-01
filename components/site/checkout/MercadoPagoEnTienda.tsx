'use client'

/**
 * Mercado Pago dentro de la página (Figma «16 Sitio web» › pantalla 10, 3345:100820): debajo de la
 * opción Mercado Pago, el Payment Brick con tarjeta (cuotas), PSE y Efecty, y el Botón Bancolombia.
 * El botón «Pagar» del Brick reemplaza al botón general mientras Mercado Pago está elegido.
 *
 * `onPagar` crea (o reutiliza) el pedido y llama a /api/checkout/mercadopago/pago; devuelve true si
 * la página sigue (va al resultado o al banco) y false si el Brick debe dejar intentar de nuevo. Si el
 * SDK o el Brick no cargan, `onNoDisponible` y el checkout vuelve a la redirección de siempre.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Landmark, Loader2, Lock } from 'lucide-react'
import { crearBrickPago, type ControladorBrick } from '@/lib/payments/mercadoPagoBrickCliente'
import { medioDelBrick, MONTO_MAX_BANCOLOMBIA, MONTO_MIN_BANCOLOMBIA, type MedioMercadoPago } from '@/lib/payments/mercadoPagoEnTienda'

/** Si el Brick no queda listo en este tiempo, se vuelve a la redirección. */
const ESPERA_BRICK_MS = 20000

export interface PagoEnPagina {
  medio: MedioMercadoPago
  formData: unknown
}

export function MercadoPagoEnTienda({
  publicKey,
  monto,
  correo,
  nombreCompleto,
  color,
  aviso,
  onPagar,
  onNoDisponible,
}: {
  publicKey: string
  /** Total que ve el comprador (el servidor cobra el del pedido). */
  monto: number
  correo?: string | null
  nombreCompleto?: string | null
  color: string
  /** Aviso arriba del formulario (total cambiado, banco abierto…). */
  aviso?: string | null
  onPagar: (pago: PagoEnPagina) => Promise<boolean>
  onNoDisponible: () => void
}) {
  const crudo = useId()
  const contenedor = `mp-brick-${crudo.replace(/[^A-Za-z0-9_-]/g, '')}`
  const [listo, setListo] = useState(false)
  const [pagandoBancolombia, setPagandoBancolombia] = useState(false)
  const listoRef = useRef(false)
  const onPagarRef = useRef(onPagar)
  const onNoDisponibleRef = useRef(onNoDisponible)
  onPagarRef.current = onPagar
  onNoDisponibleRef.current = onNoDisponible
  // Correo y nombre del momento en que se monta el Brick (cambiarlos no lo vuelve a crear).
  const pagadorRef = useRef({ correo, nombreCompleto })

  useEffect(() => {
    let vivo = true
    let controlador: ControladorBrick | null = null
    listoRef.current = false
    setListo(false)
    const partes = (pagadorRef.current.nombreCompleto ?? '').trim().split(/\s+/).filter(Boolean)
    const espera = setTimeout(() => {
      if (vivo && !listoRef.current) onNoDisponibleRef.current()
    }, ESPERA_BRICK_MS)
    crearBrickPago({
      publicKey,
      contenedor,
      monto,
      correo: pagadorRef.current.correo?.trim() || null,
      nombre: partes[0] ?? null,
      apellido: partes.slice(1).join(' ') || null,
      alListo: () => {
        listoRef.current = true
        if (vivo) setListo(true)
      },
      alEnviar: async ({ selectedPaymentMethod, formData }) => {
        const datos = (formData && typeof formData === 'object' ? formData : {}) as Record<string, unknown>
        const medio = medioDelBrick(selectedPaymentMethod, datos.payment_method_id)
        if (!medio) throw new Error('Medio no disponible en la tienda')
        const sigue = await onPagarRef.current({ medio, formData })
        if (!sigue) throw new Error('Pago no completado')
      },
      alError: (error) => {
        console.error('[Mercado Pago] Brick', error)
        // Antes de quedar listo, un error es que no cargó: la redirección de siempre.
        if (vivo && !listoRef.current) onNoDisponibleRef.current()
      },
    })
      .then((c) => {
        if (vivo) controlador = c
        else c.unmount()
      })
      .catch((err) => {
        console.error('[Mercado Pago] no se pudo mostrar el formulario; se redirige', err)
        if (vivo) onNoDisponibleRef.current()
      })
    return () => {
      vivo = false
      clearTimeout(espera)
      try {
        controlador?.unmount()
      } catch {
        // Ya desmontado.
      }
    }
  }, [publicKey, monto, contenedor])

  const bancolombiaPosible = monto >= MONTO_MIN_BANCOLOMBIA && monto <= MONTO_MAX_BANCOLOMBIA
  const pagarBancolombia = async () => {
    if (pagandoBancolombia) return
    setPagandoBancolombia(true)
    try {
      await onPagarRef.current({ medio: 'bancolombia', formData: {} })
    } finally {
      setPagandoBancolombia(false)
    }
  }

  return (
    <div className="mt-3 space-y-3" data-mercadopago-en-tienda="">
      {aviso && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {aviso}
        </p>
      )}
      {!listo && (
        <p className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Cargando el formulario seguro de Mercado Pago…
        </p>
      )}
      <div id={contenedor} />
      {listo && bancolombiaPosible && (
        <button
          type="button"
          onClick={pagarBancolombia}
          disabled={pagandoBancolombia}
          className="flex w-full items-center gap-3 rounded-xl border border-gray-200 bg-white p-3.5 text-left disabled:opacity-60"
        >
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-yellow-300 text-xs font-bold text-gray-900" aria-hidden="true">
            Bc
          </span>
          <span className="min-w-0 flex-1 text-sm">
            <span className="block font-semibold text-gray-900">Pagar con Bancolombia</span>
            <span className="block text-xs text-gray-500">Apruebas en Bancolombia y regresas a la tienda automáticamente</span>
          </span>
          {pagandoBancolombia ? (
            <Loader2 className="h-4 w-4 animate-spin" style={{ color }} aria-hidden="true" />
          ) : (
            <Landmark className="h-4 w-4 text-gray-400" aria-hidden="true" />
          )}
        </button>
      )}
      <p className="flex items-start gap-2 text-xs text-gray-500">
        <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
        Pagas con Mercado Pago. La tienda no ve ni guarda los datos de tu tarjeta. ¿Nequi? Escógelo como banco dentro de PSE.
      </p>
    </div>
  )
}
