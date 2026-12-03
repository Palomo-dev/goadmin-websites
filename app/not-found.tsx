import type { Metadata } from 'next'
import { NotFoundPage } from '@/components/site/NotFoundPage'
import { PaginaNoEncontradaTienda } from '@/components/site/PaginaNoEncontradaTienda'
import { getOrgContext } from '@/lib/get-org-context'

/**
 * 404 de todo el sitio público (cualquier `notFound()` sin un not-found más cercano, y las rutas
 * que no casan con ninguna página). Antes no existía y Next pintaba su 404 negro, en inglés
 * («This page could not be found»), sin la tienda: el visitante se iba.
 *
 * - Hay tienda en el host: su 404 en español, con su cabecera y su pie (PaginaNoEncontradaTienda).
 * - No hay tienda (host sin organización): «Sitio no encontrado» de GO Admin, como siempre.
 *
 * Responde HTTP 404 y no se indexa. Las redirecciones configuradas en el ERP se resuelven ANTES,
 * en cada página (lib/site/redireccionONoEncontrado.ts); aquí solo se pinta.
 */

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getOrgContext()
  if (!ctx) {
    return {
      title: 'Sitio no encontrado',
      description: 'El sitio que buscas no existe',
      robots: { index: false, follow: true },
    }
  }
  return {
    title: 'Página no encontrada',
    robots: { index: false, follow: true },
  }
}

export default async function NoEncontrada() {
  const ctx = await getOrgContext()
  if (!ctx) return <NotFoundPage />
  return <PaginaNoEncontradaTienda ctx={ctx} />
}
