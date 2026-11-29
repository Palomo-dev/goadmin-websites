import { SearchX } from 'lucide-react'
import type { ReactNode } from 'react'
import Link from '@/components/site/Enlace'
import { OrganizationLayout } from '@/components/site/OrganizationLayout'
import type { getOrgContext } from '@/lib/get-org-context'
import { getDefaultTax, getGoogleAdsConfig, getMetaPixelId } from '@/lib/supabase/queries'
import { conPrefijo } from '@/lib/outlet/rutaSitio'

type ContextoTienda = NonNullable<Awaited<ReturnType<typeof getOrgContext>>>

export interface EnlaceNoEncontrada {
  texto: string
  /** Ruta interna sin prefijo de sede; el componente le pone el de la visita. */
  href: string
}

export interface PaginaNoEncontradaTiendaProps {
  ctx: ContextoTienda
  titulo?: string
  mensaje?: string
  /** Primer enlace = botón principal (color de la tienda); el resto, con borde. */
  enlaces?: EnlaceNoEncontrada[]
  /** Muestra hasta 5 categorías raíz de la tienda como atajos (ya vienen en `ctx`). */
  conCategorias?: boolean
  icono?: ReactNode
  /** Marca para pruebas y estilos (`data-<marca>=""`). */
  marca?: string
}

export const ENLACES_404_TIENDA: EnlaceNoEncontrada[] = [
  { texto: 'Ir al inicio', href: '/' },
  { texto: 'Ver categorías', href: '/categorias' },
]

/**
 * El 404 de UNA TIENDA QUE SÍ EXISTE: en español, con su cabecera, su pie y su color, y salidas
 * a la propia tienda (inicio y categorías, con el prefijo de sede si la visita va por una sede).
 *
 * Lo pinta `app/not-found.tsx` (todo `notFound()` del sitio: categoría inactiva o inexistente,
 * producto, página del constructor, ruta suelta) y `app/membresias/not-found.tsx` con su texto.
 * La respuesta es HTTP 404 y Next añade `<meta name="robots" content="noindex">`.
 *
 * No confundir con `NotFoundPage` (marca GO Admin): ese es para cuando el host no resuelve tienda.
 */
export async function PaginaNoEncontradaTienda({
  ctx,
  titulo = 'No encontramos esta página',
  mensaje = 'Puede que el enlace haya cambiado o que ya no esté disponible. Sigue explorando la tienda.',
  enlaces = ENLACES_404_TIENDA,
  conCategorias = true,
  icono,
  marca = 'pagina-no-encontrada',
}: PaginaNoEncontradaTiendaProps) {
  const { organization, outlet, branchId, effectiveSettings: settings, primaryColor, template, headerNav, headerNavTree, footerNav, footerNavTree, menuCategories, megaMenuItems, websiteMenus, frozenReason, showCurrencyCode, currencyPosition, categoriasTienda } = ctx
  const prefijo = ctx.prefijoSede ?? ''
  const [metaPixelId, googleAdsConfig, taxSettings] = await Promise.all([
    getMetaPixelId(organization.id),
    getGoogleAdsConfig(organization.id),
    getDefaultTax(organization.id),
  ])
  // Categorías raíz de la tienda (ya cargadas por getOrgContext: sin consultas nuevas).
  const categorias = conCategorias
    ? (categoriasTienda ?? []).filter((c) => !c.parent_id && c.slug).slice(0, 5)
    : []
  const atributos = { [`data-${marca}`]: '' }

  return (
    <OrganizationLayout organization={organization} template={template} primaryColor={primaryColor} headerNav={headerNav} headerNavTree={headerNavTree} menuCategories={menuCategories} megaMenuItems={megaMenuItems ?? undefined} footerNav={footerNav} footerNavTree={footerNavTree} menus={websiteMenus ?? []} metaPixelId={metaPixelId} googleAdsConfig={googleAdsConfig} taxSettings={taxSettings} frozenReason={frozenReason} effectiveSettings={settings} outlet={outlet} branchId={branchId} showCurrencyCode={showCurrencyCode} currencyPosition={currencyPosition}>
      <section {...atributos} data-404-tienda="" className="flex min-h-[60vh] items-center justify-center px-4 py-16">
        <div className="mx-auto flex max-w-xl flex-col items-center text-center">
          <span
            className="mb-6 flex h-16 w-16 items-center justify-center rounded-full"
            style={{ backgroundColor: `color-mix(in srgb, ${primaryColor} 14%, transparent)`, color: primaryColor }}
          >
            {icono ?? <SearchX aria-hidden="true" className="h-7 w-7" />}
          </span>
          <h1 className="mb-3 text-3xl font-bold text-gray-900 dark:text-white md:text-4xl">{titulo}</h1>
          <p className="mb-8 text-gray-600 dark:text-gray-300">{mensaje}</p>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            {enlaces.map((e, i) => (
              <Link
                key={`${e.href}-${i}`}
                href={conPrefijo(e.href, prefijo)}
                className={i === 0
                  ? 'rounded-lg px-6 py-3 font-semibold text-white transition-opacity hover:opacity-90'
                  : 'rounded-lg border-2 px-6 py-3 font-semibold transition-opacity hover:opacity-90'}
                style={i === 0 ? { backgroundColor: primaryColor } : { borderColor: primaryColor, color: primaryColor }}
              >
                {e.texto}
              </Link>
            ))}
          </div>
          {categorias.length > 0 && (
            <ul className="mt-6 flex flex-wrap justify-center gap-2">
              {categorias.map((c) => (
                <li key={c.id}>
                  <Link
                    href={conPrefijo(`/categorias/${c.slug}`, prefijo)}
                    className="inline-block rounded-full border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                  >
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </OrganizationLayout>
  )
}
