'use client'

import { DETALLE_RECORDAR_CARRITO, TEXTO_RECORDAR_CARRITO } from '@/lib/carrito/carritoGuardado'

/**
 * Casilla «Recuérdame mi carrito si no termino» bajo el correo del checkout (Figma 3336:98648,
 * fase 3). SIN marcar por defecto (Ley 1581: autorización previa, expresa e informada). Con ella
 * marcada y un correo o celular, la tienda guarda el contacto con el carrito y le escribe una vez si
 * no termina; sin ella, no se guarda ningún dato personal.
 */
export function RecordarCarrito({
  marcada,
  onCambio,
  color,
  enlacePoliticas,
}: {
  marcada: boolean
  onCambio: (v: boolean) => void
  color: string
  enlacePoliticas?: string | null
}) {
  return (
    <label htmlFor="recordar-carrito" className="mt-2 flex cursor-pointer items-start gap-3">
      <input
        id="recordar-carrito"
        name="recordar-carrito"
        type="checkbox"
        checked={marcada}
        onChange={(e) => onCambio(e.target.checked)}
        className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-gray-300"
        style={{ accentColor: color }}
      />
      <span>
        <span className="block text-sm text-gray-900">{TEXTO_RECORDAR_CARRITO}</span>
        <span className="block text-xs text-gray-500">
          {DETALLE_RECORDAR_CARRITO}
          {enlacePoliticas ? (
            <>
              {' '}
              <a href={enlacePoliticas} target="_blank" rel="noopener noreferrer" className="underline" onClick={(e) => e.stopPropagation()}>
                Política de datos
              </a>
            </>
          ) : null}
        </span>
      </span>
    </label>
  )
}
