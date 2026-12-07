'use client';

import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';
import * as DialogoMoneda from '@radix-ui/react-dialog';
import Link from '@/components/site/Enlace'
import Image from 'next/image';
import { Search, Search as SearchLarge, ScanSearch, ShoppingBag, ShoppingCart, Package, Gift, User, UserCircle, UserRound, CircleUser, Phone, Mail, ChevronDown, ChevronLeft, ChevronRight, Menu as MenuIcon, LogOut, Globe, Coins, Wallet, Banknote, DollarSign, X, ShoppingBasket, Store, CircleUserRound, LogIn, CircleDollarSign, Languages } from 'lucide-react';
import type { OrganizationWithDetails, WebsitePageWithChildren } from '@/types/database';
import type { AvatarCategoria } from '@/lib/website/v2/categoriasCabecera';
import { ProductSearch } from '../ProductSearch';
import { BuscadorCromo } from './BuscadorCromo';
import { botonesExtraEncabezado, cajaIconosEncabezado, estiloBotonesExtra, leerConstructor } from '@/lib/website/constructorEncabezado';
import { headerSobreHero } from '@/lib/website/espacioHeader';
import { leerPresentacionMovil } from '@/lib/website/menuMovil';
import { MoreHorizontal, LayoutGrid, Minus, CalendarDays } from 'lucide-react';
import {
  Calendar, CalendarCheck, CalendarClock, Clock, MessageCircle, MapPin, ArrowRight, ArrowUpRight, ChevronRight as FlechaDerecha,
  Utensils, UtensilsCrossed, Coffee, Star, Heart, Sparkles, Ticket, Send, Truck, Tag, Percent, BedDouble, Dumbbell, Car, Plus,
} from 'lucide-react';
import { atributoAlBajar, botonConOpcionesNuevas, diametroCirculo, estiloPildora, medidasBoton, opcionesBoton, radioBoton, segundoBotonConOpciones, variablesPildora, type OpcionesBoton } from '@/lib/website/pildora';
import { SearchBarInput } from '../SearchBarInput';
import { CartIndicator } from '../CartIndicator';
import { AccesoFavoritosCabecera } from '../favoritos/AccesoFavoritosCabecera';
import { CurrencySelector } from '../CurrencySelector';
import { useCurrency } from '../CurrencyProvider';
import { createClient } from '@/lib/supabase/client';
import NavDropdown from './NavDropdown';
import { useRutaSitio } from '@/lib/outlet/RutaSitioContext';
import { usePathname } from 'next/navigation';
import { quitarPrefijo } from '@/lib/outlet/rutaSitio';
import { leerMenuInferior, repetidosArriba } from '@/lib/website/menuInferior';
import { useTemaColores } from '../TemaColoresContext';
import { useMarcaBotonTema } from '../BotonesTemaContext';
import { textoSobreAcentoSiHex } from '@/lib/website/v2/textoSobreAcento';
import { useEncabezadoPie } from '../EncabezadoPieContext';
import { esEnlaceExterno, hrefBoton, opcionesPlantillaTienda } from '@/lib/website/encabezadoPie';
import { colorDivisorEfectivo, colorHexValido, colorHoverEfectivo, divisorEncendido, estiloIconosEncabezado } from '@/lib/website/encabezadoEstilo';
import { resolverIconoEncabezado } from '@/lib/website/v2/iconosEncabezado';
import { atributosMenuMovil, variablesMenuMovil, type TemaMenuMovil } from '@/lib/headerColors';
import { IconoConCirculo, propsTrazoIcono } from './IconoEncabezado';
import { ICONOS_BUSCAR_LUCIDE } from './iconoBuscar';
import { iconoCabecera } from '@/components/site/iconos/iconoCabecera';
import { colorGuardado, iconoSobreFondo } from '@/lib/website/colorCirculoIconos';
import { ContenedorIcono, trazoContenedor } from './ContenedorIcono';
import { useTopbarExtras } from './TopbarExtras';
import { encabezadoUsaLogoClaro, hrefDeSlug, logoSegunFondo } from '@/lib/website/presentacionTienda';
import { IconoGuardado } from '@/components/site/IconoGuardado';
import { datosMoneda, estiloIconosHeredado, monedasVisibles, opcionesCuenta, opcionesIconos, opcionesMoneda, ordenAccionesPantalla, textoCuentaConSesion, textoIcono, type IconoConTexto, type ModoCuenta, type OpcionesMoneda } from '@/lib/website/v2/cabeceraTienda';
import { AccionCabecera, BanderaMoneda, claseColorIcono, claseEnvoltorio, estiloGlifo, estiloPropio, formaSimpleIcono, presentacionIcono, type PresentacionIcono } from './AccionCabecera';
import { AvatarCabecera, EnlaceAccesoMenu, EnlaceCuenta } from '@/components/site/cuenta';
import { ListaMonedas } from '../CurrencySelector';

// ============================================================
// SHARED TYPES
// ============================================================

export interface HeaderVariantProps {
  organization: OrganizationWithDetails;
  primaryColor: string;
  navTree: WebsitePageWithChildren[];
  settings: OrganizationWithDetails['website_settings'];
  showCart?: boolean;
  onCartClick?: () => void;
  menuCategories?: MenuCategory[];
  megaMenuItems?: NavItem[];
  branchId?: number | null;
  /** Lado del logo en el celular. Ausente: se calcula de los ajustes. */
  posicionLogo?: 'left' | 'center' | 'right';
  /**
   * Celular con la composición `pill` y la píldora arriba (lib/website/pildora.ts `pildoraMovil`):
   * logo + píldora «Menú» + botón principal (la cuenta va dentro del menú, para que la fila quepa
   * en 390 px). Ausente o `false`: el encabezado de celular de hoy.
   */
  pildoraMovil?: boolean;
}

export interface MenuCategory {
  id: number;
  name: string;
  slug: string;
  icon: string | null;
  color: string | null;
  image_url: string | null;
  children: MenuCategory[];
}

export interface NavItem {
  name: string;
  href: string;
  children?: NavItem[];
  icon?: string | null;
  badge?: string | null;
  /** Menú adicional de Encabezado (header_menu2..4): su nombre se ve en la barra y abre el desplegable. */
  conEnlace?: boolean;
  /** Categoría con «Lista con imagen redonda» o «Tarjetas con imagen»: su círculo (botonCategorias.ts). */
  avatar?: AvatarCategoria;
  /** Ítem «Categorías» con un estilo distinto de «Lista con ícono» (sin la clave: lo de hoy). */
  estiloCategorias?: 'redonda' | 'tarjetas';
}

// ============================================================
// HELPERS
// ============================================================

// Fase 12B: Helper para mapear nombres de iconos a componentes Lucide
const ICON_MAP: Record<string, any> = {
  'shopping-bag': ShoppingBag,
  'shopping-cart': ShoppingCart,
  'package': Package,
  'gift': Gift,
  'search': Search,
  'search-lg': SearchLarge,
  'scan-search': ScanSearch,
  'user': User,
  'user-circle': UserCircle,
  'user-round': UserRound,
  'circle-user': CircleUser,
  'globe': Globe,
  'coins': Coins,
  'wallet': Wallet,
  'banknote': Banknote,
  'dollar-sign': DollarSign,
  'shopping-basket': ShoppingBasket,
  'store': Store,
  'circle-user-round': CircleUserRound,
  'log-in': LogIn,
  'circle-dollar-sign': CircleDollarSign,
  'languages': Languages,
  // Dibujos de Buscar (lupa con líneas, con check, con más, binoculares…): los mismos en todos los buscadores.
  ...ICONOS_BUSCAR_LUCIDE,
};

export function getLucideIcon(name: string | null | undefined, fallback: any): any {
  if (!name) return fallback;
  return ICON_MAP[name] ?? fallback;
}

/**
 * Íconos del botón principal (`header_cta_icon`, nombres de lucide en kebab-case como header_icons).
 * Los del encabezado más los de un botón de acción; incluye los 16 que ofrece el editor del ERP
 * (ICONOS_BOTON de pildoraLogica.ts). Va aparte de ICON_MAP para no cambiar qué pinta
 * getLucideIcon en los íconos del encabezado que ya existen. Un nombre fuera de la lista = sin ícono.
 */
const ICONOS_BOTON: Record<string, any> = {
  ...ICON_MAP,
  calendar: Calendar,
  'calendar-days': CalendarDays,
  'calendar-check': CalendarCheck,
  'calendar-clock': CalendarClock,
  clock: Clock,
  phone: Phone,
  mail: Mail,
  'message-circle': MessageCircle,
  whatsapp: MessageCircle,
  'map-pin': MapPin,
  'arrow-right': ArrowRight,
  'arrow-up-right': ArrowUpRight,
  'chevron-right': FlechaDerecha,
  utensils: Utensils,
  'utensils-crossed': UtensilsCrossed,
  coffee: Coffee,
  star: Star,
  heart: Heart,
  sparkles: Sparkles,
  ticket: Ticket,
  send: Send,
  truck: Truck,
  tag: Tag,
  percent: Percent,
  'bed-double': BedDouble,
  dumbbell: Dumbbell,
  car: Car,
  plus: Plus,
};

export function iconoBotonPrincipal(nombre: string | null | undefined): any | null {
  if (!nombre) return null;
  return ICONOS_BOTON[nombre] ?? null;
}

export function pageToNavItem(page: WebsitePageWithChildren): NavItem {
  return {
    name: page.title,
    href: hrefDeSlug(page.slug),
    children: page.children.length > 0 ? page.children.map(pageToNavItem) : undefined,
    icon: page.menu_icon,
    badge: page.menu_badge,
    ...((page as { menu_adicional?: unknown }).menu_adicional === true ? { conEnlace: true } : {}),
  };
}

export function buildNavItems(navTree: WebsitePageWithChildren[]): NavItem[] {
  return navTree.map(pageToNavItem);
}

// ============================================================
// SHARED COMPONENTS
// ============================================================

// Helper: genera el style inline para la opacidad del header
// Soporta dark mode via variables CSS aplicadas con clases Tailwind.
// Si header_bg_color está configurado, usa ese color (con opacidad) en ambos modos;
// si no, usa blanco (light) / gray-900 (dark) con opacidad via CSS vars.
/** «Texto y enlaces» del panel. Vacío = el encabezado sigue calculando el texto desde el fondo. */
export function colorTextoEncabezadoGuardado(settings: HeaderVariantProps['settings'] | undefined): string {
  const valor = settings?.header_text_color
  if (typeof valor !== 'string') return ''
  const color = valor.trim()
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : ''
}

/** Pone `--header-fg` y el color del texto para que `text-current` lo herede dentro de la barra. */
function conColorDeTexto(
  settings: HeaderVariantProps['settings'] | undefined,
  base: React.CSSProperties,
): React.CSSProperties {
  const color = colorTextoEncabezadoGuardado(settings)
  if (!color) return base
  return { ...base, ['--header-fg' as string]: color, color: 'var(--header-fg)' }
}

export function headerBgStyle(settings: HeaderVariantProps['settings'] | undefined): React.CSSProperties {
  const opacity = settings?.header_opacity ?? 95;
  const bgColor = settings?.header_bg_color ?? null;
  if (bgColor) {
    // Color personalizado: aplica opacidad sobre el color configurado en ambos modos
    const normalized = bgColor.replace('#', '');
    if (normalized.length === 6) {
      const r = parseInt(normalized.slice(0, 2), 16);
      const g = parseInt(normalized.slice(2, 4), 16);
      const b = parseInt(normalized.slice(4, 6), 16);
      return conColorDeTexto(settings, {
        backgroundColor: `rgba(${r}, ${g}, ${b}, ${opacity / 100})`,
      });
    }
  }
  // Sin color personalizado: usar variables CSS para que Tailwind dark: funcione
  return conColorDeTexto(settings, {
    ['--header-bg-light' as string]: `rgba(255, 255, 255, ${opacity / 100})`,
    ['--header-bg-dark' as string]: `rgba(17, 24, 39, ${opacity / 100})`,
  });
}

// Helper: style del topbar (usa topbar_bg_color o hereda del header)
export function topbarBgStyle(settings: HeaderVariantProps['settings'] | undefined): React.CSSProperties {
  const bgColor = settings?.topbar_bg_color ?? settings?.header_bg_color ?? null;
  if (bgColor) {
    return conColorDeTexto(settings, { backgroundColor: bgColor });
  }
  // Sin color configurado: herencia del header via variables CSS
  const opacity = settings?.header_opacity ?? 95;
  return conColorDeTexto(settings, {
    ['--header-bg-light' as string]: `rgba(255, 255, 255, ${opacity / 100})`,
    ['--header-bg-dark' as string]: `rgba(17, 24, 39, ${opacity / 100})`,
  });
}

// Helper: style de la barra de menú inferior (nav row)
export function navBgStyle(settings: HeaderVariantProps['settings'] | undefined): React.CSSProperties {
  const bgColor = settings?.nav_bg_color ?? settings?.header_bg_color ?? null;
  if (bgColor) {
    return conColorDeTexto(settings, { backgroundColor: bgColor });
  }
  // Sin color personalizado: variables CSS para dark/light
  const opacity = settings?.header_opacity ?? 95;
  return conColorDeTexto(settings, {
    ['--header-bg-light' as string]: `rgba(255, 255, 255, ${opacity / 100})`,
    ['--header-bg-dark' as string]: `rgba(17, 24, 39, ${opacity / 100})`
  });
}

