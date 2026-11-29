'use client'

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** Ancho mínimo de la barra del buscador en una fila del encabezado de escritorio. */
export const ANCHO_MINIMO_BARRA = 240

/** «Barra compacta» (mini) en la fila: `w-36` más su `mx-4` cuando la plantilla deja margen. */
export const ANCHO_MINIMO_MINI = 144 + 32

/**
 * Margen anti‑vaivén: con la barra abajo, solo se prueba subirla si en la fila sobra el mínimo de
 * la barra más esto (cubre el `mx-4`/`gap` de la barra y el redondeo de los anchos).
 */
export const MARGEN_SUBIR = 32

/**
 * Lo que el hook lee del DOM. Separado para poder probar la decisión sin navegador
 * (scripts/verify-buscador.mjs simula una fila de 1248 px).
 */
export interface MedidorFila {
  /** Ancho de la fila (`clientWidth`). */
  ancho(): number
  /** Espacio que queda en la fila para la barra, sin contar la barra (ver `espacioLibreFila`). */
  libre(): number
  /** Ancho mínimo real de la barra en la fila (la «mega» suma su selector y su botón). */
  minimoBarra(): number
  /** Hay barra dentro de la fila (estando arriba). */
  hayBarraEnFila(): boolean
  /** Con la barra en la fila: queda < 240 px, el menú tendría que recortar o la fila desborda. */
  noCabe(): boolean
}

/**
 * Decide si la barra va en la fila o abajo. `poner` cambia el estado; en el navegador es síncrono
 * (flushSync), así que al probar arriba se mide en el mismo cuadro y, si no cabe, se vuelve abajo
 * antes de pintar (no hay vaivén visible).
 */
export class ControlBarra {
  abajo = false
  /** Ancho de la fila cuando bajó: si la fila se pone más ancha, se prueba arriba (regla de antes). */
  umbral: number | null = null
  /** Espacio libre con el que se probó arriba y no cupo: no se vuelve a probar con eso o menos. */
  libreFallido: number | null = null
  /** Última subida por espacio libre: si baja enseguida sin que el espacio cambie, fue un intento fallido. */
  private intento: number | null = null

  reiniciar() {
    this.abajo = false
    this.umbral = null
    this.libreFallido = null
    this.intento = null
  }

  medir(m: MedidorFila, poner: (abajo: boolean) => void) {
    if (!this.abajo) {
      if (m.hayBarraEnFila() && m.noCabe()) {
        const ancho = m.ancho()
        // Bajó justo después de subir y el espacio no se achicó (p. ej. el menú marcó que recortaría
        // un cuadro después): aquel intento no cabía; no se repite con el mismo espacio.
        if (this.intento !== null && m.libre() >= this.intento - 1) this.libreFallido = this.intento
        this.intento = null
        this.umbral = ancho
        this.abajo = true
        poner(true)
      }
      return
    }
    const ancho = m.ancho()
    const libre = m.libre()
    const porAncho = this.umbral !== null && ancho > this.umbral + 1
    const porEspacio = libre >= m.minimoBarra() + MARGEN_SUBIR && (this.libreFallido === null || libre > this.libreFallido + 1)
    if (!porAncho && !porEspacio) return
    this.abajo = false
    poner(false)
    if (m.hayBarraEnFila() && m.noCabe()) {
      // Al subir vuelve a no caber en el mismo cuadro: se queda abajo con el umbral nuevo.
      this.abajo = true
      this.umbral = m.ancho()
      this.libreFallido = libre
      this.intento = null
      poner(true)
      return
    }
    this.umbral = null
    this.libreFallido = null
    this.intento = libre
  }
}

const SELECTOR_BARRA = '[data-buscador]:not([data-buscador="icon_overlay"])'

const px = (v: string | null | undefined) => parseFloat(v || '0') || 0
const visibles = (el: Element) => (Array.from(el.children) as HTMLElement[]).filter((c) => c.offsetParent !== null && getComputedStyle(c).position !== 'absolute' && getComputedStyle(c).position !== 'fixed')
const esBarra = (el: Element) => el.matches(SELECTOR_BARRA)
const crece = (el: Element) => px(getComputedStyle(el).flexGrow) > 0
const margenes = (el: Element) => {
  const cs = getComputedStyle(el)
  return px(cs.marginLeft) + px(cs.marginRight)
}
const relleno = (el: Element) => {
  const cs = getComputedStyle(el)
  return px(cs.paddingLeft) + px(cs.paddingRight)
}

