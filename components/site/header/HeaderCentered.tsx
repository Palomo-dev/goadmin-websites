'use client';

import { useRef } from 'react';
import { iconoBuscar } from './iconoBuscar';
import {
  HeaderLogo,
  HeaderActions,
  HeaderCTA,
  HeaderCTA2,
  HeaderTopbar,
  NavList,
  SearchBarInline,
  buildNavItems,
  type HeaderVariantProps,
  headerBgStyle,
  navBgStyle,
  navTextColor,
  accentColor,
  variablesEncabezado,
  estiloDivisor,
} from '../header/HeaderShared';
import { SelectorSedeEncabezado } from './SelectorSedeEncabezado';
import { barraSiCromo } from './BuscadorCromo';
import { useBarraAbajo } from './barraEnFila';
import { BotonTodasCategorias } from './BotonTodasCategorias';
import { botonCategoriasBarra } from '@/lib/website/botonCategorias';
import { useRutaSitio } from '@/lib/outlet/RutaSitioContext';
import { estiloAltoFilaEncabezado } from './useScrollEncabezado'

export default function HeaderCentered({
  organization,
  primaryColor,
  navTree,
  settings,
  menuCategories,
  megaMenuItems,
  showCart,
  onCartClick,
  branchId,
}: HeaderVariantProps) {
  const navItems = buildNavItems(navTree);
  const organizationId = organization.id;
  const showSearchBar = settings?.search_style === 'bar';
  const ctaText = settings?.header_cta_text ?? '';
  const SearchIconComp = iconoBuscar(settings);
  // Botón «Todas las categorías» (lib/website/botonCategorias.ts): primero en la barra del menú.
  const { ruta } = useRutaSitio();
  const boton = botonCategoriasBarra(settings as Record<string, unknown>, menuCategories, megaMenuItems, ruta);

  // La barra va junto a los íconos (w-64, lo de hoy); si ahí quedaría por debajo de 240px o la fila
  // desborda, baja a una fila propia debajo del logo (useBarraAbajo, la regla de los encabezados).
  const barra = (clase: string, enFila = true) => barraSiCromo(settings, showSearchBar ? (
    <SearchBarInline
      primaryColor={primaryColor}
      organizationId={organizationId}
      className={clase}
      size="md"
      icon={SearchIconComp}
    />
  ) : null, { primaryColor, organizationId, categorias: menuCategories, className: clase, enFila });
  const hayBarra = barra('') != null;
  const filaRef = useRef<HTMLDivElement>(null);
  const barraAbajo = useBarraAbajo(filaRef, hayBarra);

  return (
    <header className="sticky top-0 z-40 w-full" style={variablesEncabezado(settings)}>
      {settings?.show_topbar && <HeaderTopbar organization={organization} settings={settings} />}

      {/* Fila superior: espacio | logo | acciones — z-20 para estar encima de la fila nav */}
      <div className="relative z-20 backdrop-blur-md shadow-sm bg-[var(--header-bg-light)] dark:bg-[var(--header-bg-dark)]" style={{ ...headerBgStyle(settings), ...estiloDivisor(settings, 'bottom') }}>
        <div className="max-w-7xl mx-auto px-4">
          <div ref={filaRef} className="hidden md:flex items-center justify-between" style={estiloAltoFilaEncabezado((settings?.logo_height || 48) + 24)}>
            <div className="flex-1" />
            <div className="flex-shrink-0">
              <HeaderLogo organization={organization} primaryColor={primaryColor} height={settings?.logo_height || 48} />
            </div>
            <div className="flex-1 flex items-center justify-end gap-3">
              {!barraAbajo && barra('w-64')}
              <HeaderActions
                settings={settings}
                showCart={showCart}
                onCartClick={onCartClick}
                searchStyle={settings?.search_style}
                organizationId={organizationId}
                primaryColor={primaryColor}
                organizationSubdomain={organization.subdomain || ''}
                branchId={branchId}
              />
              <SelectorSedeEncabezado primaryColor={primaryColor} />
              <HeaderCTA2 settings={settings} />
              {ctaText && (
                <HeaderCTA text={ctaText} href={settings?.header_cta_url ?? undefined} primaryColor={primaryColor} settings={settings} />
              )}
            </div>
          </div>
          {barraAbajo && <div className="hidden md:flex justify-center pb-3" data-barra-abajo="">{barra('w-full max-w-3xl', false)}</div>}
        </div>
      </div>

      {/* Fila inferior: nav centrado */}
      <div className="relative z-10 backdrop-blur-md bg-[var(--header-bg-light)] dark:bg-[var(--header-bg-dark)]" style={{ ...navBgStyle(settings), ...estiloDivisor(settings, 'top') }}>
        <div className="max-w-7xl mx-auto px-4">
          <div className={`hidden md:flex items-center ${boton ? 'justify-start' : 'justify-center'} gap-6 h-12`} style={{ color: navTextColor(settings) }}>
            {boton && (
              <BotonTodasCategorias texto={boton.texto} entradas={boton.entradas} primaryColor={primaryColor} hrefTodas={ruta('/categorias')} />
            )}
            {navItems.length > 0 && (
              <NavList items={navItems} primaryColor={accentColor(settings, primaryColor)} className={boton ? 'min-w-0 flex-1 justify-start' : ''} />
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
