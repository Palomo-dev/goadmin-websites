import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import { Metadata } from 'next'
import { getOrganizationByHost } from '@/lib/supabase/queries'
import { NotFoundPage } from '@/components/site/NotFoundPage'
import { isValidUUID } from '@/lib/utils'
import { enlaceCarritoValido } from '@/lib/orders/firmaRecordatorio'
import { cargarCarritoGuardado } from '@/lib/orders/cargarRetoma'
import { RetomarCompra } from '@/components/site/RetomarCompra'
import { colorMarca, textoSobreColor } from '@/lib/email/marcaCorreoPedido'

export const dynamic = 'force-dynamic'

/**
 * «Terminar mi compra» del correo «Tu carrito te espera» (Figma 3336:98648, fase 3): rearma el
 * carrito guardado en cualquier dispositivo con los precios y la disponibilidad de hoy (lo agotado
 * no entra y se avisa) y abre el checkout. Vence a los 7 días del último movimiento del carrito.
 * Organización del host; enlace firmado. Sin la marca de la plataforma.
 */
async function getOrg() {
  const h = await headers()
  const identifier = h.get('x-custom-domain') || h.get('x-subdomain')
  if (!identifier) return null
  return getOrganizationByHost(identifier)
}

export async function generateMetadata(): Promise<Metadata> {
  const org = await getOrg()
  return {
    title: org ? `Tu carrito | ${org.name}` : 'Tu carrito',
    robots: { index: false, follow: false },
  }
}

function Tarjeta({ children, color }: { children: ReactNode; color: string }) {
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-16">
      <div className="mx-auto max-w-lg rounded-2xl bg-white p-8 shadow-sm">
        <div className="mb-6 h-1.5 w-16 rounded-full" style={{ backgroundColor: color }} />
        {children}
      </div>
    </main>
  )
}

export default async function CarritoGuardadoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ t?: string | string[] }>
}) {
  const org = await getOrg()
  if (!org) return <NotFoundPage />
  const { id } = await params
  const { t } = await searchParams
  const token = typeof t === 'string' ? t : null
  if (!isValidUUID(id) || !token || !enlaceCarritoValido(org.id, id, token)) return <NotFoundPage />

  const color = colorMarca(org.website_settings?.primary_color) ?? colorMarca(org.primary_color) ?? '#111827'
  const textoBoton = textoSobreColor(color)
  const carrito = await cargarCarritoGuardado(org.id, id)
  if (carrito.tipo === 'no_encontrado') return <NotFoundPage />

  const verTienda = (
    <a href="/" className="mt-6 inline-block rounded-lg px-6 py-3 text-sm font-semibold" style={{ backgroundColor: color, color: textoBoton }}>
      Ver la tienda
    </a>
  )
  if (carrito.tipo === 'error') {
    return (
      <Tarjeta color={color}>
        <h1 className="text-2xl font-bold text-gray-900">No pudimos armar tu carrito</h1>
        <p className="mt-3 text-gray-600">Intenta abrir el enlace otra vez en un momento.</p>
      </Tarjeta>
    )
  }
  if (carrito.tipo === 'recuperado') {
    return (
      <Tarjeta color={color}>
        <h1 className="text-2xl font-bold text-gray-900">Ya terminaste esta compra</h1>
        <p className="mt-3 text-gray-600">Hiciste el pedido con este carrito. No armamos otro.</p>
        {verTienda}
      </Tarjeta>
    )
  }
  if (carrito.tipo === 'vencido') {
    return (
      <Tarjeta color={color}>
        <h1 className="text-2xl font-bold text-gray-900">Este enlace venció</h1>
        <p className="mt-3 text-gray-600">Los enlaces del carrito duran 7 días. Puedes volver a elegir tus productos en la tienda.</p>
        {verTienda}
      </Tarjeta>
    )
  }

  const nombre = (carrito.contacto.nombre || '').trim().split(/\s+/)[0] || ''
  return (
    <Tarjeta color={color}>
      <p className="text-sm font-medium text-gray-500">{org.name}</p>
      <h1 className="mt-2 text-2xl font-bold text-gray-900">Tu carrito te espera</h1>
      <p className="mt-3 text-gray-600">
        {nombre ? `Hola ${nombre}, ` : 'Hola, '}
        {carrito.lineas.length > 0
          ? 'estos son tus productos con los precios y la disponibilidad de hoy.'
          : 'los productos de tu carrito ya no están disponibles.'}
      </p>
      {carrito.omitidos.length > 0 ? (
        <div className="mt-4 rounded-lg bg-gray-50 p-4 text-sm text-gray-700">
          <p className="font-medium text-gray-900">Estos productos ya no están y no los incluimos:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {carrito.omitidos.map((p, i) => (
              <li key={`${p.nombre}-${i}`}>{p.nombre}{p.detalle ? ` — ${p.detalle}` : ''}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {carrito.lineas.length === 0 ? (
        verTienda
      ) : (
        <RetomarCompra
          lineas={carrito.lineas}
          omitidos={carrito.omitidos}
          subdomain={org.subdomain || ''}
          branchId={carrito.branchId}
          rutaCheckout={carrito.rutaCheckout}
          cliente={carrito.cliente}
          color={color}
          textoBoton={textoBoton}
          claveCarrito={carrito.claveCarrito}
          textoAccion="Terminar mi compra"
          clic={{ o: 'c', id, t: token }}
        />
      )}
    </Tarjeta>
  )
}