/** Lo que de verdad ocupa el contenido de una caja que crece (`flex-1`), sin la barra. */
function contenido(el: HTMLElement): number {
  const hijos = visibles(el).filter((c) => !esBarra(c))
  const gap = px(getComputedStyle(el).columnGap)
  return hijos.reduce((t, c) => t + anchoPropio(c), 0) + gap * Math.max(0, hijos.length - 1) + relleno(el)
}

/** Ancho que necesita un hijo de la fila: el menú, su ancho natural (`data-nav-natural`, sin «Más»). */
function anchoPropio(c: HTMLElement): number {
  const natural = c.getAttribute('data-nav-natural')
  if (natural !== null && natural !== '') return px(natural) + relleno(c) + margenes(c)
  if (crece(c)) return contenido(c) + margenes(c)
  return c.getBoundingClientRect().width + margenes(c)
}

/**
 * Espacio libre real de la fila para la barra = ancho de la fila − lo que ocupan sus hijos visibles
 * (logo, menú con su ancho natural, caja de íconos, botones) − los huecos (`column-gap`).
 * Una caja que crece (`flex-1`) cuenta lo que ocupa su contenido, no su caja. Si la barra entra en
 * la caja de los íconos (encabezado centrado: `flex-1 | logo | flex-1 [barra íconos]`), el hueco que
 * suma es el de esa caja; si no, la barra entra como un hijo más de la fila.
 */
export function espacioLibreFila(fila: HTMLElement): number {
  const cs = getComputedStyle(fila)
  const gap = px(cs.columnGap)
  const interior = fila.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight)
  const hijos = visibles(fila).filter((c) => !esBarra(c))
  const ocupado = hijos.reduce((t, c) => t + anchoPropio(c), 0)
  const anfitrion = hijos.find((c) => crece(c) && c.getAttribute('data-nav-natural') === null && c.querySelector('[data-acciones-encabezado]'))
  if (!anfitrion) return interior - ocupado - gap * hijos.length
  return interior - ocupado - gap * Math.max(0, hijos.length - 1) - px(getComputedStyle(anfitrion).columnGap)
}

/** Medidor del DOM real de una fila del encabezado. */
export function medidorDom(fila: HTMLElement): MedidorFila {
  const barraFila = () => fila.querySelector(SELECTOR_BARRA) as HTMLElement | null
  const barraAbajo = () => (fila.parentElement?.querySelector(`:scope > [data-barra-abajo] ${SELECTOR_BARRA}`) as HTMLElement | null) ?? null
  return {
    ancho: () => fila.clientWidth,
    libre: () => espacioLibreFila(fila),
    hayBarraEnFila: () => !!barraFila(),
    minimoBarra: () => {
      const b = barraFila() ?? barraAbajo()
      if (!b) return ANCHO_MINIMO_BARRA
      if (b.dataset.buscador === 'mini') return ANCHO_MINIMO_MINI
      if (b.dataset.buscador === 'mega') {
        // «Buscador grande»: selector + campo + botón. El campo pide 240 px; lo demás, lo que mide.
        const campo = b.querySelector('input') as HTMLElement | null
        const extra = campo ? Math.max(0, b.getBoundingClientRect().width - campo.getBoundingClientRect().width) : 0
        return ANCHO_MINIMO_BARRA + extra
      }
      return ANCHO_MINIMO_BARRA
    },
    noCabe: () => {
      const barra = barraFila()
      if (!barra) return false
      // «Barra compacta» (mini) es chica a propósito: solo baja si la fila desborda.
      const mini = barra.dataset.buscador === 'mini'
      // «Buscador grande» (mega): cuenta el campo, no el conjunto con el selector y el botón.
      const campo = barra.dataset.buscador === 'mega' ? (barra.querySelector('input') as HTMLElement | null) ?? barra : barra
      const barraChica = !mini && !!campo && campo.getBoundingClientRect().width < ANCHO_MINIMO_BARRA - 0.5
      const navRecorta = !mini && !!fila.querySelector('nav[data-nav-recorta]')
      const desborda = fila.scrollWidth > fila.clientWidth + 1
      return barraChica || navRecorta || desborda
    },
  }
}

