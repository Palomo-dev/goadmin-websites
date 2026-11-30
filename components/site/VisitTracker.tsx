'use client'

import { useEffect, useRef } from 'react'

interface VisitTrackerProps {
  organizationId: number
  /**
   * Ruta a registrar en lugar de `window.location.pathname`. La usa el checkout para registrar su
   * paso visible como página (/checkout/datos, /checkout/pago): la URL del checkout no cambia de
   * ruta entre pasos (va en `?paso=`), y la analítica del ERP cuenta «llenando datos» y «pagando»
   * por la última página de cada sesión. Misma vía y misma sesión que las demás páginas.
   */
  ruta?: string
  /**
   * Espera (ms) antes de registrar, para no contar un paso que solo se pintó un instante (al
   * cargar, el checkout pasa del paso 1 al de la URL cuando lee el carrito guardado).
   */
  esperaMs?: number
}

/**
 * Componente invisible que registra una visita (page view) en cada
 * navegación del lado del cliente. Genera un session_id persistente
 * en sessionStorage para agrupar page views del mismo usuario.
 *
 * Se renderiza una sola vez en OrganizationLayout y usa el pathname
 * actual para detectar cambios de página. El checkout (que no usa
 * OrganizationLayout) lo monta con `ruta` = su paso visible.
 */
export function VisitTracker({ organizationId, ruta, esperaMs = 0 }: VisitTrackerProps) {
  const lastPathRef = useRef<string>('')

  useEffect(() => {
    const trackVisit = async () => {
      const path = ruta || window.location.pathname
      if (path === lastPathRef.current) return
      lastPathRef.current = path

      // Generar o recuperar session_id
      let sessionId = sessionStorage.getItem('wv_session_id')
      // `nueva`: la sesión se crea aquí mismo, así que esta es la primera página de la visita.
      // El servidor lo usa para `is_new_visitor` sin tener que buscar la sesión en la base.
      const nueva = !sessionId
      if (!sessionId) {
        sessionId = `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`
        sessionStorage.setItem('wv_session_id', sessionId)
      }

      try {
        await fetch('/api/track-visit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            organizationId,
            sessionId,
            nueva,
            pagePath: path,
            referrer: document.referrer || null,
          }),
        })
      } catch {
        // Silencioso — el tracking no debe romper la página
      }
    }

    if (esperaMs > 0) {
      const t = setTimeout(() => void trackVisit(), esperaMs)
      return () => clearTimeout(t)
    }
    trackVisit()
  }, [organizationId, ruta, esperaMs])

  return null
}
