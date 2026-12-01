'use client'

import { useEffect, useRef } from 'react'
import {
  ESPERA_GUARDAR_CARRITO_MS,
  claveStorageCarrito,
  huellaCarrito,
  lineasParaGuardar,
  nuevaClaveCarrito,
  type PasoCarrito,
} from '@/lib/carrito/carritoGuardado'

/**
 * Guarda el carrito del navegador en el servidor (`/api/carrito/guardar`, Figma 3336:98648 fase 3).
 *
 * - Una escritura 4 s después del último cambio, o casi enseguida al cambiar de paso. Nunca por
 *   clic: si nada cambió (misma huella), no se escribe.
 * - Anónimo salvo `recordar.consentimiento` («Recuérdame mi carrito si no termino», sin marcar por
 *   defecto): solo entonces viajan el correo, el celular y el nombre.
 * - La clave del carrito vive en sessionStorage, ligada a la sesión de la analítica (`wv_session_id`).
 * - Nunca rompe el checkout: los errores se ignoran.
 */
function leerStorage(clave: string): string | null {
  try {
    return window.sessionStorage.getItem(clave)
  } catch {
    return null
  }
}

function claveCarrito(subdomain: string): string | null {
  const k = claveStorageCarrito(subdomain)
  const actual = leerStorage(k)
  if (actual) return actual
  try {
    const aleatorio = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)
    const nueva = nuevaClaveCarrito(leerStorage('wv_session_id'), aleatorio)
    window.sessionStorage.setItem(k, nueva)
    return nueva
  } catch {
    return null
  }
}

function enviar(cuerpo: Record<string, unknown>): void {
  try {
    void fetch('/api/carrito/guardar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      keepalive: true,
    }).catch(() => {})
  } catch {
    /* sin red: no importa */
  }
}

export interface RecordarCarritoDatos {
  consentimiento: boolean
  email: string
  phone: string
  nombre: string
}

export function useCarritoGuardado({
  subdomain,
  items,
  paso,
  branchId,
  recordar,
  activo = true,
}: {
  subdomain: string
  items: readonly unknown[]
  paso: PasoCarrito
  branchId: number | null
  recordar?: RecordarCarritoDatos | null
  /** Falso mientras el carrito no se ha leído del navegador o ya se creó el pedido. */
  activo?: boolean
  /** `undefined` (la página /carrito, sin casilla): se conserva el contacto que ya se guardó. */
}): void {
  const ultima = useRef<string | null>(null)
  const ultimoPaso = useRef<PasoCarrito | null>(null)
  const pendiente = useRef<Record<string, unknown> | null>(null)

  const conContacto = recordar?.consentimiento ? { email: recordar.email.trim(), phone: recordar.phone.trim(), nombre: recordar.nombre.trim() } : null
  const { items: lineas } = lineasParaGuardar(items)
  const huella = huellaCarrito({ items: lineas, paso, recordar: conContacto, branchId })

  useEffect(() => {
    if (!activo || lineas.length === 0 || huella === ultima.current) return
    const cartKey = claveCarrito(subdomain)
    if (!cartKey) return
    const cuerpo: Record<string, unknown> = {
      cartKey,
      sessionId: leerStorage('wv_session_id'),
      paso,
      branchId,
      items: lineas,
      ...(recordar === undefined ? {} : { consentimiento: !!conContacto }),
      ...(conContacto ? { recordar: conContacto } : {}),
      pagina: typeof window !== 'undefined' ? window.location.pathname : null,
    }
    pendiente.current = cuerpo
    const cambioDePaso = ultimoPaso.current !== null && ultimoPaso.current !== paso
    const t = window.setTimeout(() => {
      ultima.current = huella
      ultimoPaso.current = paso
      pendiente.current = null
      enviar(cuerpo)
    }, cambioDePaso ? 300 : ESPERA_GUARDAR_CARRITO_MS)
    if (ultimoPaso.current === null) ultimoPaso.current = paso
    return () => window.clearTimeout(t)
    // `huella` resume items, paso, sede y contacto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [huella, activo, subdomain])

  // Al salir de la página, lo pendiente sale de una vez (keepalive).
  useEffect(() => {
    const salir = () => {
      if (pendiente.current) {
        enviar(pendiente.current)
        pendiente.current = null
      }
    }
    window.addEventListener('pagehide', salir)
    return () => window.removeEventListener('pagehide', salir)
  }, [])
}

/** El pedido salió de este carrito: queda «recuperado» y el próximo carrito usa otra clave. */
export function marcarCarritoRecuperado(subdomain: string, pedidoId: string | null | undefined): void {
  if (typeof window === 'undefined' || typeof pedidoId !== 'string' || !pedidoId) return
  const k = claveStorageCarrito(subdomain)
  const cartKey = leerStorage(k)
  if (!cartKey) return
  enviar({ cartKey, pedidoId })
  try {
    window.sessionStorage.removeItem(k)
  } catch {
    /* nada */
  }
}