// Helper: color de texto automático según luminancia del fondo
export function headerTextColor(settings: HeaderVariantProps['settings'] | undefined): string {
  const fijo = colorTextoEncabezadoGuardado(settings)
  if (fijo) return fijo
  const bgColor = settings?.header_bg_color ?? null;
  if (!bgColor) return ''; // vacío = hereda de Tailwind (gray-700/300)
  const normalized = bgColor.replace('#', '');
  if (normalized.length !== 6) return '';
  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.5 ? '#111827' : '#ffffff';
}

/**
 * Variables del `<header>`: `--header-hover` y `--header-divider`.
 * Con fondo propio salen del color (o del lavado según su luminancia). Sin fondo,
 * no se fijan y el CSS claro/oscuro pone el default.
 */
export function variablesEncabezado(
  settings: HeaderVariantProps['settings'] | undefined,
  tema?: TemaMenuMovil,
): React.CSSProperties {
  const hover = colorHoverEfectivo(settings?.header_hover_color, settings?.header_bg_color)
  const divisor = colorDivisorEfectivo(settings?.header_divider_color, settings?.header_bg_color)
  const vars: React.CSSProperties & Record<string, string> = {}
  if (hover) vars['--header-hover'] = hover
  if (divisor) vars['--header-divider'] = divisor
  // El color va en el <header>, no en la fila: el estado transparente pisa el `> div`
  // y los íconos con `text-current` heredan aquí también en el celular.
  const color = headerTextColor(settings)
  if (color) {
    vars['--header-fg'] = color
    vars.color = 'var(--header-fg)'
  }
  // «Círculo acento»: fondo propio (B4) y color del ícono propio o automático sobre ese fondo (B1).
  const fondoCirculo = colorGuardado(settings?.header_icons_circle_bg)
  const iconoCirculo = colorGuardado(settings?.header_icons_circle_fg)
  if (fondoCirculo) vars['--hdr-circle-bg'] = fondoCirculo
  if (iconoCirculo || fondoCirculo) vars['--hdr-circle-fg'] = iconoCirculo ?? iconoSobreFondo(fondoCirculo)
  // «Fijo al bajar» (header_sticky). Sin clave o `true` = sticky, lo de siempre. `false` deja el
  // encabezado en el flujo; el transparente sobre la portada no se toca (necesita ir pegado arriba).
  const noFijo = (settings as Record<string, unknown> | undefined)?.header_sticky === false
    && !headerSobreHero(settings as Parameters<typeof headerSobreHero>[0])
  return { ...vars, ...variablesMenuMovil(settings, tema), ...(noFijo ? { position: 'relative' as const } : {}) }
}

/**
 * «Fijo al desplazar» del celular (apartado Celular). Fuente única: `mobile_sticky_header`
 * booleano manda; `null`/ausente = sigue «Fijo al bajar» de computador (lo de hoy, sin estilo
 * extra). El `layout.sticky` viejo del encabezado configurable sigue leyéndose si existía.
 */
export function posicionMovil(settings: unknown): { position?: 'sticky' | 'relative' } {
  const s = (settings ?? {}) as Record<string, unknown>
  if (headerSobreHero(s as Parameters<typeof headerSobreHero>[0])) return {}
  const propio = typeof s.mobile_sticky_header === 'boolean' ? s.mobile_sticky_header : null
  const layout = (s.mobile_header as { layout?: { sticky?: unknown } } | null | undefined)?.layout
  const viejo = typeof layout?.sticky === 'boolean' ? layout.sticky : null
  const valor = propio ?? viejo
  if (valor === null) return {}
  return { position: valor ? 'sticky' : 'relative' }
}

/**
 * Opciones sueltas del celular que pintan también los 4 encabezados de plantilla (drawer,
 * pantalla completa, hoja inferior, pestañas). Una opción nunca cambia de encabezado: el
 * encabezado lo decide solo el estilo del menú (QA 28-oct, mismo caso que el orden en P2).
 * Sin claves, todo da lo de hoy.
 */
export function movilPlantilla(settings: unknown) {
  const s = (settings ?? {}) as Record<string, unknown>
  const p = leerPresentacionMovil(s)
  const L = p?.layout
  const I = p?.iconos
  const crudo = (s.mobile_header as { icons?: Record<string, unknown> } | null | undefined)?.icons
  const base = Math.max(36, Math.round((Number(s.logo_height) || 48) * 0.85))
  const altoLogo = L?.logoSize ?? base
  const colorPropio = I?.color && !colorHexValido(s.header_mobile_icon_color) ? I.color : null
  return {
    altoLogo,
    altoFila: L?.headerHeight ?? Math.max(56, altoLogo + 16),
    verMenu: I?.showMenu !== false,
    verBuscar: I?.showSearch !== false,
    verCarrito: I?.showCart !== false,
    /**
     * Cuenta en el celular: la misma que en computador (`show_header_auth`, que HeaderActions ya
     * respeta). Solo la quita un `mobile_header.icons.show_account: false` explícito. Antes salía
     * solo con `show_account: true`, y las tiendas con «Cuenta» activa no la veían en el celular.
     */
    verCuenta: crudo?.show_account !== false,
    glifo: I?.menu ?? 'lines3',
    claseBorde: I?.style === 'border' ? ' rounded-full border border-current' : '',
    estilo: (colorPropio ? { ['--hdr-mobile-icon']: colorPropio } : {}) as React.CSSProperties,
  }
}

/** Glifo del botón del menú (`mobile_header.icons.menu`). Tres líneas = el de siempre. */
export function GlifoMenu({ glifo, className = 'h-6 w-6' }: { glifo: string; className?: string }) {
  if (glifo === 'text') return <span className="text-sm font-semibold">Menú</span>
  if (glifo === 'dots') return <MoreHorizontal className={className} />
  if (glifo === 'grid') return <LayoutGrid className={className} />
  if (glifo === 'lines2') return <Minus className={className} />
  return <MenuIcon className={className} />
}

/**
 * Transparente sobre la portada en el celular: la misma opción de computador («Sobre portada»);
 * un `layout.transparent_hero` guardado en el celular se sigue respetando. Deja de serlo al bajar.
 */