/**
 * Regla común de los encabezados de escritorio con la barra del buscador en una fila con logo,
 * menú, íconos y botones: la barra nunca se aplasta ni recorta el menú.
 * Baja a una segunda fila de ancho completo si en la fila:
 * - la barra quedaría por debajo de 240px, o
 * - el menú tendría que mandar enlaces a «Más» (`data-nav-recorta`, lo marca NavList), o
 * - la fila desborda.
 * Estando abajo vuelve a la fila cuando el espacio libre real de la fila (sin la barra, con el menú
 * a su ancho natural `data-nav-natural`) alcanza su mínimo + 32 px, o cuando la fila se ensancha
 * más que cuando bajó. Si al subir no cabe, se queda abajo en el mismo cuadro y no lo vuelve a
 * probar con el mismo espacio (sin vaivén). Una medida por cuadro (requestAnimationFrame).
 * Vuelve a medir si la fila o un hijo cambia de ancho, llega la fuente, el menú se marca o cambian
 * los íconos (`[data-acciones-encabezado]`, p. ej. al reordenarlos en la vista previa del editor).
 * La lupa no cuenta. «Barra compacta» (`mini`) es chica a propósito: solo baja si la fila desborda,
 * y en la segunda fila se pinta como barra normal a todo el ancho. En el celular no hace nada.
 */
export function useBarraAbajo(filaRef: RefObject<HTMLElement | null>, activa: boolean): boolean {
  const [abajo, setAbajo] = useState(false)
  const control = useRef<ControlBarra | null>(null)
  if (!control.current) control.current = new ControlBarra()
  const efecto = typeof window === 'undefined' ? useEffect : useLayoutEffect
  efecto(() => {
    const ctl = control.current!
    if (!activa) {
      ctl.reiniciar()
      setAbajo(false)
      return
    }
    const fila = filaRef.current
    if (!fila) return
    const m = medidorDom(fila)
    // Fuera del efecto (en el cuadro) el cambio es síncrono para medir la fila con la barra arriba
    // antes de pintar; dentro del efecto inicial, setState de siempre (ya es antes de pintar).
    let sincrono = false
    const poner = (v: boolean) => {
      if (sincrono) flushSync(() => setAbajo(v))
      else setAbajo(v)
    }
    const medir = () => {
      if (window.innerWidth < 768) return
      ctl.medir(m, poner)
    }
    const ro = new ResizeObserver(() => programar())
    const observados = new Set<Element>()
    const moAcciones = new MutationObserver(() => programar())
    let acciones: Element | null = null
    // Los hijos de la fila cambian de ancho sin que la fila cambie (la fuente que llega tarde,
    // el menú que manda enlaces a «Más», los íconos): también se vuelve a medir entonces.
    const sincronizar = () => {
      for (const c of Array.from(fila.children)) if (!observados.has(c)) { ro.observe(c); observados.add(c) }
      for (const c of Array.from(observados)) if (c.parentElement !== fila) { ro.unobserve(c); observados.delete(c) }
      const a = fila.querySelector('[data-acciones-encabezado]')
      if (a !== acciones) {
        moAcciones.disconnect()
        if (acciones) ro.unobserve(acciones)
        acciones = a
        if (a) {
          moAcciones.observe(a, { childList: true, subtree: true })
          ro.observe(a)
        }
      }
    }
    let cuadro = 0
    let vivo = true
    function programar() {
      if (cuadro || !vivo) return
      cuadro = requestAnimationFrame(() => {
        cuadro = 0
        if (!vivo) return
        sincronizar()
        sincrono = true
        try { medir() } finally { sincrono = false }
      })
    }
    medir()
    ro.observe(fila)
    sincronizar()
    document.fonts?.ready.then(() => programar())
    // NavList marca `data-nav-recorta`/`data-nav-natural` después de medir; los hijos de la fila
    // cambian (la barra sube o baja); y en la caja de íconos se agregan, quitan o reordenan íconos.
    const moNav = new MutationObserver(() => programar())
    moNav.observe(fila, { subtree: true, attributes: true, attributeFilter: ['data-nav-recorta', 'data-nav-natural'] })
    const moFila = new MutationObserver(() => programar())
    moFila.observe(fila, { childList: true })
    window.addEventListener('resize', programar)
    return () => {
      vivo = false
      if (cuadro) cancelAnimationFrame(cuadro)
      ro.disconnect()
      moNav.disconnect()
      moFila.disconnect()
      moAcciones.disconnect()
      window.removeEventListener('resize', programar)
    }
  }, [activa])
  return abajo
}
