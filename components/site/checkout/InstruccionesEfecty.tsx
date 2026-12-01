'use client'

/**
 * Efecty de Mercado Pago en /checkout/resultado (Mercado Pago dentro de la página, 2026-11-30): el
 * código, el valor y el vencimiento REALES que dio Mercado Pago, «Copiar código» y las instrucciones
 * cortas. El pedido queda pendiente hasta que llega el aviso (webhook) de Mercado Pago.
 *
 * «Te apartamos tus productos hasta …» (opción B del dueño, 2026-11-30): solo si la base confirmó que
 * el pedido quedó apartado hasta el vencimiento del código (`fn_web_order_apartar_por_codigo`).
 */
import { useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { textoApartado } from '@/lib/payments/apartadoCodigoPago'

export function InstruccionesEfecty({
  codigo,
  valor,
  vence,
  apartadoHasta = null,
  urlComprobante,
  color,
}: {
  codigo: string
  /** Valor ya formateado («$ 151.000»). */
  valor: string
  /** Fecha y hora de vencimiento ya formateadas en la zona de la tienda, o null si no la dio. */
  vence: string | null
  /**
   * Fecha y hora (zona de la tienda) hasta la que el pedido quedó apartado en la base por el código
   * (la misma del vencimiento). null si la base no confirmó el apartado: entonces no se promete.
   */
  apartadoHasta?: string | null
  urlComprobante: string | null
  color: string
}) {
  const [copiado, setCopiado] = useState(false)
  const apartado = textoApartado(apartadoHasta)
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(codigo)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2500)
    } catch {
      // Sin portapapeles: el código sigue a la vista para copiarlo a mano.
    }
  }
  return (
    <section className="mb-8 rounded-xl border border-gray-200 bg-white p-6 text-left" aria-label="Paga en Efecty" data-efecty="">
      <h2 className="text-lg font-semibold text-gray-900">Paga en Efecty</h2>
      <p className="mt-1 text-sm text-gray-600">
        {apartado ? (
          <strong className="font-semibold text-gray-900" data-apartado-hasta="">{apartado}</strong>
        ) : null}
        {apartado ? ' ' : ''}Te avisamos por correo en cuanto Mercado Pago confirme el pago.
      </p>
      <div className="mt-4 rounded-lg bg-gray-50 p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Código de pago</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono text-2xl font-bold tracking-wider text-gray-900 break-all">{codigo}</span>
          <button
            type="button"
            onClick={copiar}
            className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white"
            style={{ backgroundColor: color }}
          >
            {copiado ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copiado ? 'Copiado' : 'Copiar código'}
          </button>
        </div>
        <span className="sr-only" role="status">{copiado ? 'Código copiado' : ''}</span>
      </div>
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-gray-500">Valor a pagar</dt>
          <dd className="font-semibold text-gray-900">{valor}</dd>
        </div>
        {vence && (
          <div className="flex justify-between gap-4">
            <dt className="text-gray-500">Paga antes de</dt>
            <dd className="text-right font-semibold text-gray-900">{vence}</dd>
          </div>
        )}
      </dl>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-gray-700">
        <li>Ve a cualquier punto Efecty.</li>
        <li>Di en caja que vas a pagar un código de Mercado Pago y dicta el código.</li>
        <li>Paga el valor exacto en efectivo y guarda el recibo.</li>
      </ol>
      {urlComprobante && (
        <a href={urlComprobante} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold underline underline-offset-4" style={{ color }}>
          Ver el comprobante de Mercado Pago
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      )}
    </section>
  )
}
