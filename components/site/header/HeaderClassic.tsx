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

export default function HeaderClassic({
  organization,
  primaryColor,
  navTree,
  settings,
  menuCategories,
  megaMenuItems,
  showCart,
  onCartClick,
  branchId,
  transparente,
}: HeaderVariantProps & {
  /**
   * Solo HeaderTransparent: `sobre` = transparente sobre la portada, `solido` = con fondo y
   * sombra (scroll o página sin portada). Ausente = el clásico de siempre.
   */
  transparente?: 'sobre' | 'solido';
}) {
  const navItems = buildNavItems(navTree);
  const organizationId = organization.id;
  const logoPosition = settings?.logo_position ?? 'left';
  const showSearchBar = settings?.search_style === 'bar';
  const ctaText = settings?.header_cta_text ?? '';
  const SearchIconComp = iconoBuscar(settings);

  // Botón «Todas las categorías» (lib/website/botonCategorias.ts): con categorías en el encabezado
  // (`show_categories_in_header`) va a la izquierda del menú, que entonces arranca a su lado.
  const { ruta } = useRutaSitio();
  const boton = botonCategoriasBarra(settings as Record<string, unknown>, menuCategories, megaMenuItems, ruta);
  const renderBoton = boton ? (
    <BotonTodasCategorias texto={boton.texto} entradas={boton.entradas} primaryColor={primaryColor} hrefTodas={ruta('/categorias')} />
  ) : null;

  const renderNav = boton ? (
    <div className="flex min-w-0 flex-1 items-center gap-5">
      {renderBoton}
      {navItems.length > 0 && <NavList items={navItems} primaryColor={accentColor(settings, primaryColor)} className="flex-1 justify-start" />}
    </div>
  ) : navItems.length > 0 ? (
    <NavList items={navItems} primaryColor={accentColor(settings, primaryColor)} className="flex-1 justify-center" />
  ) : null;

  // La barra del buscador va en la fila con el menú; si no cabe (menos de 240px, el menú tendría que
  // recortar o la fila desborda), baja a una segunda fila de ancho completo (useBarraAbajo).
  const barra = (clase: string, enFila = true) => barraSiCromo(settings, showSearchBar ? (
    <SearchBarInline
      primaryColor={primaryColor}
      organizationId={organizationId}
      className={clase}
      size="lg"
      icon={SearchIconComp}
    />
  ) : null, { primaryColor, organizationId, categorias: menuCategories, className: clase, enFila });
  const hayBarra = barra('') != null;
  const filaRef = useRef<HTMLDivElement>(null);
  const barraAbajo = useBarraAbajo(filaRef, hayBarra);
  const renderSearchBar = barraAbajo ? null : barra('flex-1 max-w-xl mx-4 min-w-[240px]');

  const renderActions = (
    <div className="flex items-center gap-3 flex-shrink-0">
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
      {ctaText && <HeaderCTA text={ctaText} href={settings?.header_cta_url ?? undefined} primaryColor={primaryColor} settings={settings} />}
    </div>
  );

  const renderLogo = (
    <HeaderLogo organization={organization} primaryColor={primaryColor} height={settings?.logo_height || 48} fondoOscuro={transparente === 'sobre'} />
  );

  let middle: React.ReactNode;
  if (logoPosition === 'right') {
    middle = (
      <>
        {renderNav}
        {renderSearchBar}
        {renderActions}
        {renderLogo}
      </>
    );
  } else if (logoPosition === 'center') {
    middle = (
      <>
        {renderBoton}
        <NavList items={navItems.slice(0, Math.ceil(navItems.length / 2))} primaryColor={accentColor(settings, primaryColor)} className="flex-1 justify-end" />
        {renderLogo}
        <NavList items={navItems.slice(Math.ceil(navItems.length / 2))} primaryColor={accentColor(settings, primaryColor)} className="flex-1 justify-start" />
        {renderSearchBar}
        {renderActions}
      </>
    );
  } else {
    middle = (
      <>
        {renderLogo}
        {renderNav}
        {renderSearchBar}
        {renderActions}
      </>
    );
  }

  return (
    <header className="sticky top-0 z-40 w-full" data-encabezado-transparente={transparente} style={variablesEncabezado(settings)}>
      {settings?.show_topbar && <HeaderTopbar organization={organization} settings={settings} />}
      <div className="backdrop-blur-md shadow-sm bg-[var(--header-bg-light)] dark:bg-[var(--header-bg-dark)]" style={{ ...headerBgStyle(settings), ...estiloDivisor(settings, 'bottom') }}>
        <div className="max-w-7xl mx-auto px-4">
          <div ref={filaRef} className="hidden md:flex items-center justify-between gap-4" style={estiloAltoFilaEncabezado((settings?.logo_height || 48) + 16)}>
            {middle}
          </div>
          {barraAbajo && <div className="hidden md:flex justify-center pb-3" data-barra-abajo="">{barra('w-full max-w-3xl', false)}</div>}
        </div>
      </div>
    </header>
  );
}
