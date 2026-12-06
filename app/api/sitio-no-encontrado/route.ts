import { NextResponse, type NextRequest } from 'next/server'
import { CABECERA_CACHE_PORTADA, CACHE_PORTADA_NO_GUARDAR } from '@/lib/site/cachePortada'

/**
 * 404 de un host sin tienda, con `Vercel-CDN-Cache-Control: no-store`.
 * El middleware reescribe aquí la portada (`/`) de esos hosts; la URL del visitante
 * no cambia. Es una Function: esta cabecera gana a la caché de 30 s de next.config.js.
 */
export const dynamic = 'force-dynamic'

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function htmlSitioNoEncontrado(host: string): string {
  const sitio = host
    ? `El sitio «${escaparHtml(host)}» no existe o no está disponible.`
    : 'El sitio que buscas no existe o no está disponible.'
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Sitio no encontrado</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: linear-gradient(to bottom right, #eff6ff, #fff); color: #111827; }
    main { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1rem; }
    .caja { text-align: center; max-width: 28rem; }
    .logo { width: 5rem; height: 5rem; background: #2563eb; border-radius: 1rem; display: flex; align-items: center; justify-content: center; margin: 0 auto 1.5rem; color: #fff; font-weight: 700; font-size: 1.875rem; }
    h1 { font-size: 2.25rem; margin: 0 0 1rem; }
    p { color: #4b5563; margin: 0 0 2rem; }
    a { display: block; width: 100%; box-sizing: border-box; background: #2563eb; color: #fff; text-decoration: none; padding: 0.75rem 1rem; border-radius: 0.5rem; font-weight: 600; }
    a:hover { background: #1d4ed8; }
    .nota { margin-top: 0.75rem; font-size: 0.875rem; color: #6b7280; }
  </style>
</head>
<body>
  <main>
    <div class="caja">
      <div class="logo">GO</div>
      <h1>Sitio no encontrado</h1>
      <p>${sitio}</p>
      <a href="https://app.goadmin.io" rel="noopener noreferrer">Ir a GO Admin ERP</a>
      <p class="nota">¿Tienes una cuenta? Inicia sesión en el panel de administración para configurar tu sitio web.</p>
    </div>
  </main>
</body>
</html>`
}

function hostDeLaPeticion(request: NextRequest): string {
  const custom = request.headers.get('x-custom-domain')
  if (custom) return custom
  const sub = request.headers.get('x-subdomain')
  if (sub) return `${sub}.goadmin.io`
  const host = request.headers.get('host') || ''
  return host.split(':')[0] || ''
}

function respuesta(request: NextRequest): NextResponse {
  return new NextResponse(htmlSitioNoEncontrado(hostDeLaPeticion(request)), {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-cache, no-store, max-age=0, must-revalidate',
      [CABECERA_CACHE_PORTADA]: CACHE_PORTADA_NO_GUARDAR,
      'X-Robots-Tag': 'noindex, nofollow',
    },
  })
}

export function GET(request: NextRequest) {
  return respuesta(request)
}

export function HEAD(request: NextRequest) {
  const r = respuesta(request)
  return new NextResponse(null, { status: r.status, headers: r.headers })
}
