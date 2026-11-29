import { NextResponse } from 'next/server'
import { getOrgIdDelHost } from '@/lib/get-org-context'
import { sedeDeLaPeticion } from '@/lib/catalogo/sedeDeLaPeticion'
import { getOfferProducts } from '@/lib/supabase/queries'
import { productosDeTarjeta } from '@/lib/products/tarjetaLigera'

/**
 * Lista completa de ofertas de la sección Ofertas (lib/products/portadaPorSeccion.ts): la portada
 * publicada trae solo las de la primera página y la sección pide esta lista al primer clic en
 * chips, orden, buscador o páginas. Es la misma consulta de la página (500, la sede de la
 * petición) con las mismas columnas de tarjeta. La organización y la sede salen del host, nunca
 * del cliente.
 */
export async function GET(request: Request) {
  const orgId = await getOrgIdDelHost()
  if (!orgId) return NextResponse.json({ error: 'sitio no encontrado' }, { status: 404 })
  const recortarDescripcion = new URL(request.url).searchParams.get('recortar') !== '0'
  const sede = await sedeDeLaPeticion(orgId)
  const lista = await getOfferProducts(orgId, 500, sede)
  return NextResponse.json(
    { products: productosDeTarjeta(lista || [], { recortarDescripcion }) || [] },
    { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60' } },
  )
}
