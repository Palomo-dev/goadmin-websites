'use client'

import { leerMenuInferior } from '@/lib/website/menuInferior'
import { cssVariantesEncabezado, SCRIPT_ALTO_ENCABEZADO } from '@/lib/website/breakpointHeader'
import { botonMenuVisible, encabezadoVisible } from '@/lib/website/encabezadoVisible'
import { useState, useEffect, type ReactNode } from 'react'
import Link from '@/components/site/Enlace'
import Image from 'next/image'
import { Menu, X, Phone, Mail, User, LogOut, UserCircle, Search, Globe, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { OrganizationWithDetails, WebsitePage, WebsitePageWithChildren } from '@/types/database'
import { type NavItem, type TemplateConfig } from '@/lib/templates'
import { CartIndicator } from './CartIndicator'
import { ProductSearch } from './ProductSearch'
import { CurrencySelector } from './CurrencySelector'
import { useCurrency } from './CurrencyProvider'
import { createClient } from '@/lib/supabase/client'
import { alTocarEnlaceCuenta } from './cuenta/eventos'

// Nuevas variantes de header (Fase 6)
import { useMobileHeader } from './header/useMobileHeader'
import HeaderClassic from './header/HeaderClassic'
import HeaderCentered from './header/HeaderCentered'
import HeaderSplit from './header/HeaderSplit'
import HeaderMinimal from './header/HeaderMinimal'
import HeaderMega from './header/HeaderMega'
import HeaderTransparent from './header/HeaderTransparent'
import HeaderCommerce from './header/HeaderCommerce'
import HeaderPill from './header/HeaderPill'
import { useScrollEncabezado } from './header/useScrollEncabezado'
import { ProveedorCapaFija } from './header/CapaFijaEncabezado'
import { ProveedorCapaDesplegables } from './header/PanelFlotanteEncabezado'
import { estiloDeHeaderLayout } from '@/lib/website/v2/mapeoAjustes'
import { BarraReservaHotel } from './header/BarraReservaHotel'
import { useEncabezadoPie } from './EncabezadoPieContext'
import MobileDrawer from './header/mobile/MobileDrawer'
import MobileBottomSheet from './header/mobile/MobileBottomSheet'
import MobileFullscreen from './header/mobile/MobileFullscreen'
import MobileTabs from './header/mobile/MobileTabs'
import { HeaderMovilConfigurable } from './header/mobile/HeaderMovilConfigurable'
import { MobileBottomNav, useUnidadesBarra } from './header/mobile/MobileBottomNav'
import { iconoBuscar } from './header/iconoBuscar'
import { leerPresentacionMovil } from '@/lib/website/menuMovil'
import type { MenuCategory } from './header/HeaderShared'
import { logoMovil } from '@/lib/website/logoEncabezado'
import { useMenuDeslizable } from './header/menuDeslizable'
import { menusAdicionales } from '@/lib/website/constructorEncabezado'
import { pildoraMovil as leerPildoraMovil } from '@/lib/website/pildora'
import { EstiloEnLinea } from '@/components/site/EstiloEnLinea'
import { ProveedorAparienciaBuscador } from './buscador/AparienciaBuscadorContext'

interface SiteHeaderProps {
  organization: OrganizationWithDetails
  primaryColor: string
  template?: TemplateConfig
  onCartClick?: () => void
  showCart?: boolean
  headerNav?: WebsitePage[]
  // Nuevas props Fase 5/6
  headerNavTree?: WebsitePageWithChildren[]
  menuCategories?: MenuCategory[]
  megaMenuItems?: NavItem[]
  branchId?: number | null
}

// Navegación por defecto si no hay template
const defaultNavItems: NavItem[] = [
  { name: 'Inicio', href: '/' },
  { name: 'Productos', href: '/productos' },
  { name: 'Servicios', href: '/servicios' },
  { name: 'Nosotros', href: '/nosotros' },
  { name: 'Contacto', href: '/contacto' },
]

// Selector de moneda móvil con chips (restaurado del header original)
function MobileCurrencyChips({ primaryColor }: { primaryColor?: string }) {
  const { currency, availableCurrencies, setCurrency, loading } = useCurrency()
  const { opciones: opcionesShell } = useEncabezadoPie()
  const [open, setOpen] = useState(false)

  if (loading || availableCurrencies.length <= 1 || !opcionesShell.moneda) return null

  const current = availableCurrencies.find(c => c.code === currency)

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center justify-between w-full px-4 py-2.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white text-sm font-medium hover:bg-[var(--header-hover)] transition-colors"
      >
        <span className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-gray-400" />
          {current ? `${current.code} — ${current.country}` : currency}
        </span>
        <ChevronDown className="h-4 w-4 text-gray-400" />
      </button>

      {open && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          <div
            className="relative bg-white dark:bg-gray-900 w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 animate-in slide-in-from-bottom duration-200"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900 dark:text-white">Seleccionar moneda</h3>
              <button onClick={() => setOpen(false)} className="p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800">
                <X className="h-5 w-5 text-gray-500 dark:text-gray-400" />
              </button>
            </div>
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {availableCurrencies.map(c => (
                <button
                  key={c.code}
                  onClick={() => { setCurrency(c.code); setOpen(false) }}
                  className={`flex items-center justify-between w-full px-3 py-2.5 rounded-lg text-sm transition-colors ${
                    c.code === currency
                      ? 'font-semibold'
                      : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                  }`}
                  style={c.code === currency && primaryColor ? { color: primaryColor, backgroundColor: `${primaryColor}10` } : undefined}
                >
                  <span>{c.code}</span>
                  <span className="text-xs text-gray-400">{c.country}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// Componente interno para el header móvil legacy (cuando no hay variantes nuevas)
function LegacyMobileMenu({
  organization,
  primaryColor,
  navItems,
  showCart,
  onCartClick,
  mobileMenuOpen,
  setMobileMenuOpen,
}: {
  organization: OrganizationWithDetails
  primaryColor: string
  navItems: NavItem[]
  showCart?: boolean
  onCartClick?: () => void
  mobileMenuOpen: boolean
  setMobileMenuOpen: (open: boolean) => void
}) {
  const [user, setUser] = useState<{ email: string } | null>(null)

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) setUser({ email: data.user.email || '' })
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ? { email: session.user.email || '' } : null)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  const handleLogout = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    setUser(null)
    setMobileMenuOpen(false)
  }

  if (!mobileMenuOpen) return null

  return (
    <div className="fixed inset-0 z-50 md:hidden">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={() => setMobileMenuOpen(false)}
      />
      <div className="absolute right-0 top-0 bottom-0 w-80 max-w-[85vw] bg-white dark:bg-gray-900 shadow-xl flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-800">
          <span className="font-bold text-gray-900 dark:text-white">Menú</span>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="p-2 text-gray-500 hover:text-gray-900 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto p-4 space-y-1">
          {navItems.map((item, i) => (
            <Link
              key={i}
              href={item.href}
              className="block py-2 px-3 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
              onClick={() => setMobileMenuOpen(false)}
            >
              {item.name}
            </Link>
          ))}
        </nav>
        <div className="p-4 border-t border-gray-200 dark:border-gray-800 space-y-2">
          <MobileCurrencyChips primaryColor={primaryColor} />
          {user ? (
            <>
              <Link
                href="/mi-cuenta"
                className="flex items-center gap-2 py-2 text-gray-700 dark:text-gray-300"
                onClick={() => setMobileMenuOpen(false)}
              >
                <UserCircle className="h-5 w-5" />
                Mi Cuenta
              </Link>
              <Button variant="outline" className="w-full" onClick={handleLogout}>
                <LogOut className="h-4 w-4 mr-2" />
                Cerrar sesión
              </Button>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {/* Con un modo de acceso distinto de «Página», la misma regla que el ícono (reglaAcceso.ts). */}
              <Link href="/auth" onClick={(e) => { setMobileMenuOpen(false); alTocarEnlaceCuenta(e, '/auth') }}>
                <Button variant="outline" className="w-full">Iniciar sesión</Button>
              </Link>
              <Link href="/auth?mode=signup" onClick={(e) => { setMobileMenuOpen(false); alTocarEnlaceCuenta(e, '/auth?tab=register', 'registro') }}>
                <Button className="w-full">Registrarse</Button>
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// Componente interno para el header desktop legacy
function LegacyDesktopHeader({
  organization,
  primaryColor,
  template,
  settings,
  navItems,
  showCart,
  onCartClick,
  setMobileMenuOpen,
  branchId,
}: {
  organization: OrganizationWithDetails
  primaryColor: string
  template?: TemplateConfig
  settings: OrganizationWithDetails['website_settings']
  navItems: NavItem[]
  showCart?: boolean
  onCartClick?: () => void
  setMobileMenuOpen: (open: boolean) => void
  branchId?: number | null
}) {
  const logoHeight = settings?.logo_height || 48
  const showHeaderCart = settings?.show_header_cart ?? false
  const showHeaderAuth = settings?.show_header_auth ?? false
  const showTopbar = settings?.show_topbar ?? false

  return (
    <>
      {showTopbar && organization.phone && (
        <div className="hidden md:block bg-gray-900 dark:bg-black text-white text-xs py-1.5 px-4">
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <div className="flex items-center gap-4">
              {organization.phone && (
                <span className="flex items-center gap-1">
                  <Phone className="h-3 w-3" />
                  {organization.phone}
                </span>
              )}
              {organization.email && (
                <span className="hidden lg:flex items-center gap-1">
                  <Mail className="h-3 w-3" />
                  {organization.email}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
      <header className="sticky top-0 z-40 bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex items-center justify-between h-16 gap-4">
            {/* Logo */}
            <Link href="/" className="flex-shrink-0 flex items-center gap-2">
              {organization.logo_url ? (
                <Image
                  src={organization.logo_url}
                  alt={organization.name}
                  width={logoHeight * 2}
                  height={logoHeight}
                  className="h-auto w-auto"
                  style={{ maxHeight: logoHeight }}
                  priority
                />
              ) : (
                <>
                  <div
                    className="rounded-lg flex items-center justify-center text-white font-bold"
                    style={{ backgroundColor: primaryColor, width: 32, height: 32 }}
                  >
                    {organization.name.substring(0, 2).toUpperCase()}
                  </div>
                  <span className="font-bold text-gray-900 dark:text-white text-lg hidden sm:block">
                    {organization.name}
                  </span>
                </>
              )}
            </Link>

            {/* Desktop Nav */}
            <nav className="hidden md:flex items-center gap-5 flex-1 justify-center">
              {navItems.map((item, i) => (
                <Link
                  key={i}
                  href={item.href}
                  className="text-sm font-medium text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white transition-colors whitespace-nowrap"
                >
                  {item.name}
                </Link>
              ))}
            </nav>

            {/* Desktop Actions */}
            <div className="hidden md:flex items-center gap-2 flex-shrink-0">
              <ProductSearch primaryColor={primaryColor} icon={iconoBuscar(settings)} />
              <CurrencySelector />
              {(showCart ?? showHeaderCart) && (
                <CartIndicator onClick={onCartClick} primaryColor={primaryColor} organizationSubdomain={organization.subdomain || ''} branchId={branchId} />
              )}
              {showHeaderAuth && (
                <Link
                  href="/auth"
                  onClick={(e) => alTocarEnlaceCuenta(e, '/auth')}
                  className="p-2 text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white transition-colors"
                  aria-label="Iniciar sesión"
                >
                  <User className="h-5 w-5" />
                </Link>
              )}
            </div>

            {/* Mobile Actions */}
            <div className="flex md:hidden items-center gap-2">
              <ProductSearch primaryColor={primaryColor} icon={iconoBuscar(settings)} />
              {(showCart ?? showHeaderCart) && (
                <CartIndicator onClick={onCartClick} primaryColor={primaryColor} organizationSubdomain={organization.subdomain || ''} branchId={branchId} />
              )}
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="p-2 text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
                aria-label="Abrir menú"
              >
                <Menu className="h-6 w-6" />
              </button>
            </div>
          </div>
        </div>
      </header>
    </>
  )
}

export default function SiteHeader({
  organization,
  primaryColor,
  template,
  onCartClick,
  showCart,
  headerNav,
  headerNavTree,
  menuCategories,
  megaMenuItems,
  branchId,
}: SiteHeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const settings = organization.website_settings

  // Construir nav items
  const navItems: NavItem[] = headerNav && headerNav.length > 0
    ? headerNav.map(p => ({ name: p.title, href: p.slug === 'home' ? '/' : `/${p.slug}` }))
    : template?.navigation || defaultNavItems

  // Si no hay headerNavTree, construir uno plano desde headerNav
  const navTreeSitio: WebsitePageWithChildren[] = headerNavTree && headerNavTree.length > 0
    ? headerNavTree
    : (headerNav || []).map(p => ({ ...p, children: [], level: 0 }))
  // Carta QR (header_menu_source = categorias_carta): el menú son las categorías de la carta,
  // enlazadas a su sitio en la página de la carta. Sin categorías, o con 'menu' (default), el de siempre.
  const { opciones: opcionesShell, extras: extrasShell } = useEncabezadoPie()
  const categoriasCarta = opcionesShell.fuenteMenu === 'categorias_carta' ? extrasShell.categoriasCarta : null
  const navTree: WebsitePageWithChildren[] = categoriasCarta && categoriasCarta.length > 0
    ? categoriasCarta.map((c, i) => ({
        id: `carta-${i}`,
        organization_id: organization.id,
        title: c.name,
        slug: c.href.replace(/^\/+/, ''),
        children: [],
        level: 0,
      }) as unknown as WebsitePageWithChildren)
    : conMenusAdicionales(navTreeSitio, menusAdicionales(settings), organization.id)
  // Categoría activa al hacer scroll por la carta: resalta su enlace del encabezado.
  useCategoriaActiva(categoriasCarta && categoriasCarta.length > 0 ? categoriasCarta.map((c) => c.href) : null)

  // Determinar variante de header
  const extra = settings as { header_layout?: unknown; header_scroll?: unknown; header_sticky?: unknown } | null | undefined
  const headerStyle = estiloDeHeaderLayout(extra?.header_layout) || settings?.header_style || 'default'
  // «Al bajar» solo existe con encabezado fijo: con header_sticky false el editor dice «Se va con
  // la página» y la tienda tampoco anima (datos viejos con header_scroll quedan quietos).
  const mobileMenuStyle = settings?.mobile_menu_style || 'drawer'
  // Sin valor guardado, 768 como siempre. 640/1024 se aplican con cssBreakpointHeader.
  const mobileBreakpoint = settings?.mobile_breakpoint ?? 768
  // El ancho real solo se conoce tras hidratar: aquí ya NO decide qué se pinta (las dos variantes
  // salen del servidor y el CSS muestra una u otra). Solo lo usa «Al bajar» del celular de plantilla.
  const isMobile = useMobileHeader(mobileBreakpoint)
  const presentacionMovil = leerPresentacionMovil(settings)
  // «Al bajar» es una sola opción para computador y celular. Un `layout.hide_on_scroll` guardado
  // en el celular (encabezado de plantilla) se sigue respetando ahí.
  const ocultarMovilCandidato = !presentacionMovil?.usarHeaderNuevo && presentacionMovil?.layout?.hideOnScroll === true
  const ocultarMovilPropio = isMobile && ocultarMovilCandidato
  // Menú de escritorio que no cabe: se desliza (solo entonces). Sin desborde, nada cambia.
  useMenuDeslizable()
  const scrollGuardado = extra?.header_scroll
  const scroll = useScrollEncabezado(
    extra?.header_sticky === false ? null : ocultarMovilPropio && (!scrollGuardado || scrollGuardado === 'normal') ? 'ocultar_al_bajar' : scrollGuardado,
  )
  // El envoltorio de «Al bajar» va desde el servidor también cuando solo el celular lo pide: así el
  // árbol no cambia de forma al hidratar (antes se volvía a montar todo el encabezado).
  const envolverScrollActivo = scroll.activo || (extra?.header_sticky !== false && ocultarMovilCandidato && (!scrollGuardado || scrollGuardado === 'normal'))
  // Capa hermana del envoltorio que se mueve (CapaFijaEncabezado): ahí va la barra inferior.
  const [capaFija, setCapaFija] = useState<HTMLDivElement | null>(null)
  // Capa de los desplegables pegados a un campo (sugerencias del buscador, panel de la lupa): justo
  // después del encabezado en el DOM, fuera de su transform y de su z-index (lib/website/capasSitio.ts).
  const [capaDesplegables, setCapaDesplegables] = useState<HTMLDivElement | null>(null)

  const pildora = leerPildoraMovil(settings as Record<string, unknown> | null | undefined)

  // Props comunes para todas las variantes
  const variantProps = {
    organization,
    primaryColor,
    navTree,
    settings,
    showCart,
    onCartClick,
    menuCategories,
    megaMenuItems,
    branchId,
    posicionLogo: logoMovil(settings),
    // Composición `pill`: el celular en píldora (logo + «Menú» + botón). Con otra composición o con
    // la píldora solo abajo, `false`: el encabezado de celular de hoy.
    pildoraMovil: pildora.arriba,
  }

  // El Constructor ya no cambia de encabezado (HeaderPorZonas): ninguna fila guardada tiene zonas
  // ni menús propios. Lo que sí traiga (menús, botones, caja de íconos, buscador) se lee en los
  // encabezados normales, igual que las opciones de Encabezado.
  // Apariencia del buscador (search_appearance) para el campo que abre la lupa, ya del dispositivo.
  // Sin subclaves guardadas el proveedor devuelve la variante tal cual.
  //
  // Las DOS variantes (computador y celular) salen del servidor con la configuración real; el CSS
  // del punto de corte guardado (mobile_breakpoint) muestra una y oculta la otra, sin JavaScript.
  // Antes se elegía con `isMobile`, que en el servidor siempre es false: el HTML traía solo la de
  // computador (oculta en el celular) y el encabezado del celular aparecía al hidratar, 2 a 6 s
  // después, empujando la página. Lo interactivo (cajón, hoja, pantalla completa, pestañas, buscador
  // abierto) sigue montándose solo al abrirse.
  const variante = (
    <>
      <EstiloEnLinea css={cssVariantesEncabezado(mobileBreakpoint)} />
      <div data-hdr-bp="escritorio" data-hdr-variante="escritorio">
        <ProveedorAparienciaBuscador settings={settings} dispositivo="computador">
          {varianteEscritorio()}
        </ProveedorAparienciaBuscador>
      </div>
      <div data-hdr-bp="movil" data-hdr-variante="movil">
        <ProveedorAparienciaBuscador settings={settings} dispositivo="celular">
          {varianteCelular()}
        </ProveedorAparienciaBuscador>
      </div>
      {/* Alto del encabezado visible (--header-h) antes del primer pintado: el HTML ya trae el
          encabezado, así que se mide aquí mismo y no queda el respaldo de 72 px hasta hidratar. */}
      <script dangerouslySetInnerHTML={{ __html: SCRIPT_ALTO_ENCABEZADO }} />
    </>
  )
  // Hotel: barra de reserva con fechas bajo el encabezado (header_booking_bar). Sin la opción,
  // la variante sola, como siempre. Sin scroll nuevo, el árbol es el de hoy.
  const nodo = opcionesShell.barraReserva ? (
    <>
      {variante}
      <BarraReservaHotel primaryColor={primaryColor} />
    </>
  ) : (
    variante
  )
  return envolverScroll(<ProveedorCapaDesplegables value={capaDesplegables}>{nodo}</ProveedorCapaDesplegables>)

  /**
   * Sin «Al bajar» activo, el árbol de hoy. Con él, el envoltorio toma el fijo del <header>. En los
   * dos casos, la capa de los desplegables va justo después del encabezado (sin caja): a igual
   * z-index que la cabecera, gana por ir después; las barras de abajo van más tarde y la tapan.
   */
  function envolverScroll(contenido: ReactNode) {
    const capaDeDesplegables = <div ref={setCapaDesplegables} className="contents" data-capa-desplegables-encabezado="" />
    if (!envolverScrollActivo) {
      return (
        <>
          {contenido}
          {capaDeDesplegables}
        </>
      )
    }
    // Lo fijo a la pantalla (barra inferior) sale del envoltorio por la capa hermana: el
    // transform del envoltorio lo arrastraba (ver CapaFijaEncabezado).
    return (
      <>
        <div className={['sticky top-0 z-40', scroll.oculto ? '-translate-y-full transition-transform motion-reduce:transform-none' : scroll.encogido ? 'origin-top scale-[0.98] transition-transform motion-reduce:transform-none' : ''].filter(Boolean).join(' ')}>
          <ProveedorCapaFija value={capaFija}>{contenido}</ProveedorCapaFija>
        </div>
        {capaDeDesplegables}
        <div ref={setCapaFija} className="contents" data-capa-fija-encabezado="" />
      </>
    )
  }

  function menuLegado() {
    switch (mobileMenuStyle) {
      case 'bottom_sheet':
        return <MobileBottomSheet {...variantProps} />
      case 'fullscreen':
        return <MobileFullscreen {...variantProps} />
      case 'tabs':
        return <MobileTabs {...variantProps} />
      default:
        return <MobileDrawer {...variantProps} />
    }
  }

  function varianteCelular() {
    const presentacion = presentacionMovil
    if (presentacion?.usarHeaderNuevo) {
      return <HeaderMovilConfigurable {...variantProps} presentacion={presentacion} />
    }
    const legado = menuLegado()
    // Con menú inferior v2 guardado la barra la pinta MenuInferior (OrganizationLayoutCliente).
    // Con la píldora abajo (composición `pill`) la navegación va en la píldora flotante que pinta
    // OrganizationLayoutCliente: la barra v1 no se suma encima.
    if (presentacion?.barra && leerMenuInferior(settings) === null && !pildora.abajo) {
      return (
        <>
          {legado}
          <BarraSobreLegado barra={presentacion.barra} primaryColor={primaryColor} organization={organization} branchId={branchId} onCartClick={onCartClick} icono={iconoBuscar(settings)} />
        </>
      )
    }
    return legado
  }

  function varianteEscritorio() {
  // Renderizar variante desktop según header_style
  switch (headerStyle) {
    case 'centered':
      return <HeaderCentered {...variantProps} />
    case 'split':
      return <HeaderSplit {...variantProps} />
    case 'minimal':
      return <HeaderMinimal {...variantProps} />
    case 'mega':
      return <HeaderMega {...variantProps} />
    case 'transparent':
      return <HeaderTransparent {...variantProps} />
    case 'comercio':
      return <HeaderCommerce {...variantProps} />
    // Píldora (plantillas de tienda y café): antes caía en el clásico; ningún sitio lo usa hoy.
    case 'pill':
      return <HeaderPill {...variantProps} />
    default:
      return <HeaderClassic {...variantProps} />
  }
  }
}

function BarraSobreLegado({
  barra, primaryColor, organization, branchId, onCartClick, icono,
}: {
  /** Dibujo de Buscar del sitio: la pestaña Buscar y el panel que abre. */
  icono?: ReturnType<typeof iconoBuscar>
  barra: NonNullable<ReturnType<typeof leerPresentacionMovil>>['barra']
  primaryColor: string
  organization: SiteHeaderProps['organization']
  branchId?: number | null
  onCartClick?: () => void
}) {
  const unidades = useUnidadesBarra(organization.subdomain || '', branchId)
  const [buscar, setBuscar] = useState(false)
  if (!barra) return null
  return (
    <>
    <MobileBottomNav
      barra={barra}
      primaryColor={primaryColor}
      unidades={unidades}
      onMenu={() => {
        botonMenuVisible()?.click()
      }}
      // El mismo panel del buscador del encabezado; antes buscaba un botón del encabezado por
      // aria-label y, sin ese botón (buscador en barra u oculto), no hacía nada.
      onSearch={() => setBuscar(true)}
      onCart={onCartClick}
      iconoBuscar={icono}
    />
    {buscar && <ProductSearch primaryColor={primaryColor} icon={icono} abierto sinDisparador pantallaCompleta alCerrar={() => setBuscar(false)} />}
    </>
  )
}

/**
 * Carta QR: marca con `data-categoria-activa` el enlace del encabezado (`…#cat-<slug>`) cuya
 * categoría está a la vista (las secciones de la carta llevan id `carta-<sección>-<slug>`).
 * Sin categorías de la carta no hace nada.
 */
function useCategoriaActiva(hrefs: string[] | null) {
  const clave = hrefs ? hrefs.join('|') : ''
  useEffect(() => {
    if (!clave) return
    const slugs = clave.split('|').map((h) => decodeURIComponent(h.split('#cat-')[1] ?? '')).filter(Boolean)
    const secciones = Array.from(document.querySelectorAll<HTMLElement>('[id^="carta-"]'))
    const objetivos = slugs
      .map((slug) => ({ slug, el: secciones.find((e) => e.id.endsWith(`-${slug}`)) }))
      .filter((o): o is { slug: string; el: HTMLElement } => !!o.el)
    if (objetivos.length === 0) return
    let actual = ''
    // Activa = la última categoría cuyo inicio ya pasó por debajo del encabezado fijo (en el orden
    // de la carta). Antes de la primera, ninguna.
    const calcular = () => {
      const borde = (encabezadoVisible()?.getBoundingClientRect().bottom ?? 0) + 24
      let activa = ''
      for (const o of objetivos) if (o.el.getBoundingClientRect().top <= borde) activa = o.slug
      if (activa === actual) return
      actual = activa
      document.querySelectorAll('header a[data-categoria-activa]').forEach((a) => a.removeAttribute('data-categoria-activa'))
      if (activa) {
        document.querySelectorAll(`header a[href$="#cat-${CSS.escape(encodeURIComponent(activa))}"]`).forEach((a) => a.setAttribute('data-categoria-activa', ''))
      }
    }
    calcular()
    window.addEventListener('scroll', calcular, { passive: true })
    window.addEventListener('resize', calcular)
    return () => {
      window.removeEventListener('scroll', calcular)
      window.removeEventListener('resize', calcular)
    }
  }, [clave])
}

/**
 * Menús adicionales de Encabezado (y los del Constructor guardados): un desplegable cada uno,
 * después del menú principal. Sin menús, el mismo árbol (misma referencia).
 */
function conMenusAdicionales(
  arbol: WebsitePageWithChildren[],
  menus: { id: string; label: string; links: { label: string; href: string }[] }[],
  organizationId: number,
): WebsitePageWithChildren[] {
  if (menus.length === 0) return arbol
  const nodo = (id: string, title: string, href: string, children: WebsitePageWithChildren[], level: number) =>
    ({ id, organization_id: organizationId, title, slug: href.replace(/^\/+/, ''), children, level, is_published: true, show_in_header: true }) as unknown as WebsitePageWithChildren
  return [
    ...arbol,
    ...menus.map((m) =>
      ({ ...nodo(`hdr-${m.id}`, m.label, m.links[0].href, m.links.map((l, i) => nodo(`hdr-${m.id}-${i}`, l.label, l.href, [], 1)), 0), menu_adicional: true }) as WebsitePageWithChildren,
    ),
  ]
}