export function useTransparenteMovil(settings: unknown): React.CSSProperties {
  const s = (settings ?? {}) as Record<string, unknown>
  const L = leerPresentacionMovil(s)?.layout
  const activo = headerSobreHero(s as Parameters<typeof headerSobreHero>[0]) || L?.transparentHero === true
  const [bajo, setBajo] = useState(false)
  useEffect(() => {
    if (!activo || typeof window === 'undefined') return
    const f = () => setBajo(window.scrollY > 24)
    f()
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [activo])
  if (!activo || bajo) return {}
  return { ['--header-bg-light' as string]: 'transparent', ['--header-bg-dark' as string]: 'transparent' } as React.CSSProperties
}

/**
 * Encabezado de celular en píldora (composición `pill`, píldora arriba; Figma P5 b): atributos y
 * variables del <header> que leen las reglas `header[data-pildora-movil]` de app/globals.css.
 * `data-pildora-movil="portada"` cuando el encabezado va sobre la portada (al bajar, la barra sigue
 * sin fondo y la píldora toma el del tema, como en el computador). Sin la píldora: `{}`.
 */
export function atributosPildoraMovil(settings: unknown, activo: boolean | undefined): Record<string, string> {
  if (!activo) return {};
  const a = settings as Record<string, unknown> | null | undefined;
  const al = atributoAlBajar(a);
  return {
    'data-pildora-movil': headerSobreHero(a as Parameters<typeof headerSobreHero>[0]) ? 'portada' : '',
    'data-pildora-estilo': estiloPildora(a),
    ...(al ? { 'data-pildora-al-bajar': al } : {}),
  };
}

export function variablesPildoraMovil(settings: unknown, activo: boolean | undefined): React.CSSProperties {
  return activo ? (variablesPildora(settings as Record<string, unknown> | null | undefined) as React.CSSProperties) : {};
}

/** Botón «Menú» en píldora (versalitas): abre el mismo menú del celular. Colores en app/globals.css. */
export const CLASE_BOTON_MENU_PILDORA = 'inline-flex h-9 flex-shrink-0 items-center rounded-full border px-3.5 font-medium transition-colors';

/** Tema que el menú móvil usa para mezclar la opacidad y el contraste de los botones. */
export function useTemaMenuMovil(primario?: string): TemaMenuMovil {
  const { fondoTema, fondoTemaOscuro } = useEncabezadoPie()
  return { fondo: fondoTema, oscuro: fondoTemaOscuro, primario: primario ?? null }
}

/**
 * Panel del menú (cajón, hoja, pantalla, pestañas): el fondo del encabezado, o el del menú
 * si está fijado, y el color que resuelve `variablesMenuMovil`.
 */
export function estiloPanelMenu(
  settings: HeaderVariantProps['settings'] | undefined,
  tema?: TemaMenuMovil,
  lado?: 'bottom' | 'top',
): React.CSSProperties {
  const base = estiloBarraEncabezado(settings, lado)
  const menuBg = colorHexValido(settings?.mobile_menu_bg_color)
  return {
    ...base,
    ...variablesMenuMovil(settings, tema),
    ...(menuBg ? { backgroundColor: menuBg } : {}),
    color: 'var(--mm-fg)',
  }
}

export { atributosMenuMovil }

export const ESTILO_BOTON_ENTRAR: React.CSSProperties = {
  backgroundColor: 'var(--mm-login-bg)',
  color: 'var(--mm-login-text)',
}
export const ESTILO_BOTON_REGISTRO: React.CSSProperties = {
  borderColor: 'var(--mm-register-border)',
  color: 'var(--mm-register-text)',
}
export const ESTILO_BOTON_SALIR: React.CSSProperties = {
  color: 'var(--mm-logout)',
  borderColor: 'var(--mm-logout-border)',
}

/** `false` quita el borde. Cualquier otro valor (incluido ausente) lo deja. */
export function estiloDivisor(
  settings: HeaderVariantProps['settings'] | undefined,
  lado: 'bottom' | 'top',
): React.CSSProperties {
  if (!divisorEncendido(settings?.header_divider)) {
    return lado === 'bottom' ? { borderBottomWidth: 0 } : { borderTopWidth: 0 }
  }
  const borde = '1px solid var(--header-divider, rgba(0,0,0,0.08))'
  return lado === 'bottom' ? { borderBottom: borde } : { borderTop: borde }
}

/** Misma clase de fondo que el computador: el color lo pone `headerBgStyle`. */
export const CLASE_FONDO_ENCABEZADO = 'bg-[var(--header-bg-light)] dark:bg-[var(--header-bg-dark)]'

/**
 * Fondo de la barra y de los paneles del celular, con el color de texto del encabezado.
 * `lado` añade o quita el divisor.
 */
export function estiloBarraEncabezado(
  settings: HeaderVariantProps['settings'] | undefined,
  lado?: 'bottom' | 'top',
): React.CSSProperties {
  const base = headerBgStyle(settings)
  const color = headerTextColor(settings)
  const conColor: React.CSSProperties = color && !base.color ? { ...base, color } : base
  if (!lado) return conColor
  return { ...conColor, ...estiloDivisor(settings, lado) }
}

/** Marca el panel para que el texto gris fijo herede el color del encabezado. */
export function marcaFondoEncabezado(
  settings: HeaderVariantProps['settings'] | undefined,
): { 'data-fondo-encabezado'?: '' } {
  return headerTextColor(settings) ? { 'data-fondo-encabezado': '' } : {}
}

// Helper: color de texto del topbar
export function topbarTextColor(settings: HeaderVariantProps['settings'] | undefined): string {
  const fijo = colorTextoEncabezadoGuardado(settings)
  if (fijo) return fijo
  const bgColor = settings?.topbar_bg_color ?? settings?.header_bg_color ?? null;
  if (!bgColor) return '';
  const normalized = bgColor.replace('#', '');
  if (normalized.length !== 6) return '';
  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.5 ? '#111827' : '#ffffff';
}

// Helper: color de texto de la barra de menú
export function navTextColor(settings: HeaderVariantProps['settings'] | undefined): string {
  const fijo = colorTextoEncabezadoGuardado(settings)
  if (fijo) return fijo
  const bgColor = settings?.nav_bg_color ?? settings?.header_bg_color ?? null;
  if (!bgColor) return '';
  const normalized = bgColor.replace('#', '');
  if (normalized.length !== 6) return '';
  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.5 ? '#111827' : '#ffffff';
}

// Helper: color de acento efectivo (accent_color o primaryColor como fallback)
export function accentColor(settings: HeaderVariantProps['settings'] | undefined, primaryColor: string): string {
  return settings?.accent_color || primaryColor;
}

export function HeaderLogo({
  organization,
  primaryColor,
  height = 48,
  fondoOscuro = false,
}: {
  organization: OrganizationWithDetails;
  primaryColor: string;
  height?: number;
  /** Encabezado transparente sobre la portada: usa el logo claro si existe. */
  fondoOscuro?: boolean;
}) {
  // Sitio de una sede por prefijo de ruta: el logo lleva a la portada de la sede.
  const { ruta } = useRutaSitio();
  const inicio = ruta('/');
  // Sitio V2 con tema (láminas de Figma): monograma con las iniciales de las palabras («TM»), el
  // redondeo del tema, el nombre con la fuente de títulos y visible también en el celular.
  // Legacy (sin tema): exactamente como siempre.
  const temaColores = useTemaColores();
  const logoSrc = logoSegunFondo(
    organization.logo_url,
    organization.logo_oscuro_url,
    organization.logo_fondo_claro_url,
    fondoOscuro || encabezadoUsaLogoClaro(organization.website_settings?.header_bg_color, false),
  );
  if (logoSrc) {
    return (
      <Link href={inicio} className="flex-shrink-0 flex items-center space-x-3" data-logo-encabezado="">
        <Image
          src={logoSrc}
          alt={organization.name}
          width={height * 3}
          height={height}
          className="w-auto object-contain"
          style={{ height: `calc(${height}px * var(--encoger-y, 1))` }}
          priority
        />
      </Link>
    );
  }

  const logoSize = Math.max(40, Math.min(56, height * 0.8));

  if (temaColores) {
    // El nombre sigue al texto del encabezado: sobre la portada (transparente) en blanco y, con
    // «Texto y enlaces» guardado, ese color (Contraste: negro con texto blanco; antes el nombre
    // quedaba gris oscuro sobre negro). Sin ninguno de los dos, la clase de siempre.
    const colorNombre = fondoOscuro ? null : colorTextoEncabezadoGuardado(organization.website_settings as HeaderVariantProps['settings']) || null
    const iniciales = organization.name.split(/\s+/).filter(Boolean).map((p) => p[0]).join('').slice(0, 2).toUpperCase()
      || organization.name.substring(0, 2).toUpperCase();
    const lado = Math.round(logoSize * 0.85);
    return (
      <Link href={inicio} className="flex-shrink-0 flex items-center gap-2.5" data-logo-tema="" data-logo-encabezado="">
        <div
          className="flex items-center justify-center font-semibold"
          style={{
            backgroundColor: primaryColor,
            color: textoSobreAcentoSiHex(primaryColor) ?? '#ffffff',
            width: `calc(${lado}px * var(--encoger-y, 1))`,
            height: `calc(${lado}px * var(--encoger-y, 1))`,
            borderRadius: 'min(var(--radio-sitio, 8px), 8px)',
            fontFamily: 'var(--font-heading)',
            fontSize: `calc(${Math.round(lado * 0.4)}px * var(--encoger-y, 1))`,
          }}
        >
          {iniciales}
        </div>
        <span
          className={`text-xl sm:text-2xl font-medium ${fondoOscuro ? 'text-white' : 'text-gray-900 dark:text-white'}`}
          style={{ fontFamily: 'var(--font-heading)', ...(colorNombre ? { color: colorNombre } : {}) }}
        >
          {organization.name}
        </span>
      </Link>
    );
  }

  return (
    <Link href={inicio} className="flex-shrink-0 flex items-center space-x-3" data-logo-encabezado="">
      <div
        className="rounded-xl flex items-center justify-center text-white font-bold text-lg"
        style={{ backgroundColor: primaryColor, width: `calc(${logoSize}px * var(--encoger-y, 1))`, height: `calc(${logoSize}px * var(--encoger-y, 1))` }}
      >
        {organization.name.substring(0, 2).toUpperCase()}
      </div>
      <span className="text-xl font-bold text-gray-900 dark:text-white hidden sm:block">
        {organization.name}
      </span>
    </Link>
  );
}

export function HeaderActions({
  settings,
  showCart,
  onCartClick,
  searchStyle,
  organizationId,
  primaryColor,
  showSearchIcon = true,
  organizationSubdomain,
  isMobile = false,
  hideCurrency = false,
  hideAuth = false,
  mostrarCuentaMovil = false,
  branchId,
}: {
  settings: HeaderVariantProps['settings'];
  showCart?: boolean;
  onCartClick?: () => void;
  searchStyle?: string;
  organizationId: number;
  primaryColor: string;
  showSearchIcon?: boolean;
  organizationSubdomain?: string;
  isMobile?: boolean;
  hideCurrency?: boolean;
  hideAuth?: boolean;
  /** Celular: muestra la cuenta (barra configurable con «Cuenta» activa). Default: oculta, como antes. */
  mostrarCuentaMovil?: boolean;
  branchId?: number | null;
}) {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  // Nombre del cliente con sesión («Hola, Ana» en el ícono de cuenta): sale de la misma sesión,
  // de `user_metadata.first_name` que guarda el registro. Sin consulta adicional.
  const [nombreCliente, setNombreCliente] = useState<string | null>(null);
  // header_show_currency (panel «Encabezado»): `false` quita la moneda; default, como siempre.
  const { opciones: opcionesShell } = useEncabezadoPie();
  // «No repetir arriba» del menú inferior (Figma 2843:70716, opcional y apagado por defecto).
  const { prefijo: prefijoRuta } = useRutaSitio();
  const rutaActual = usePathname() ?? '/';

  useEffect(() => {
    const supabase = createClient();
    const fijar = (session: { user?: { user_metadata?: Record<string, unknown> } } | null) => {
      setIsLoggedIn(!!session);
      const meta = session?.user?.user_metadata ?? {};
      setNombreCliente(typeof meta.first_name === 'string' ? meta.first_name : typeof meta.full_name === 'string' ? meta.full_name : null);
    };
    supabase.auth.getSession().then(({ data: { session } }) => {
      fijar(session);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      fijar(session);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Defaults: true (igual que el header original)
  const showHeaderCart = settings?.show_header_cart !== false && showCart;
  const showHeaderAuth = settings?.show_header_auth !== false;
  // La barra del celular usa el mismo fondo que el computador, así que el texto también hereda.
  const heredarColor = Boolean(headerTextColor(settings));
  const claseIcono = isMobile
    ? 'text-[var(--hdr-mobile-icon)]'
    : heredarColor ? 'text-current' : 'text-gray-700 dark:text-gray-300';
  const cartBehavior: 'drawer' | 'redirect' = (settings as any)?.cart_click_behavior === 'redirect' ? 'redirect' : 'drawer';

  // Fase 12B: Iconos personalizables. El estilo (contorno/relleno, bolsa/carrito, círculo)
  // vive en el documento: header_icons_weight, header_cart_glyph, header_icons_circle.
  const estiloIconos = estiloIconosEncabezado({
    header_icons_weight: settings?.header_icons_weight,
    header_cart_glyph: settings?.header_cart_glyph,
    header_icons_circle: settings?.header_icons_circle,
  });
  const trazo = propsTrazoIcono(estiloIconos.relleno);
  // Dibujo del catálogo nuevo y «Estilo de los íconos» (Figma 2852:70951): `iconoCabecera`
  // devuelve el mismo componente de hoy si el sitio no eligió nada nuevo.
  const CLAVE_GLIFO = { search: 'buscar', cart: 'carrito', account: 'cuenta', currency: 'moneda' } as const;
  const iconoDe = (accion: 'search' | 'cart' | 'account' | 'currency', respaldo: typeof ShoppingBag) => {
    const nombre = resolverIconoEncabezado(accion, settings).nombre;
    return iconoCabecera(getLucideIcon(nombre, respaldo), CLAVE_GLIFO[accion], nombre, settings);
  };
  const CartIconComp = iconoDe('cart', ShoppingBag);
  const AuthIconComp = iconoDe('account', User);
  const SearchIconComp = iconoDe('search', Search);
  const HeartComp = iconoCabecera(Heart, 'favoritos', 'heart', settings);

  // Cabecera de la tienda (Figma 2747:57859, `header_iconos` / `header_moneda`). Sin opciones
  // nuevas `presentar` devuelve null y cada ícono sigue exactamente por el camino de hoy.
  const ajustesCabecera = settings as unknown as Record<string, unknown> | null;
  const opIconos = opcionesIconos(ajustesCabecera);
  const opMoneda = opcionesMoneda(ajustesCabecera);
  // Cada ícono con su forma propia (`header_iconos.por_icono`, Figma 2831:68544) o la general.
  // La cuenta con sesión dice «Hola, {nombre}» (`header_cuenta.textoSesion`); sin nombre, el texto
  // sin sesión. Solo se ve en los estilos con texto (presentacionIcono decide si hay texto).
  const opCuenta = opcionesCuenta(ajustesCabecera);
  const textoDe = (clave: IconoConTexto, codigo?: string): string =>
    clave === 'cuenta' && isLoggedIn ? textoCuentaConSesion(opCuenta.textoSesion, nombreCliente, textoIcono(opIconos, 'cuenta')) : textoIcono(opIconos, clave, codigo);
  const presentar = (clave: IconoConTexto, codigo?: string): PresentacionIcono | null =>
    opIconos.configurado ? presentacionIcono(opIconos, textoDe(clave, codigo), isMobile, estiloIconosHeredado(ajustesCabecera), clave) : null;
  // Iniciar sesión (Figma 2834:68670): con «Página» (sin valor) el ícono sigue siendo el enlace.
  const modoCuenta = opCuenta.modo;
  // «Ayuda por WhatsApp» del menú del avatar: el número del sitio (sin número no sale la fila).
  const whatsappSitio = typeof settings?.whatsapp_number === 'string' ? settings.whatsapp_number : null;
  const presCuenta = presentar('cuenta');
  const presFavoritos = presentar('favoritos');
  /** Clase del enlace en los estilos nuevos (sin el `p-2`) con el color de la barra. */
  const claseEnlaceNuevo = (estilo: PresentacionIcono['estilo']) =>
    `${claseEnvoltorio(estilo)}${estilo === 'relleno' ? '' : ` ${claseColorIcono(isMobile ? claseIcono : undefined, heredarColor)}`}`;
  const iconoNuevo = (Icono: typeof User, pres: PresentacionIcono) => (
    <AccionCabecera
      estilo={pres.estilo}
      texto={pres.texto}
      primaryColor={primaryColor}
      icono={<Icono className="shrink-0 text-current" {...trazo} style={estiloGlifo(pres, pres.px ? undefined : { width: 20, height: 20 })} />}
    />
  );

  // Orden de los íconos (Figma 3261:99475): computador = `actions_order` (lo de siempre); celular =
  // `header_iconos.ordenCelular` o, sin él, el del computador. Sin repetidos ni valores raros, y los
  // que falten en su lugar de siempre (Favoritos justo antes del carrito, como antes).
  const ordenFinal = ordenAccionesPantalla(ajustesCabecera, isMobile);

  // Construir elementos de acción según el orden.
  // Sin contenedor, el círculo de acento y las clases de hoy.
  const leido = leerConstructor(settings)
  const cromoOverlay = leido?.buscador
  // Caja de los íconos de Encabezado; sin ella, la del Constructor (lectura retrocompatible).
  const contenedor = cajaIconosEncabezado(settings)
  // Círculo acento sin caja del constructor: el color del ícono lo pone el círculo, no la barra móvil.
  const circuloSimple = !contenedor && estiloIconos.circulo
  // «Solo ícono» o «Círculo» propios de un ícono (o los de «En el celular») pisan la caja y el
  // círculo del sitio; sin forma propia, `formaSimpleIcono` devuelve lo de hoy.
  const formaDe = (pres: PresentacionIcono | null) => formaSimpleIcono(pres, contenedor, estiloIconos.circulo)
  const claseConCirculo = (circulo: boolean, tam: 'h-5 w-5' | 'h-6 w-6') => (circulo ? `${tam} text-current` : isMobile ? `${tam} text-[var(--hdr-mobile-icon)]` : undefined)
  // Buscar no tiene texto: solo su forma propia «Solo ícono» o «Círculo» (Figma A2, tarjeta Buscar).
  const formaBuscar = opIconos.porIcono.buscar
  const presBuscar: Pick<PresentacionIcono, 'estilo' | 'formaPropia'> | null =
    formaBuscar === 'icono' || formaBuscar === 'circulo' ? { estilo: formaBuscar, formaPropia: true } : null
  const cajaBuscar = presBuscar ? formaSimpleIcono(presBuscar, contenedor, estiloIconos.circulo) : null
  const presCarrito = presentar('carrito')
  const cajaCarrito = formaDe(presCarrito)
  const cajaCuenta = formaDe(presCuenta)
  const cajaFavoritos = formaDe(presFavoritos)
  const coloresCaja = {
    primary: primaryColor,
    accent: settings?.accent_color || primaryColor,
    secondary: settings?.secondary_color || '#1E40AF',
  }
  const iconoCuenta = (Icono: typeof User, sesion: boolean) => cajaCuenta.contenedor ? (
    <ContenedorIcono base={cajaCuenta.contenedor} clave="account" colores={coloresCaja}>
      <Icono style={presCuenta ? estiloGlifo(presCuenta, trazoContenedor(cajaCuenta.contenedor, 'account', estiloIconos.relleno)) : trazoContenedor(cajaCuenta.contenedor, 'account', estiloIconos.relleno)} />
    </ContenedorIcono>
  ) : (
    <IconoConCirculo circulo={cajaCuenta.circulo} primaryColor={primaryColor}>
      <Icono
        className={cajaCuenta.circulo || heredarColor ? 'h-6 w-6 text-current' : `h-6 w-6 ${claseIcono}`}
        style={
          presCuenta
            ? estiloGlifo(presCuenta, sesion && !heredarColor && !cajaCuenta.circulo ? { color: primaryColor } : undefined)
            : sesion && !heredarColor && !cajaCuenta.circulo ? { color: primaryColor } : undefined
        }
        {...trazo}
      />
    </IconoConCirculo>
  )
  // Favoritos (solo si el sitio lo prendió y la tienda vende productos). Al tocarlo, el panel
  // lateral o /favoritos según Encabezado › Favoritos (Figma 2772:62317), con contador.
  const iconoFavoritos = presFavoritos && estiloPropio(presFavoritos.estilo) ? iconoNuevo(HeartComp, presFavoritos) : cajaFavoritos.contenedor ? (
    <ContenedorIcono base={cajaFavoritos.contenedor} clave="favorites" colores={coloresCaja}>
      <HeartComp style={presFavoritos ? estiloGlifo(presFavoritos, trazoContenedor(cajaFavoritos.contenedor, 'favorites', estiloIconos.relleno)) : trazoContenedor(cajaFavoritos.contenedor, 'favorites', estiloIconos.relleno)} />
    </ContenedorIcono>
  ) : (
    <IconoConCirculo circulo={cajaFavoritos.circulo} primaryColor={primaryColor}>
      <HeartComp className={cajaFavoritos.circulo || heredarColor ? 'h-6 w-6 text-current' : `h-6 w-6 ${claseIcono}`} style={presFavoritos ? estiloGlifo(presFavoritos) : undefined} {...trazo} />
    </IconoConCirculo>
  )
  const actionElements: Record<string, React.ReactNode | null> = {
    search: cromoOverlay?.tipo === 'icon_overlay' ? (
      <BuscadorCromo key="search" presentacion={cromoOverlay} primaryColor={primaryColor} contenedor={contenedor} colores={coloresCaja} icono={SearchIconComp} />
    ) : showSearchIcon && searchStyle === 'icon' ? (
      cajaBuscar ? (
        <ProductSearch key="search" primaryColor={primaryColor} icon={SearchIconComp} heredarColor={heredarColor} contenedor={cajaBuscar.contenedor} colores={coloresCaja} circulo={cajaBuscar.circulo} claseIcono={claseConCirculo(cajaBuscar.circulo, 'h-5 w-5')} />
      ) : (
        <ProductSearch key="search" primaryColor={primaryColor} icon={SearchIconComp} heredarColor={heredarColor} contenedor={contenedor} colores={coloresCaja} circulo={circuloSimple} claseIcono={circuloSimple ? 'h-5 w-5 text-current' : isMobile ? 'h-5 w-5 text-[var(--hdr-mobile-icon)]' : undefined} />
      )
    ) : null,
    // Moneda: una sola pieza con la cabecera del checkout (MonedaEncabezado, extraída tal cual).
    currency: !hideCurrency && opcionesShell.moneda && (!isMobile || opMoneda.movil === 'barra') ? (
      <MonedaEncabezado key="currency" settings={settings} primaryColor={primaryColor} isMobile={isMobile} />
    ) : null,
    favorites: !isMobile && showCart && opIconos.favoritos ? (
      <AccesoFavoritosCabecera
        key="favorites"
        ariaLabel={presFavoritos?.texto ? undefined : textoIcono(opIconos, 'favoritos')}
        primaryColor={primaryColor}
        className={presFavoritos && estiloPropio(presFavoritos.estilo) ? claseEnlaceNuevo(presFavoritos.estilo) : 'p-2 rounded-full hover:bg-[var(--header-hover)] transition-colors'}
      >
        {iconoFavoritos}
      </AccesoFavoritosCabecera>
    ) : null,
    cart: showHeaderCart ? (
      <CartIndicator
        key="cart"
        primaryColor={primaryColor}
        cartBehavior={cartBehavior}
        onClick={onCartClick}
        organizationSubdomain={organizationSubdomain || ''}
        icon={CartIconComp}
        branchId={branchId}
        heredarColor={heredarColor}
        relleno={estiloIconos.relleno}
        circulo={cajaCarrito.circulo}
        contenedor={cajaCarrito.contenedor}
        colores={coloresCaja}
        claseIcono={presCarrito?.formaPropia ? claseConCirculo(cajaCarrito.circulo, 'h-6 w-6') : circuloSimple ? 'h-6 w-6 text-current' : isMobile ? 'h-6 w-6 text-[var(--hdr-mobile-icon)]' : undefined}
        presentacion={presCarrito}
      />
    ) : null,
    auth: (!isMobile || mostrarCuentaMovil) && showHeaderAuth && !hideAuth ? (
      presCuenta && estiloPropio(presCuenta.estilo) ? (
        <EnlaceCuenta key="auth" modo={modoCuenta} sesion={isLoggedIn} primaryColor={primaryColor} whatsapp={whatsappSitio} href={isLoggedIn ? '/mi-cuenta' : '/auth'} className={claseEnlaceNuevo(presCuenta.estilo)} title={isLoggedIn ? 'Mi Cuenta' : undefined} ariaLabel={presCuenta.texto ? undefined : 'Mi cuenta'}>
          {isLoggedIn ? (
            // Con sesión el avatar reemplaza solo el glifo; el texto «Hola, …» se conserva.
            <AccionCabecera estilo={presCuenta.estilo} texto={presCuenta.texto} primaryColor={primaryColor} icono={<AvatarCabecera primaryColor={primaryColor} tam={presCuenta.estilo === 'texto' ? 24 : 28} />} />
          ) : iconoNuevo(AuthIconComp, presCuenta)}
        </EnlaceCuenta>
      ) : isLoggedIn ? (
        // Con sesión, solo el avatar de 32 px (ya es un círculo: sin círculo ni caja alrededor).
        <EnlaceCuenta key="auth" modo={modoCuenta} sesion primaryColor={primaryColor} whatsapp={whatsappSitio} href="/mi-cuenta" className="p-1 rounded-full hover:bg-[var(--header-hover)] transition-colors" title="Mi Cuenta">
          <AvatarCabecera primaryColor={primaryColor} />
        </EnlaceCuenta>
      ) : (
        <EnlaceCuenta key="auth" modo={modoCuenta} href="/auth" className="p-2 rounded-full hover:bg-[var(--header-hover)] transition-colors">
          {iconoCuenta(AuthIconComp, false)}
        </EnlaceCuenta>
      )
    ) : null,
  };

  // «No repetir arriba»: en el celular, lo que ya está en el menú inferior no sale aquí. Sin la
  // opción (por defecto) o en checkout, carrito y ficha, la cabecera no cambia.
  if (isMobile) {
    const repetidos = repetidosArriba(leerMenuInferior(settings), quitarPrefijo(rutaActual, prefijoRuta));
    if (repetidos.has('search')) actionElements.search = null;
    if (repetidos.has('cart')) actionElements.cart = null;
    if (repetidos.has('account')) actionElements.auth = null;
    if (repetidos.has('favorites')) actionElements.favorites = null;
  }

  // Celular con cuenta visible: un ícono más en la fila; menos separación para que logo, buscar,
  // carrito y menú no se aplasten. Sin cuenta en el celular, la separación de siempre.
  const filaApretada = isMobile && actionElements.auth != null;
  return (
    <div className={`flex items-center ${filaApretada ? 'gap-1' : 'space-x-4'} flex-shrink-0`} data-acciones-encabezado="">
      {ordenFinal.map((action) => actionElements[action]).filter(Boolean)}
    </div>
  );
}

export function HeaderCTA({
  text,
  href,
  primaryColor,
  settings,
}: {
  text: string;
  href?: string;
  primaryColor: string;
  settings?: HeaderVariantProps['settings'];
}) {
  const temaColores = useTemaColores();
  const { extras } = useEncabezadoPie();
  // Mayúsculas / efecto al pasar (plantillas de tienda): `{}` sin esas opciones.
  const marcaTema = useMarcaBotonTema();
  if (!text) return null;
  // Destinos especiales del contrato: `whatsapp` (número del sitio) y `maps` (Cómo llegar de la
  // sede). Sin ese dato el botón no se pinta. Cualquier otro enlace, igual que siempre.
  const especial = href === 'whatsapp' || href === 'maps';
  const resuelto = especial ? hrefBoton(href, extras.enlaces) : href || '#';
  if (!resuelto) return null;
  const linkHref = resuelto;
  const externo = especial && esEnlaceExterno(resuelto);

  // Fase 12C: Estilos personalizados del CTA desde settings
  const paddingX = settings?.cta_padding_x ?? 16;
  const paddingY = settings?.cta_padding_y ?? 8;
  const borderRadius = settings?.cta_border_radius ?? 8;
  const borderWidth = settings?.cta_border_width ?? 0;
  const borderColor = settings?.cta_border_color ?? 'transparent';
  const fullWidth = settings?.cta_full_width ?? false;
  const shadow = settings?.cta_shadow ?? 'none';
  const bgColor = settings?.cta_bg_color ?? primaryColor;
  // Sitio V2 con tema: negro o blanco según el contraste con el fondo del botón (misma regla que
  // el ERP, textoSobreAcento); con acentos claros (#C8A97E, #D4AF37…) el blanco no se leía.
  // Un cta_text_color elegido a mano sigue mandando; legacy, blanco como siempre.
  const textColor = settings?.cta_text_color
    ?? (temaColores ? textoSobreAcentoSiHex(bgColor) ?? '#ffffff' : '#ffffff');
  const marginTop = settings?.cta_margin_top ?? 0;
  const marginBottom = settings?.cta_margin_bottom ?? 0;

  const shadowMap: Record<string, string> = {
    none: 'none',
    sm: '0 1px 2px rgba(0,0,0,0.1)',
    md: '0 4px 6px rgba(0,0,0,0.15)',
    lg: '0 10px 15px rgba(0,0,0,0.2)',
  };

  const className = fullWidth
    ? 'flex items-center justify-center text-sm font-semibold transition-opacity hover:opacity-90'
    : 'hidden md:inline-flex items-center text-sm font-semibold transition-opacity hover:opacity-90';

  // Opciones del botón principal (header_cta_shape/size/width/height/style/icon/uppercase). Sin
  // ninguna (o solo el círculo de hoy) sigue abajo el botón de siempre, sin cambios.
  const opcionesNuevas = opcionesBoton(settings as Record<string, unknown> | null | undefined);
  if (botonConOpcionesNuevas(opcionesNuevas)) {
    return (
      <BotonPrincipalConOpciones
        o={opcionesNuevas}
        texto={text}
        href={linkHref}
        externo={externo}
        settings={settings}
        fondo={bgColor}
        textoColor={textColor}
        marcaTema={marcaTema}
        movil={false}
      />
    );
  }

  // «Forma del botón» (header_cta_shape, plantillas de tienda): `circle` = un círculo con el texto
  // dentro. Sin la clave (`pill`), el botón de siempre, con su padding y su radio.
  if (opcionesPlantillaTienda(settings as Record<string, unknown> | null | undefined).formaBotonEncabezado === 'circle') {
    // Ícono encima del texto (Figma 2224:46167): `header_cta_icon` si se eligió; si el botón lleva
    // a reservas, el calendario; si no, solo el texto.
    const iconoGuardado = (settings as Record<string, unknown> | null | undefined)?.header_cta_icon;
    // Un nombre que no está en ICONOS_BOTON = sin ícono (salvo el calendario si lleva a reservas).
    const IconoCirculo = (typeof iconoGuardado === 'string' ? iconoBotonPrincipal(iconoGuardado.trim().toLowerCase()) : null)
      ?? (/reserv/i.test(linkHref) ? CalendarDays : null);
    return (
      <Link
        href={linkHref}
        {...(externo ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        className="hidden md:inline-flex aspect-square h-[76px] w-[76px] flex-shrink-0 flex-col items-center justify-center gap-1 rounded-full px-2 text-center text-[9px] font-semibold uppercase leading-tight tracking-[0.12em] transition-opacity hover:opacity-90"
        data-boton-circular=""
        {...marcaTema}
        style={{
          backgroundColor: bgColor,
          color: textColor,
          borderWidth: `${borderWidth}px`,
          borderColor,
          borderStyle: 'solid',
          // Sin sombra elegida (o «ninguna», el valor por defecto), la del diseño (app/globals.css,
          // [data-boton-circular]).
          ...(settings?.cta_shadow && settings.cta_shadow !== 'none' ? { boxShadow: shadowMap[shadow] ?? 'none' } : {}),
        }}
      >
        {IconoCirculo && <IconoCirculo className="h-[18px] w-[18px]" aria-hidden />}
        {text}
      </Link>
    );
  }

  return (
    <Link
      href={linkHref}
      {...(externo ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={className}
      {...marcaTema}
      style={{
        backgroundColor: bgColor,
        color: textColor,
        padding: `${paddingY}px ${paddingX}px`,
        borderRadius: `${borderRadius}px`,
        borderWidth: `${borderWidth}px`,
        borderColor,
        borderStyle: 'solid',
        boxShadow: shadowMap[shadow] ?? 'none',
        marginTop: `${marginTop}px`,
        marginBottom: `${marginBottom}px`,
        ...(fullWidth ? { width: '100%' } : {}),
      }}
    >
      {text}
    </Link>
  );
}

/**
 * Botón principal en la barra del celular (láminas de Figma: «Tu marca · Reservar · ☰»). Solo en
 * sitios V2 con tema y con texto de botón; legacy, el celular sigue sin botón como siempre.
 */
export function HeaderCTAMovil({ settings, primaryColor, pildora = false }: { settings?: HeaderVariantProps['settings']; primaryColor: string; /** Encabezado de celular en píldora: botón de 36 px en píldora. */ pildora?: boolean }) {
  const temaColores = useTemaColores();
  const { extras } = useEncabezadoPie();
  const marcaTema = useMarcaBotonTema();
  const texto = settings?.header_cta_text ?? '';
  if (!temaColores || !texto) return null;
  const crudo = settings?.header_cta_url ?? '';
  const href = crudo === 'whatsapp' || crudo === 'maps' ? hrefBoton(crudo, extras.enlaces) : crudo || '#';
  if (!href) return null;
  const fondo = settings?.cta_bg_color ?? primaryColor;
  // Mismas opciones que el botón del computador, a la medida de la fila (36 px). En el encabezado
  // en píldora, sin forma (o con el círculo, que no cabe en la fila) va en píldora, como en Figma
  // P5. Sin opciones y fuera de la píldora, el botón de siempre.
  const o = opcionesBoton(settings as Record<string, unknown> | null | undefined);
  if (pildora || botonConOpcionesNuevas(o)) {
    const forma = o.forma === 'circle' || (o.forma === null && pildora) ? 'pill' : o.forma;
    return (
      <BotonPrincipalConOpciones
        o={{ ...o, forma }}
        texto={texto}
        href={href}
        externo={esEnlaceExterno(href)}
        settings={settings}
        fondo={fondo}
        textoColor={settings?.cta_text_color ?? textoSobreAcentoSiHex(fondo) ?? '#ffffff'}
        marcaTema={marcaTema}
        movil
      />
    );
  }
  return (
    <Link
      href={href}
      {...(esEnlaceExterno(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="md:hidden inline-flex items-center whitespace-nowrap px-3 py-1.5 text-[13px] font-medium"
      data-cta-movil=""
      {...marcaTema}
      style={{
        backgroundColor: fondo,
        color: settings?.cta_text_color ?? textoSobreAcentoSiHex(fondo) ?? '#ffffff',
        borderRadius: `${settings?.cta_border_radius ?? 6}px`,
      }}
    >
      {texto}
    </Link>
  );
}

const SOMBRAS_BOTON: Record<string, string> = {
  none: 'none',
  sm: '0 1px 2px rgba(0,0,0,0.1)',
  md: '0 4px 6px rgba(0,0,0,0.15)',
  lg: '0 10px 15px rgba(0,0,0,0.2)',
};

/**
 * Botón principal con las opciones del editor (Figma «Editor · Encabezado píldora…» P2/P3). Solo
 * se pinta cuando el sitio guardó alguna (`botonConOpcionesNuevas`) o en el encabezado de celular
 * en píldora; si no, HeaderCTA / HeaderCTAMovil pintan el botón de siempre.
 *
 * - Forma: `pill` radio total, `rounded` 12, `square` 0, `circle` el círculo con el ícono encima;
 *   sin forma, el radio de hoy (`cta_border_radius ?? 8`, o `--radio-boton` con el estilo `tema`).
 * - Tamaño: alto 36/44/50 (círculo 56/68/76) con relleno 14/18/22 (`cta_padding_x` manda);
 *   `header_cta_height` manda sobre el tamaño; `header_cta_width` fija el ancho (texto centrado).
 * - Estilo (`data-cta-estilo`): `solido`/`tema` con `cta_bg_color`; `contorno` borde de 1,5 px del
 *   color del botón; `vidrio` blanco 14 % con desenfoque sobre la portada y fondo del tema 85 % al
 *   bajar; `texto` sin fondo ni borde, subrayado al pasar. Lo que depende de la portada o del tema
 *   vive en app/globals.css. El `style` empieza siempre por `background-color`: así las reglas que
 *   ponen en blanco el texto del encabezado sobre la portada no le pisan el color al ícono.
 */
function BotonPrincipalConOpciones({
  o,
  texto,
  href,
  externo,
  settings,
  fondo,
  textoColor,
  marcaTema,
  movil,
  secundario = false,
}: {
  o: OpcionesBoton;
  texto: string;
  href: string;
  externo: boolean;
  settings?: HeaderVariantProps['settings'];
  fondo: string;
  textoColor: string;
  marcaTema: { 'data-boton-tema'?: '' };
  movil: boolean;
  /**
   * Segundo botón (header_cta2_*): sin estilo guardado va en contorno (su aspecto de hoy); sin
   * tamaño, el relleno de hoy del segundo (cta_padding_* menos 1 px por el borde) y, sin forma, su
   * radio de hoy (cta_border_radius ?? 8); el contorno y el texto toman el color del texto del
   * encabezado (`currentColor`, con las clases de color de hoy) en vez del color del principal;
   * sin la sombra, el ancho completo ni los márgenes del principal; el círculo no pone el
   * calendario por defecto. Lleva `data-boton-secundario`, como hoy.
   */
  secundario?: boolean;
}) {
  const ajustes = settings as Record<string, unknown> | null | undefined;
  const estilo = o.estilo ?? (secundario ? 'contorno' : 'solido');
  const circulo = o.forma === 'circle' && !movil;
  // El calendario por defecto del círculo que lleva a reservas es del principal; el segundo botón
  // solo pinta ícono si guardó header_cta2_icon.
  const Icono = iconoBotonPrincipal(o.icono) ?? (!secundario && circulo && /reserv/i.test(href) ? CalendarDays : null);
  const ladoGuardado = o.ladoIcono ?? (circulo ? 'encima' : 'izquierda');
  const lado = movil && ladoGuardado === 'encima' ? 'izquierda' : ladoGuardado;

  // Segundo botón en contorno o texto: color del texto del encabezado (`currentColor`).
  const coloresSecundario: React.CSSProperties | null = !secundario
    ? null
    : estilo === 'contorno'
      ? { backgroundColor: 'transparent', border: '1.5px solid currentColor' }
      : estilo === 'texto'
        ? { backgroundColor: 'transparent', border: '0 solid transparent' }
        : null;
  const colores: React.CSSProperties = coloresSecundario ??
    (estilo === 'contorno'
      ? { backgroundColor: 'transparent', color: fondo, border: `1.5px solid ${fondo}` }
      : estilo === 'texto'
        ? { backgroundColor: 'transparent', color: fondo, border: '0 solid transparent' }
        : estilo === 'vidrio'
          ? {
              backgroundColor: 'color-mix(in srgb, var(--background-color, #ffffff) 85%, transparent)',
              color: 'var(--text-color, #111827)',
              border: '1px solid color-mix(in srgb, var(--text-color, #111827) 12%, transparent)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
            }
          : {
              backgroundColor: fondo,
              color: textoColor,
              borderWidth: `${settings?.cta_border_width ?? 0}px`,
              borderColor: settings?.cta_border_color ?? 'transparent',
              borderStyle: 'solid',
            });
  const conRelleno = estilo === 'solido' || estilo === 'tema';
  const sombraGuardada = !secundario && settings?.cta_shadow && settings.cta_shadow !== 'none' ? SOMBRAS_BOTON[settings.cta_shadow] ?? 'none' : null;
  // Círculo relleno sin sombra elegida: la del diseño ([data-boton-circular] en app/globals.css).
  const sombra = conRelleno ? (sombraGuardada ?? (circulo ? undefined : 'none')) : 'none';
  const letras: React.CSSProperties =
    o.mayusculas === true ? { textTransform: 'uppercase', letterSpacing: '0.08em' } : o.mayusculas === false ? { textTransform: 'none', letterSpacing: 'normal' } : {};

  const icono = Icono ? <Icono className={circulo ? 'h-[18px] w-[18px] flex-shrink-0' : 'h-4 w-4 flex-shrink-0'} aria-hidden /> : null;
  const contenido = (
    <>
      {icono && lado !== 'derecha' && icono}
      <span className={circulo ? undefined : 'truncate'}>{texto}</span>
      {icono && lado === 'derecha' && icono}
    </>
  );
  const enlaceExterno = externo ? { target: '_blank', rel: 'noopener noreferrer' } : {};
  const efecto = estilo === 'texto' ? 'hover:underline underline-offset-4' : 'transition-opacity hover:opacity-90';
  // Segundo botón en contorno o texto: el color del texto del encabezado, con las clases de hoy.
  const colorSecundario = secundario && (estilo === 'contorno' || estilo === 'texto') ? ' text-gray-900 dark:text-white' : '';
  const marcaSecundario = secundario ? { 'data-boton-secundario': '' } : {};

  if (circulo) {
    const d = diametroCirculo(o);
    return (
      <Link
        href={href}
        {...enlaceExterno}
        className={`hidden md:inline-flex aspect-square flex-shrink-0 ${lado === 'encima' ? 'flex-col' : 'flex-row'} items-center justify-center gap-1 rounded-full ${d < 68 ? 'px-1 tracking-[0.06em]' : 'px-2 tracking-[0.12em]'} text-center text-[9px] font-semibold uppercase leading-tight ${efecto}${colorSecundario}`}
        data-boton-circular=""
        data-cta-estilo={estilo}
        {...marcaSecundario}
        {...marcaTema}
        style={{
          ...colores,
          ['--cta-color' as string]: secundario && !conRelleno && estilo !== 'vidrio' ? 'currentColor' : fondo,
          width: `${d}px`,
          height: `${d}px`,
          ...(sombra !== undefined ? { boxShadow: sombra } : {}),
          ...letras,
        }}
      >
        {contenido}
      </Link>
    );
  }

  const m = medidasBoton(o, ajustes, movil);
  const fullWidth = !movil && !secundario && (settings?.cta_full_width ?? false);
  const visible = movil ? 'md:hidden inline-flex' : fullWidth ? 'flex' : 'hidden md:inline-flex';
  const letra = movil ? 'text-[13px] font-medium' : 'text-sm font-semibold';
  return (
    <Link
      href={href}
      {...enlaceExterno}
      className={`${visible} items-center justify-center gap-1.5 whitespace-nowrap ${letra} ${efecto}${colorSecundario}`}
      data-cta-estilo={estilo}
      data-cta-movil={movil ? '' : undefined}
      {...marcaSecundario}
      {...marcaTema}
      style={{
        ...colores,
        ['--cta-color' as string]: secundario && !conRelleno && estilo !== 'vidrio' ? 'currentColor' : fondo,
        borderRadius: radioBoton(o, ajustes, movil ? 6 : 8),
        ...(m.alto !== null
          ? { height: `${m.alto}px`, padding: `0 ${m.rellenoX}px` }
          : secundario
            // El relleno de hoy del segundo botón (HeaderCTA2): 1 px menos por su borde.
            ? { padding: `${Math.max(0, m.rellenoY - 1)}px ${Math.max(0, m.rellenoX - 1)}px` }
            : { padding: `${m.rellenoY}px ${m.rellenoX}px` }),
        ...(m.ancho !== null ? { width: `${m.ancho}px` } : fullWidth ? { width: '100%' } : {}),
        boxShadow: sombra ?? 'none',
        ...(!movil && !secundario ? { marginTop: `${settings?.cta_margin_top ?? 0}px`, marginBottom: `${settings?.cta_margin_bottom ?? 0}px` } : {}),
        ...letras,
      }}
    >
      {contenido}
    </Link>
  );
}

/**
 * Segundo botón del encabezado (`header_cta2_text` / `header_cta2_url`), en contorno, antes del
 * principal (láminas de Figma «16 Sitio web»). Mismo tamaño y redondeo que el principal
 * (cta_padding_*, cta_border_radius). Sin texto o sin enlace (lo de hoy) no pinta nada.
 */
export function HeaderCTA2({ settings }: { settings?: HeaderVariantProps['settings'] }) {
  const { opciones, extras } = useEncabezadoPie();
  const marcaTema = useMarcaBotonTema();
  // Botones 3 a 6 (antes solo en el Constructor): mismo estilo que el segundo, después de él.
  const botones = [opciones.boton2, ...botonesExtraEncabezado(settings)].filter((b): b is { texto: string; url: string } => !!b);
  if (botones.length === 0) return null;
  const paddingX = settings?.cta_padding_x ?? 16;
  const paddingY = settings?.cta_padding_y ?? 8;
  const borderRadius = settings?.cta_border_radius ?? 8;
  const estilo: React.CSSProperties = {
    padding: `${Math.max(0, paddingY - 1)}px ${Math.max(0, paddingX - 1)}px`,
    borderRadius: `${borderRadius}px`,
  };
  const clase = 'hidden md:inline-flex items-center whitespace-nowrap border border-current text-sm font-semibold text-gray-900 dark:text-white transition-opacity hover:opacity-80';
  const claseBase = clase;
  const estiloBase = estilo;
  // Botones 3 a 6: «Con borde» (sin valor, lo de hoy), «Relleno» o «Solo texto». El segundo no cambia.
  const estiloExtra = estiloBotonesExtra(settings);
  const fondoRelleno = settings?.cta_bg_color ?? 'var(--primary-color, #111827)';
  const claseExtra = estiloExtra === 'solid'
    ? 'hidden md:inline-flex items-center whitespace-nowrap border border-transparent text-sm font-semibold transition-opacity hover:opacity-90'
    : estiloExtra === 'text'
      ? 'hidden md:inline-flex items-center whitespace-nowrap border border-transparent text-sm font-semibold text-gray-900 dark:text-white transition-opacity hover:opacity-80 hover:underline'
      : clase;
  const opcionesSegundo = opcionesBoton(settings as Record<string, unknown> | null | undefined, 'header_cta2');
  const segundoConOpciones = segundoBotonConOpciones(opcionesSegundo);
  const estiloDeExtra: React.CSSProperties = estiloExtra === 'solid'
    ? { ...estilo, backgroundColor: fondoRelleno, color: settings?.cta_text_color ?? '#ffffff' }
    : estilo;
  const nodos = botones.map((boton, i) => {
    const href = hrefBoton(boton.url, extras.enlaces);
    if (!href) return null;
    const externo = esEnlaceExterno(href) || href.startsWith('tel:') || href.startsWith('mailto:');
    const esSegundo = i === 0 && !!opciones.boton2;
    // Segundo botón con el mismo control que el principal (header_cta2_*). Sin ninguna clave, el
    // contorno de siempre (abajo, sin cambios).
    if (esSegundo && segundoConOpciones) {
      return (
        <BotonPrincipalConOpciones
          key={i}
          o={opcionesSegundo}
          texto={boton.texto}
          href={href}
          externo={esEnlaceExterno(href)}
          settings={settings}
          fondo={fondoRelleno}
          textoColor={settings?.cta_text_color ?? textoSobreAcentoSiHex(fondoRelleno) ?? '#ffffff'}
          marcaTema={marcaTema}
          movil={false}
          secundario
        />
      );
    }
    const marca = esSegundo ? { 'data-boton-secundario': '' } : { 'data-boton-extra': String(i + 2), ...(estiloExtra !== 'outline' ? { 'data-estilo-extra': estiloExtra } : {}) };
    const clase = esSegundo ? claseBase : claseExtra;
    const estilo = esSegundo ? estiloBase : estiloDeExtra;
    return externo ? (
      <a key={i} href={href} className={clase} style={estilo} {...marca} {...marcaTema} {...(esEnlaceExterno(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {boton.texto}
      </a>
    ) : (
      <Link key={i} href={href} className={clase} style={estilo} {...marca} {...marcaTema}>
        {boton.texto}
      </Link>
    );
  });
  // Un solo botón: el mismo nodo de siempre (sin envoltorio).
  return nodos.length === 1 ? nodos[0] : <>{nodos}</>;
}

export function HeaderTopbar({
  organization,
  settings,
  forceVisible = false,
}: {
  organization: OrganizationWithDetails;
  settings?: HeaderVariantProps['settings'];
  forceVisible?: boolean;
}) {
  const phone = organization.phone || '';
  const email = organization.email || '';
  const showEmail = settings?.topbar_show_email !== false;
  const showPhone = settings?.topbar_show_phone !== false;
  const announcementRaw = settings?.topbar_announcement ?? '';
  const contactPosition = settings?.topbar_contact_position ?? 'left';

  // Parsear mensajes: soporta JSON array (nuevo) o string simple (compatibilidad)
  let announcements: string[] = [];
  if (announcementRaw) {
    try {
      const parsed = JSON.parse(announcementRaw);
      if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) {
        announcements = parsed.filter((s) => s.trim() !== '');
      } else {
        announcements = [announcementRaw];
      }
    } catch {
      announcements = [announcementRaw];
    }
  }

  // Carrusel de mensajes: auto-rotate cada 6s, con flechas
  const [currentIdx, setCurrentIdx] = useState(0);
  useEffect(() => {
    if (announcements.length <= 1) return;
    const interval = setInterval(() => {
      setCurrentIdx((prev) => (prev + 1) % announcements.length);
    }, 6000);
    return () => clearInterval(interval);
  }, [announcements.length]);

  // Color del topbar: configurado o default (gray-900)
  const bgColor = settings?.topbar_bg_color ?? settings?.header_bg_color ?? null;
  const bgStyle: React.CSSProperties = bgColor
    ? { backgroundColor: bgColor }
    : {};
  const textColor = bgColor ? topbarTextColor(settings) : '';
  const textClass = bgColor ? '' : 'text-white';
  const textStyle = textColor ? { color: textColor } : undefined;
  // Sede y estado, envío gratis, cupos e idioma (TopbarExtras). Vacío con las opciones en su
  // default: entonces la barra se pinta exactamente como antes (ramas de abajo).
  const nuevos = useTopbarExtras(textStyle);
  const hayNuevos = nuevos.izquierda.length > 0 || nuevos.idioma !== null;

  // Componente de contacto (email + teléfono)
  // En móvil (forceVisible) el email se muestra; en desktop solo en lg+
  const contactBlock = (
    <div className="flex items-center gap-4 flex-shrink-0">
      {showPhone && phone && (
        <span className="flex items-center gap-1" style={textStyle}>
          <Phone className="h-3 w-3" />
          {phone}
        </span>
      )}
      {showEmail && email && (
        <span className={`${forceVisible ? 'flex' : 'hidden lg:flex'} items-center gap-1`} style={textStyle}>
          <Mail className="h-3 w-3" />
          {email}
        </span>
      )}
    </div>
  );

  // Componente de mensajes promocionales (carrusel con flechas)
  const announcementsBlock = announcements.length > 0 && (
    <div className="flex-1 flex items-center justify-center gap-2 mx-4 overflow-hidden">
      {announcements.length > 1 && (
        <button
          onClick={() => setCurrentIdx((prev) => (prev - 1 + announcements.length) % announcements.length)}
          className="flex-shrink-0 opacity-60 hover:opacity-100 transition-opacity"
          style={textStyle}
          aria-label="Mensaje anterior"
        >
          <ChevronLeft className="h-3 w-3" />
        </button>
      )}

      <div className="flex-1 text-center truncate" style={textStyle}>
        {announcements[currentIdx]}
      </div>

      {announcements.length > 1 && (
        <button
          onClick={() => setCurrentIdx((prev) => (prev + 1) % announcements.length)}
          className="flex-shrink-0 opacity-60 hover:opacity-100 transition-opacity"
          style={textStyle}
          aria-label="Mensaje siguiente"
        >
          <ChevronRight className="h-3 w-3" />
        </button>
      )}
    </div>
  );

  // Con lo nuevo: sede/estado, envío o cupos a la izquierda; anuncios al centro; contacto e
  // idioma a la derecha (láminas de Figma). En móvil, lo nuevo va en una fila propia arriba.
  if (hayNuevos && forceVisible) {
    return (
      <div
        className={`block text-xs py-1.5 px-4 ${bgColor ? '' : 'bg-gray-900 dark:bg-black'} ${textClass}`}
        style={bgStyle}
        data-topbar-extras=""
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{nuevos.izquierda}{nuevos.idioma}</div>
          {announcements.length > 0 && (
            <div className="text-center truncate" style={textStyle}>
              {announcements[currentIdx]}
            </div>
          )}
        </div>
      </div>
    );
  }
  // Sin contacto ni anuncios (p. ej. solo «Envío gratis»), centrado como la franja de anuncio.
  const soloNuevos = !(showPhone && phone) && !(showEmail && email) && announcements.length === 0 && !nuevos.idioma;
  if (hayNuevos) {
    return (
      <div
        className={`hidden md:block text-xs py-1.5 px-4 ${bgColor ? '' : 'bg-gray-900 dark:bg-black'} ${textClass}`}
        style={bgStyle}
        data-topbar-extras=""
      >
        <div className={`max-w-7xl mx-auto flex items-center gap-4 overflow-hidden ${soloNuevos ? 'justify-center' : 'justify-between'}`}>
          <div className="flex items-center gap-5 flex-shrink-0">{nuevos.izquierda}</div>
          {announcementsBlock || (soloNuevos ? null : <div className="flex-1" />)}
          <div className="flex items-center gap-4 flex-shrink-0">
            {contactBlock}
            {nuevos.idioma}
          </div>
        </div>
      </div>
    );
  }

  // En móvil: layout vertical por falta de espacio horizontal.
  // contactPosition controla la alineación del bloque de contacto.
  if (forceVisible) {
    const contactAlign = contactPosition === 'right' ? 'justify-end' : 'justify-start';
    return (
      <div
        className={`block text-xs py-1.5 px-4 ${bgColor ? '' : 'bg-gray-900 dark:bg-black'} ${textClass}`}
        style={bgStyle}
      >
        <div className="flex flex-col gap-1">
          {/* Anuncios arriba si contacto va a la derecha; contacto arriba si va a la izquierda */}
          {contactPosition === 'right' && announcements.length > 0 && (
            <div className="text-center truncate" style={textStyle}>
              {announcements[currentIdx]}
            </div>
          )}

          {/* Contacto alineado según contactPosition */}
          {contactBlock && (
            <div className={`flex ${contactAlign}`}>
              {contactBlock}
            </div>
          )}

          {/* Anuncios abajo si contacto va a la izquierda */}
          {contactPosition === 'left' && announcements.length > 0 && (
            <div className="text-center truncate" style={textStyle}>
              {announcements[currentIdx]}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Desktop: layout horizontal original
  // Si no hay anuncios, usar justify-end cuando contacto va a la derecha
  const hasAnnouncements = announcements.length > 0;
  const desktopJustify = !hasAnnouncements && contactPosition === 'right' ? 'justify-end' : 'justify-between';

  return (
    <div
      className={`hidden md:block text-xs py-1.5 px-4 ${bgColor ? '' : 'bg-gray-900 dark:bg-black'} ${textClass}`}
      style={bgStyle}
    >
      <div className={`max-w-7xl mx-auto flex items-center ${desktopJustify} gap-4 overflow-hidden`}>
        {/* Izquierda */}
        {contactPosition === 'left' ? contactBlock : announcementsBlock}

        {/* Derecha */}
        {contactPosition === 'left' ? announcementsBlock : contactBlock}
      </div>
    </div>
  );
}

/** Con color de texto configurado, el enlace hereda `--header-fg`. Sin él, el gris de siempre. */
export function claseNavEncabezado(heredaColor: boolean): string {
  const base = 'relative text-sm font-medium whitespace-nowrap flex items-center gap-1'
  return heredaColor
    ? `${base} text-current hover:opacity-80 transition-opacity`
    : `${base} text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white transition-colors`
}

/** Lo que lleva un enlace del menú (ícono, nombre, insignia y flecha); lo comparten NavLink y el medidor de NavList. */
function piezasNav(item: NavItem, primaryColor: string, flecha: boolean) {
  return (
    <>
      {item.icon && <IconoGuardado icono={item.icon} nombre={item.name} className="h-4 w-4 flex-shrink-0" />}
      <span>{item.name}</span>
      {item.badge && (
        <span
          className="text-[10px] px-1.5 py-0.5 rounded-full text-white font-semibold"
          style={{ backgroundColor: primaryColor }}
        >
          {item.badge}
        </span>
      )}
      {flecha && <ChevronDown className="h-3.5 w-3.5 opacity-60" />}
    </>
  );
}

export function NavLink({
  item,
  primaryColor,
  hasDropdown = false,
}: {
  item: NavItem;
  primaryColor: string;
  hasDropdown?: boolean;
}) {
  const { opciones } = useEncabezadoPie()
  const showDropdown = hasDropdown && item.children && item.children.length > 0;
  const clase = claseNavEncabezado(Boolean(opciones.colorTextoEncabezado))

  if (!showDropdown) {
    return (
      <Link
        href={item.href}
        className={clase}
        style={{ '--hover-color': primaryColor } as React.CSSProperties}
      >
        {piezasNav(item, primaryColor, hasDropdown)}
      </Link>
    );
  }

  // Item con children → renderizar con NavDropdown al hover
  // Menús adicionales de Encabezado: el nombre va en la barra (con la flecha) y abre el desplegable.
  // Páginas con subpáginas: igual, su nombre va en la barra y abre el mismo desplegable flotante.
  const marca = item.conEnlace ? { 'data-menu-adicional': '' } : { 'data-subpaginas': '' };
  const disparador = (
    <button type="button" className={clase} style={{ '--hover-color': primaryColor } as React.CSSProperties} aria-haspopup="menu" {...marca}>
      {piezasNav({ ...item, badge: undefined }, primaryColor, true)}
    </button>
  );
  return <NavDropdown item={item} primaryColor={primaryColor} disparador={disparador} />;
}

/**
 * Menú de escritorio del encabezado. Si sus enlaces no caben, los que sobran pasan a «Más ▾»
 * (nunca texto cortado ni un menú que se desliza con el borde desvanecido). Si caben, el de siempre.
 * Deja su ancho natural en `data-nav-natural` (lo lee `useBarraAbajo` para decidir si la barra
 * del buscador baja a otra fila antes de recortar el menú).
 */
export function NavList({
  items,
  primaryColor,
  className = '',
}: {
  items: NavItem[];
  primaryColor: string;
  className?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const medidaRef = useRef<HTMLDivElement>(null);
  const [visibles, setVisibles] = useState(items.length);
  const { opciones } = useEncabezadoPie();
  const clave = items.map((i) => `${i.name}|${i.children?.length ?? 0}`).join('·');
  const efecto = typeof window === 'undefined' ? useEffect : useLayoutEffect;
  efecto(() => {
    const nav = navRef.current;
    const medida = medidaRef.current;
    if (!nav || !medida) return;
    const medir = () => {
      const hijos = Array.from(medida.children) as HTMLElement[];
      const anchoMas = hijos.length ? hijos[hijos.length - 1].getBoundingClientRect().width : 0;
      const anchos = hijos.slice(0, -1).map((h) => h.getBoundingClientRect().width);
      const gap = parseFloat(getComputedStyle(nav).columnGap) || 20;
      const natural = anchos.reduce((t, w) => t + w, 0) + gap * Math.max(0, anchos.length - 1);
      nav.setAttribute('data-nav-natural', String(Math.ceil(natural)));
      // Lo que el menú puede ocupar: su ancho más lo que sobra (o falta) en su fila.
      const fila = nav.parentElement;
      let libre = 0;
      if (fila) {
        const cs = getComputedStyle(fila);
        const gapFila = parseFloat(cs.columnGap) || 0;
        const visiblesFila = Array.from(fila.children).filter((c) => (c as HTMLElement).offsetParent !== null) as HTMLElement[];
        const ocupado = visiblesFila.reduce((t, c) => t + c.getBoundingClientRect().width, 0) + gapFila * Math.max(0, visiblesFila.length - 1);
        libre = fila.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0') - ocupado;
        // Lo que un vecino que crece (la barra, `flex-1`) ocupa por encima de su mínimo también es
        // espacio del menú: así, si la barra baja a otra fila o la ventana se agranda, los enlaces
        // que habían ido a «Más» vuelven a la fila.
        for (const c of visiblesFila) {
          if (c === nav) continue;
          const ccs = getComputedStyle(c);
          if (parseFloat(ccs.flexGrow) > 0) libre += Math.max(0, c.getBoundingClientRect().width - (parseFloat(ccs.minWidth) || 0));
        }
      }
      // Con dos menús en la misma fila (encabezado dividido) el espacio que sobra o falta se reparte.
      const menusFila = fila ? fila.querySelectorAll(':scope > nav').length || 1 : 1;
      const disponible = nav.clientWidth + libre / menusFila;
      let n = anchos.length;
      if (window.innerWidth >= 768 && natural > disponible + 1) {
        let usado = anchoMas;
        n = 0;
        for (const w of anchos) {
          if (usado + gap + w > disponible) break;
          usado += gap + w;
          n++;
        }
      }
      nav.toggleAttribute('data-nav-recorta', n < anchos.length);
      setVisibles((v) => (v === n ? v : n));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(nav);
    ro.observe(medida);
    if (nav.parentElement) {
      ro.observe(nav.parentElement);
      // Un vecino que cambia de ancho (íconos, CTA, la barra) cambia lo que le queda al menú.
      for (const c of Array.from(nav.parentElement.children)) if (c !== nav) ro.observe(c);
    }
    window.addEventListener('resize', medir);
    // La fuente del sitio llega después del primer pintado y cambia el ancho de los enlaces.
    let vivo = true;
    document.fonts?.ready.then(() => { if (vivo) medir(); });
    return () => {
      vivo = false;
      ro.disconnect();
      window.removeEventListener('resize', medir);
    };
  }, [clave]);

  const enLinea = items.slice(0, visibles);
  const enMas = items.slice(visibles);
  const claseMas = claseNavEncabezado(Boolean(opciones.colorTextoEncabezado));
  const mas = enMas.length > 0 ? (
    <NavDropdown
      item={{ name: 'Más', href: '', children: enMas.flatMap((it) => [{ ...it, children: it.children }]) }}
      primaryColor={primaryColor}
      sinVerTodo
      disparador={
        <button type="button" className={claseMas} style={{ '--hover-color': primaryColor } as React.CSSProperties} aria-haspopup="menu" data-nav-mas="">
          <span>Más</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      }
    />
  ) : null;

  return (
    <nav ref={navRef} className={`flex items-center gap-5 ${className}`}>
      {enLinea.map((item, i) => (
        <NavLink
          key={i}
          item={item}
          primaryColor={primaryColor}
          hasDropdown={!!item.children}
        />
      ))}
      {mas}
      {/* Medidor: todos los enlaces + «Más», fuera de la pantalla (a la izquierda no da scroll). */}
      <div
        ref={medidaRef}
        aria-hidden="true"
        data-medida-nav=""
        className="pointer-events-none invisible absolute left-[-10000px] top-0 flex items-center gap-5"
      >
        {items.map((item, i) => {
          // Mismo contenido que NavLink, sin enlace (nada enfocable ni duplicado para lectores).
          const conHijos = !!item.children && item.children.length > 0;
          return (
            <span key={i} className={`shrink-0 ${claseMas}`}>
              {piezasNav(conHijos ? { ...item, badge: undefined } : item, primaryColor, !!item.children)}
            </span>
          );
        })}
        <span className={`shrink-0 ${claseMas}`}>
          <span>Más</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </span>
      </div>
    </nav>
  );
}

export function SearchBarInline({
  primaryColor,
  className = '',
  size = 'md',
  icon,
  placeholder,
}: {
  primaryColor: string;
  /** Ya no se usa: el buscador resuelve la organización por el host. Se acepta por compatibilidad. */
  organizationId?: number;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  icon?: any;
  /** Sin valor, el de siempre («Buscar productos...»). */
  placeholder?: string;
}) {
  return (
    <div className={className} data-buscador="bar">
      <SearchBarInput
        primaryColor={primaryColor}
        size={size}
        className="w-full"
        icon={icon}
        {...(placeholder ? { placeholder } : {})}
      />
    </div>
  );
}

export function MobileMenuButton({
  onClick,
  className = '',
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`md:hidden p-2 text-[var(--hdr-mobile-icon)] hover:opacity-80 ${className}`}
      aria-label="Abrir menú"
    >
      <MenuIcon className="h-6 w-6" />
    </button>
  );
}

// ============================================================
// MOBILE SHARED COMPONENTS
// ============================================================

// Bloqueo del scroll de la página mientras un menú móvil está abierto. Con contador: si se abren
// dos capas (menú y otra encima), el `overflow` de antes vuelve solo cuando se cierra la última.
let bloqueosScrollFondo = 0;
let overflowAntesDelBloqueo = '';
export function useBloqueoScrollFondo(activo: boolean) {
  useEffect(() => {
    if (!activo) return;
    const body = document.body;
    if (bloqueosScrollFondo === 0) {
      overflowAntesDelBloqueo = body.style.overflow;
      body.style.overflow = 'hidden';
    }
    bloqueosScrollFondo += 1;
    return () => {
      bloqueosScrollFondo = Math.max(0, bloqueosScrollFondo - 1);
      if (bloqueosScrollFondo === 0) body.style.overflow = overflowAntesDelBloqueo;
    };
  }, [activo]);
}

/**
 * Rótulo y selector de moneda del menú móvil. No pinta nada si el encabezado
 * apagó la moneda (`header_show_currency`) o si no hay más de una para elegir:
 * el rótulo solo, sin control, no debe quedar.
 */
export function BloqueMonedaMovil({
  primaryColor,
  className = 'p-4 border-t border-[color:var(--mm-divider)]',
  settings,
}: {
  primaryColor?: string;
  className?: string;
  /** Ajustes del encabezado: el ícono de la moneda sale de aquí (sin configurar, Globe). */
  settings?: HeaderVariantProps['settings'];
}) {
  const { loading, availableCurrencies, baseCurrency } = useCurrency();
  const { opciones: opcionesShell } = useEncabezadoPie();
  const IconoMoneda = iconoCabecera(getLucideIcon(resolverIconoEncabezado('currency', settings).nombre, Globe), 'moneda', resolverIconoEncabezado('currency', settings).nombre, settings);
  // «En el celular» (`header_moneda.movil`, Figma 2750): hoja (por defecto), lista en el menú, chips o en la barra.
  const op = opcionesMoneda(settings as unknown as Record<string, unknown> | null);
  const visibles = op.visibles ? monedasVisibles(availableCurrencies, op.visibles, baseCurrency) : availableCurrencies;
  if (!opcionesShell.moneda || loading || visibles.length <= 1) return null;
  // En la barra: la moneda sale junto al carrito (HeaderActions); el menú ya no la repite.
  if (op.movil === 'barra') return null;
  return (
    <div className={className}>
      <div className="flex items-center gap-2 mb-3 text-sm text-[var(--mm-cur-text)]">
        <IconoMoneda className="h-4 w-4" />
        <span>Moneda</span>
      </div>
      {op.movil === 'chips' ? (
        <ChipsMonedaMovil lista={visibles} primaryColor={primaryColor} />
      ) : op.movil === 'lateral' ? (
        <ListaMonedaMenuMovil lista={visibles} />
      ) : (
        <FilaMonedaHoja lista={visibles} estilo={op.estilo} Icono={IconoMoneda} />
      )}
    </div>
  );
}

type MonedaVisible = { code: string; country: string };

/** «Chips» (Figma 2750:59110): las monedas como chips con bandera; un toque cambia. */
function ChipsMonedaMovil({ lista, primaryColor }: { lista: MonedaVisible[]; primaryColor?: string }) {
  const { currency, setCurrency } = useCurrency();
  const marca = primaryColor || 'var(--primary-color, #111827)';
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Moneda">
      {lista.map((m) => {
        const elegida = m.code === currency;
        return (
          <button
            key={m.code}
            type="button"
            aria-pressed={elegida}
            onClick={() => setCurrency(m.code)}
            className="flex h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium transition-colors hover:bg-[var(--mm-hover-bg)]"
            style={elegida
              ? { borderColor: marca, color: marca, boxShadow: `inset 0 0 0 1px ${marca}` }
              : { borderColor: 'var(--mm-cur-border)', color: 'var(--mm-cur-value)', backgroundColor: 'var(--mm-cur-bg)' }}
          >
            <BanderaMoneda codigo={m.code} />
            {m.code}
          </button>
        );
      })}
    </div>
  );
}

/**
 * «Hoja» (por defecto): la fila del menú muestra la moneda con el estilo del computador
 * (`header_moneda.estilo`) y abre la hoja inferior aprobada (HojaMonedas, Figma 2750:58955).
 * Sin `bg-gray-*`: con fondo de encabezado, esa clase saca el botón de la regla que hereda el
 * color del texto y el control queda oscuro sobre la barra oscura.
 */
function FilaMonedaHoja({ lista, estilo, Icono }: { lista: MonedaVisible[]; estilo: OpcionesMoneda['estilo']; Icono: React.ElementType }) {
  const { currency } = useCurrency();
  const [abierta, setAbierta] = useState(false);
  const refFila = useRef<HTMLButtonElement>(null);
  const actual = lista.find((c) => c.code === currency);
  const nombre = datosMoneda(currency, actual?.country).nombre;
  let contenido: React.ReactNode;
  if (estilo === 'bandera') {
    contenido = (
      <>
        <BanderaMoneda codigo={currency} />
        <span className="font-semibold">{currency}</span>
        <span className="min-w-0 truncate opacity-70">{nombre}</span>
      </>
    );
  } else if (estilo === 'simbolo') {
    contenido = (
      <>
        <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold" style={{ backgroundColor: 'var(--primary-color, #111827)', color: '#FFFFFF' }}>
          {datosMoneda(currency).simbolo}
        </span>
        <span className="font-semibold">{currency}</span>
      </>
    );
  } else if (estilo === 'icono') {
    contenido = (
      <>
        <Icono aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--mm-cur-icon)]" />
        <span className="font-semibold">{currency}</span>
      </>
    );
  } else if (estilo === 'codigo' || estilo === 'segmento') {
    contenido = <span className="font-semibold">{currency}</span>;
  } else {
    // Sin estilo elegido (el selector de hoy): ícono, código y nombre.
    contenido = (
      <>
        <Icono aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--mm-cur-icon)]" />
        <span className="font-semibold">{currency}</span>
        <span className="min-w-0 truncate opacity-70">{nombre}</span>
      </>
    );
  }
  return (
    <>
      <button
        ref={refFila}
        type="button"
        onClick={() => setAbierta(true)}
        aria-haspopup="dialog"
        aria-expanded={abierta}
        aria-label={`Moneda: ${currency}${nombre && nombre !== currency ? ` (${nombre})` : ''}`}
        data-estilo-moneda={estilo ?? undefined}
        className="flex w-full items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-[var(--mm-hover-bg)]"
        style={{ borderColor: 'var(--mm-cur-border)', color: 'var(--mm-cur-value)', backgroundColor: 'var(--mm-cur-bg)' }}
      >
        <span className="flex min-w-0 items-center gap-2">{contenido}</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--mm-cur-icon)]" />
      </button>
      <HojaMonedas abierta={abierta} onCerrar={() => setAbierta(false)} lista={lista} refRetorno={refFila} />
    </>
  );
}

/**
 * «Menú lateral» (Figma 2750:58869): la fila de la moneda despliega la lista dentro del menú.
 * Sin altura máxima ni overflow propio: la lista crece y la desplaza el scroll del menú (uno
 * solo). Al abrirla se trae a la vista entera.
 */
function ListaMonedaMenuMovil({ lista }: { lista: MonedaVisible[] }) {
  const { currency, baseCurrency, setCurrency } = useCurrency();
  const [abierta, setAbierta] = useState(false);
  const refLista = useRef<HTMLDivElement>(null);
  const actual = lista.find((c) => c.code === currency);
  useEffect(() => {
    if (abierta) refLista.current?.scrollIntoView({ block: 'nearest' });
  }, [abierta]);
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setAbierta((v) => !v)}
        aria-expanded={abierta}
        className="flex w-full items-center justify-between rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors hover:bg-[var(--mm-hover-bg)]"
        style={{ borderColor: 'var(--mm-cur-border)', color: 'var(--mm-cur-value)', backgroundColor: 'var(--mm-cur-bg)' }}
      >
        <span className="flex items-center gap-2">
          <BanderaMoneda codigo={currency} />
          <span className="font-semibold">{currency}</span>
          <span className="opacity-70">{actual ? datosMoneda(actual.code, actual.country).nombre : ''}</span>
        </span>
        <ChevronDown className={`h-4 w-4 text-[var(--mm-cur-icon)] transition-transform ${abierta ? 'rotate-180' : ''}`} />
      </button>
      {abierta && (
        <div ref={refLista} className="rounded-lg border border-gray-200 bg-white py-1" data-superficie-propia="" data-lista-moneda-menu="">
          <ListaMonedas lista={lista} actual={currency} base={baseCurrency} titulo={null} compacta onElegir={(code) => { setCurrency(code); setAbierta(false); }} />
        </div>
      )}
    </div>
  );
}

// Corta en la raíz del portal los eventos que React propaga por el árbol de componentes: sin
// esto, deslizar la lista de la hoja arrastraba el menú inferior (vaul) que la contiene.
const cortarPropagacion = (e: React.SyntheticEvent) => e.stopPropagation();

/** Color de marca y fuente del sitio, leídos donde se abrió la hoja (o en la raíz del sitio). */
function estiloHeredadoDelSitio(origen: HTMLElement | null | undefined): React.CSSProperties | undefined {
  if (typeof window === 'undefined') return undefined;
  const el = origen ?? document.querySelector<HTMLElement>('[data-raiz-sitio]');
  if (!el) return undefined;
  const cs = window.getComputedStyle(el);
  const marca = cs.getPropertyValue('--primary-color').trim();
  return { ...(marca ? { ['--primary-color' as string]: marca } : {}), fontFamily: cs.fontFamily } as React.CSSProperties;
}

/**
 * Hoja inferior de la cabecera nueva (Figma 2750:58955): «Elige la moneda», bandera, código y
 * nombre, la actual marcada y la nota de conversión.
 *
 * Va con `createPortal` al `document.body` (en el editor, el del iframe de la vista previa): un
 * `fixed` dentro del panel del menú (que tiene transform u overflow) quedaba atrapado ahí y no se
 * veía como modal. Es un diálogo de Radix: bloquea el scroll de fondo, se cierra con Escape o
 * tocando fuera, devuelve el foco a la fila y se apila bien sobre el menú inferior (vaul, otro
 * diálogo de Radix). Queda por encima del menú, la barra inferior y el botón del chat.
 */
export function HojaMonedas({
  abierta,
  onCerrar,
  lista,
  refRetorno,
}: {
  abierta: boolean;
  onCerrar: () => void;
  lista: MonedaVisible[];
  /** A dónde vuelve el foco al cerrar (la fila o la píldora que la abrió). */
  refRetorno?: React.RefObject<HTMLElement>;
}) {
  const { currency, baseCurrency, setCurrency } = useCurrency();
  // En el body ya no hereda lo que define la raíz del sitio (`--primary-color` de la marca y la
  // fuente del tema): se copian del elemento que la abrió al abrirse.
  const heredado = useMemo(() => (abierta ? estiloHeredadoDelSitio(refRetorno?.current) : undefined), [abierta]);
  // El botón flotante del chat (Shadow DOM con z-index máximo) se oculta mientras está abierta.
  useEffect(() => {
    if (!abierta) return;
    const raiz = document.documentElement;
    raiz.setAttribute('data-moneda-abierta', '');
    return () => raiz.removeAttribute('data-moneda-abierta');
  }, [abierta]);
  if (!abierta || typeof document === 'undefined') return null;
  return (
    <DialogoMoneda.Root open onOpenChange={(v) => { if (!v) onCerrar(); }}>
      {createPortal(
        <div
          data-hoja-monedas=""
          style={heredado}
          onClick={cortarPropagacion}
          onPointerDown={cortarPropagacion}
          onPointerMove={cortarPropagacion}
          onPointerUp={cortarPropagacion}
          onTouchStart={cortarPropagacion}
          onTouchMove={cortarPropagacion}
          onTouchEnd={cortarPropagacion}
          onKeyDown={cortarPropagacion}
        >
          <DialogoMoneda.Overlay className="fixed inset-0 bg-black/50 backdrop-blur-sm" style={{ zIndex: 2147483646 }} />
          <DialogoMoneda.Content
            aria-describedby={undefined}
            onCloseAutoFocus={(e) => {
              if (!refRetorno?.current) return;
              e.preventDefault();
              refRetorno.current.focus({ preventScroll: true });
            }}
            className="fixed inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] text-[#111827] shadow-2xl outline-none animate-in slide-in-from-bottom duration-200 sm:bottom-auto sm:top-1/2 sm:max-w-sm sm:-translate-y-1/2 sm:rounded-2xl"
            style={{ zIndex: 2147483647 }}
            data-superficie-propia=""
          >
            <div aria-hidden="true" className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-gray-300 sm:hidden" />
            <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-3">
              <DialogoMoneda.Title className="text-base font-semibold">Elige la moneda</DialogoMoneda.Title>
              <DialogoMoneda.Close aria-label="Cerrar" className="rounded-full p-1.5 hover:bg-gray-100">
                <X className="h-5 w-5 text-gray-500" />
              </DialogoMoneda.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
              <ListaMonedas lista={lista} actual={currency} base={baseCurrency} titulo={null} onElegir={(code) => { setCurrency(code); onCerrar(); }} />
            </div>
          </DialogoMoneda.Content>
        </div>,
        document.body,
      )}
    </DialogoMoneda.Root>
  );
}

/**
 * Moneda de la cabecera: EXTRACCIÓN tal cual de HeaderActions (2026-11-25) para que la cabecera
 * del checkout use la MISMA pieza y la MISMA configuración del editor (Encabezado › Íconos y
 * moneda: estilo, flecha, monedas habilitadas, ícono, caja y forma; «Mostrar moneda» con
 * `header_show_currency`). Computador: el selector de la cabecera (CurrencySelector con sus
 * opciones). Celular: «En la barra» (MonedaBarraMovil); con las demás opciones del celular la
 * moneda vive en el menú, como hoy, y aquí no se pinta nada, salvo con `movilEnBarra` (la cabecera
 * del checkout no tiene menú: la misma píldora de «En la barra», que abre la hoja de monedas).
 */
export function MonedaEncabezado({
  settings,
  primaryColor,
  isMobile = false,
  movilEnBarra = false,
}: {
  settings: HeaderVariantProps['settings'];
  primaryColor: string;
  isMobile?: boolean;
  /** Celular sin menú (checkout): la moneda en la barra aunque el editor la ponga en el menú. */
  movilEnBarra?: boolean;
}) {
  const { opciones: opcionesShell } = useEncabezadoPie();
  const { currency: monedaActual } = useCurrency();
  const heredarColor = Boolean(headerTextColor(settings));
  const claseIcono = isMobile
    ? 'text-[var(--hdr-mobile-icon)]'
    : heredarColor ? 'text-current' : 'text-gray-700 dark:text-gray-300';
  const estiloIconos = estiloIconosEncabezado({
    header_icons_weight: settings?.header_icons_weight,
    header_cart_glyph: settings?.header_cart_glyph,
    header_icons_circle: settings?.header_icons_circle,
  });
  const nombreIcono = resolverIconoEncabezado('currency', settings).nombre;
  const CurrencyIconComp = iconoCabecera(getLucideIcon(nombreIcono, Globe), 'moneda', nombreIcono, settings);
  const ajustesCabecera = settings as unknown as Record<string, unknown> | null;
  const opIconos = opcionesIconos(ajustesCabecera);
  const opMoneda = opcionesMoneda(ajustesCabecera);
  const presMoneda = !isMobile && opIconos.configurado
    ? presentacionIcono(opIconos, textoIcono(opIconos, 'moneda', monedaActual), isMobile, estiloIconosHeredado(ajustesCabecera), 'moneda')
    : null;
  const cajaMoneda = formaSimpleIcono(presMoneda, cajaIconosEncabezado(settings), estiloIconos.circulo);
  const coloresCaja = {
    primary: primaryColor,
    accent: settings?.accent_color || primaryColor,
    secondary: settings?.secondary_color || '#1E40AF',
  };
  if (!opcionesShell.moneda) return null;
  if (!isMobile) {
    return (
      <CurrencySelector
        primaryColor={primaryColor}
        icon={CurrencyIconComp}
        heredarColor={heredarColor}
        relleno={estiloIconos.relleno}
        circulo={cajaMoneda.circulo}
        contenedor={cajaMoneda.contenedor}
        colores={coloresCaja}
        opciones={opMoneda}
        presentacion={presMoneda}
      />
    );
  } else if (opMoneda.movil === 'barra' || movilEnBarra) {
    // «En la barra» (Figma 2750:59257): bandera o código junto al carrito; abre la hoja.
    return <MonedaBarraMovil opciones={opMoneda} claseColor={claseColorIcono(claseIcono, heredarColor)} />;
  }
  return null;
}

/** «En la barra» (Figma 2750:59257): píldora con bandera (estilo Bandera) o el código, junto al carrito. */
function MonedaBarraMovil({ opciones, claseColor }: { opciones: OpcionesMoneda; claseColor: string }) {
  const { currency, baseCurrency, availableCurrencies, loading } = useCurrency();
  const [abierta, setAbierta] = useState(false);
  const refPildora = useRef<HTMLButtonElement>(null);
  const lista = monedasVisibles(availableCurrencies, opciones.visibles, baseCurrency);
  if (!loading && lista.length <= 1) return null;
  // Mientras llega la lista (/api/currency) la píldora ya ocupa su sitio, invisible: antes salía
  // al cargar y empujaba el carrito.
  return (
    <>
      <button
        disabled={loading}
        aria-hidden={loading || undefined}
        data-moneda-reservada={loading ? '' : undefined}
        ref={refPildora}
        type="button"
        onClick={() => setAbierta(true)}
        aria-label={`Moneda: ${currency}`}
        aria-haspopup="dialog"
        aria-expanded={abierta}
        className={`flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold ${claseColor}${loading ? ' invisible' : ''}`}
        style={{ borderColor: 'color-mix(in srgb, currentColor 45%, transparent)' }}
      >
        {opciones.estilo === 'bandera' && <BanderaMoneda codigo={currency} />}
        {currency}
      </button>
      <HojaMonedas abierta={abierta} onCerrar={() => setAbierta(false)} lista={lista} refRetorno={refPildora} />
    </>
  );
}

// Sección de auth para drawers móviles (login/registro/logout)
export function MobileAuthSection({
  isLoggedIn,
  primaryColor,
  onNavigate,
  modoCuenta = 'pagina',
}: {
  isLoggedIn: boolean;
  primaryColor: string;
  onNavigate: () => void;
  /** Iniciar sesión (Figma 2834:68670): con un modo distinto de «Página», abren la hoja. */
  modoCuenta?: ModoCuenta;
}) {
  if (!isLoggedIn) {
    return (
      <div className="p-4 border-t border-[color:var(--mm-divider)] space-y-2">
        <EnlaceAccesoMenu
          modo={modoCuenta}
          href="/auth"
          className="block w-full text-center px-4 py-2.5 rounded-lg font-medium transition-opacity hover:opacity-90"
          style={ESTILO_BOTON_ENTRAR}
          onNavigate={onNavigate}
        >
          Iniciar sesión
        </EnlaceAccesoMenu>
        <EnlaceAccesoMenu
          modo={modoCuenta}
          vista="registro"
          href="/auth?tab=register"
          className="block w-full text-center px-4 py-2.5 rounded-lg font-medium border transition-colors"
          style={ESTILO_BOTON_REGISTRO}
          onNavigate={onNavigate}
        >
          Registrarse
        </EnlaceAccesoMenu>
      </div>
    );
  }

  return (
    <div className="p-4 border-t border-[color:var(--mm-divider)] space-y-2">
      <EnlaceAccesoMenu
        modo={modoCuenta}
        href="/mi-cuenta"
        className="flex w-full items-center gap-2 px-3 py-2.5 rounded-lg text-left text-[var(--mm-fg)] hover:bg-[var(--mm-hover-bg)] hover:text-[var(--mm-hover-fg)] font-medium transition-colors"
        onNavigate={onNavigate}
      >
        <UserCircle className="h-5 w-5" style={{ color: primaryColor }} />
        Mi Cuenta
      </EnlaceAccesoMenu>
      <button
        onClick={async () => {
          const supabase = createClient();
          await supabase.auth.signOut();
          onNavigate();
          window.location.href = '/';
        }}
        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border font-medium transition-colors hover:bg-[var(--mm-hover-bg)]"
        style={ESTILO_BOTON_SALIR}
      >
        <LogOut className="h-4 w-4" />
        Cerrar sesión
      </button>
    </div>
  );
}

// Hook para auth state en componentes móviles
export function useAuthState() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getSession().then(({ data: { session } }) => {
      console.log('[Auth] getSession:', !!session, session?.user?.email);
      setIsLoggedIn(!!session);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      console.log('[Auth] onAuthStateChange:', _event, !!session);
      setIsLoggedIn(!!session);
    });
    return () => subscription.unsubscribe();
  }, []);

  return isLoggedIn;
}
