import type { ReactNode } from 'react'
import { SCRIPT_SALIR_DEL_MARCO } from '@/lib/payments/boldVentana'

/**
 * /checkout/resultado: si Bold trae al comprador aquí DENTRO de su ventana encima de la tienda (el
 * iframe del modo `embedded`), la página se abre en la pestaña de la tienda antes de hidratarse
 * (lib/payments/boldVentana.ts). Fuera de un marco, o dentro de otro sitio, no hace nada.
 */
export default function ResultadoLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SCRIPT_SALIR_DEL_MARCO }} />
      {children}
    </>
  )
}
