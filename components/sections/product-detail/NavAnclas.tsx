/**
 * `product_anchor_nav · tabs` («Pestañas de la ficha», plantillas de tienda): pestañas de verdad
 * debajo de las dos columnas (Figma «Ficha — pestañas reales» 3255-99475, aprobado 2026-11-25).
 *
 * ProductDetailRenderer arma los paneles (`data.pestanasFicha`): saca de su sitio los bloques
 * Descripción, Características, Envío y devoluciones, Reseñas y Preguntas que tienen pestaña y
 * los pinta aquí, cada uno en su panel, con PestanasFicha (la misma pieza del estilo «Pestañas»
 * de la descripción). Sin paneles (ficha sin bloques con pestaña), no pinta nada.
 *
 * Con la descripción en las pestañas, su estilo decide cómo se presenta (`presentacion`): Pestañas
 * (lo de siempre), Acordeón (también en el computador) o apiladas con su título (Texto con «Ver
 * más» y Ficha en tabla). Sin presentación, lo de siempre.
 */

import { CLAVES_SECCION_TIENDA, normalizarPestanasAncla } from '@/lib/website/v2/contrato/seccionesTienda'
import { PestanasFicha, type PestanaFicha, type ResenasPestana } from './PestanasFicha'

export const CONTENT_KEYS = CLAVES_SECCION_TIENDA['product_anchor_nav.tabs']

/**
 * Cómo se presenta el bloque de información: lo decide el estilo de «Descripción de Producto»
 * (`tabs_style`) cuando la descripción va en las pestañas. Sin él, las pestañas de siempre.
 */
export interface PresentacionPestanasFicha {
  /** `pestanas` (lo de siempre), `acordeon` (también en el computador) o `apiladas`. */
  estilo: 'pestanas' | 'acordeon' | 'apiladas'
  /** Acordeón: ¿varias abiertas? Sin elegir, sí (lo de siempre en el celular). */
  variasAbiertas?: boolean
  /** Pestaña abierta al cargar (si tiene contenido). */
  abierta?: string | null
  /** Subrayado de la activa: `texto` = color del texto; sin elegir, el de la tienda. */
  colorTexto?: boolean
}

/** Lo que arma ProductDetailRenderer para este bloque. */
export interface DatosPestanasFicha {
  items: PestanaFicha[]
  resenas: ResenasPestana | null
  presentacion?: PresentacionPestanasFicha | null
}

interface NavAnclasProps {
  content: Record<string, any>
  primaryColor?: string
  data?: { pestanasFicha?: DatosPestanasFicha | null }
}

export function NavAnclas({ content, primaryColor = '#111827', data }: NavAnclasProps) {
  const datos = data?.pestanasFicha
  if (!datos || datos.items.length === 0) return null
  const { sticky, celular } = normalizarPestanasAncla(content)
  const p = datos.presentacion ?? null
  const estilo = p?.estilo ?? 'pestanas'
  return (
    <PestanasFicha
      // `key`: cambiar el estilo o la abierta en el editor se ve en vivo (el estado nace con ellos).
      key={`${estilo}:${p?.abierta ?? ''}`}
      items={datos.items}
      colorActivo={p?.colorTexto ? 'currentColor' : primaryColor}
      celular={celular}
      estilo={estilo}
      variasAbiertas={p?.variasAbiertas ?? true}
      abierta={p?.abierta ?? null}
      medir
      sticky={estilo === 'pestanas' && sticky}
      escuchar
      etiqueta="Información del producto"
      titulos="bloque"
      resenas={datos.resenas}
      marca="data-pestanas-ancla"
    />
  )
}
NavAnclas.CONTENT_KEYS = CONTENT_KEYS
