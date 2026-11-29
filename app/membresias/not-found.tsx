import { ShoppingBag } from 'lucide-react'
import { NotFoundPage } from '@/components/site/NotFoundPage'
import { PaginaNoEncontradaTienda } from '@/components/site/PaginaNoEncontradaTienda'
import { getOrgContext } from '@/lib/get-org-context'
import { SLUG_PAGINA_MEMBRESIAS } from '@/lib/website/v2/contrato/paginaMembresias'

/**
 * /membresias sin planes de membresía activos (Figma «16 Sitio web» D, 3284-101231): respuesta 404
 * (Next pone `noindex`) con la MARCA DE LA TIENDA —su cabecera, su pie y su color—, nunca la de GO
 * Admin. El visitante sigue en la tienda: Inicio, productos y sus categorías. Si la tienda crea su
 * primer plan, la página vuelve sola.
 *
 * Mismo componente que el 404 general de la tienda (app/not-found.tsx: PaginaNoEncontradaTienda,
 * que envuelve la página en el layout de la tienda), con el texto propio de membresías.
 */
export default async function MembresiasNoDisponible() {
  const ctx = await getOrgContext(SLUG_PAGINA_MEMBRESIAS)
  if (!ctx) return <NotFoundPage />
  return (
    <PaginaNoEncontradaTienda
      ctx={ctx}
      marca="membresias-no-disponible"
      titulo="Esta página no está disponible"
      mensaje="Por ahora esta tienda no ofrece membresías. Sigue explorando lo que sí tenemos."
      enlaces={[{ texto: 'Ir al inicio', href: '/' }, { texto: 'Ver productos', href: '/productos' }]}
      icono={<ShoppingBag aria-hidden="true" className="h-7 w-7" />}
    />
  )
}
