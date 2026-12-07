import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { MARCA_SESION_CORTA, opcionesCookieSesion } from '@/lib/auth/sesionCorta'
import { esSlugReservado } from '@/lib/outlet/rutaSitio'
import {
  CABECERA_SONDA,
  CODIGO_REDIRECCION,
  sondearPrincipal,
  hostDestinoRedireccion,
  principalPropio,
  rutaSinRedireccion,
  type DominioDeOrg,
  type FormaPrincipal,
} from '@/lib/site/redireccionPrincipal'
import { CacheResistente, FALLO } from '@/lib/middleware/cacheResistente'
import { conTope, crearFetchConTiempo, crearPresupuesto, restante, type PresupuestoBase } from '@/lib/supabase/fetchConTiempo'
import { MW_CONSULTA_MS, MW_GET_USER_MS, MW_PRESUPUESTO_BD_MS, MW_SONDA_MS, traeCookieSesion } from '@/lib/middleware/tiempos'
import { CABECERA_CACHE_PORTADA, CACHE_PORTADA_NO_GUARDAR, RUTA_SITIO_NO_ENCONTRADO } from '@/lib/site/cachePortada'

// Dominios del sistema donde se sirven los sitios de organizaciones.
// Se comparan contra el host completo (no por número de etiquetas) para
// soportar TLDs con múltiples partes (ej: goadmin.co.uk = 3 etiquetas).
const SYSTEM_DOMAINS = ['goadmin.co.uk', 'goadmin.io']

/**
 * Devuelve el system domain que matchea el hostname (o null si no hay match).
 * Se elige el match más largo para que un TLD compuesto prevalezca.
 */
function matchSystemDomain(hostname: string): string | null {
  let best: string | null = null
  for (const d of SYSTEM_DOMAINS) {
    if (hostname === d || hostname.endsWith(`.${d}`)) {
      if (!best || d.length > best.length) best = d
    }
  }
  return best
}

// --- Cliente de LECTURA para resolver host, dominio y sede (sin la sesión del visitante) ---
// Incidente 2026-12-06 19:15–19:21 COT: la portada de org 358 dio «Sitio no encontrado». Estas
// consultas salían por el cliente con cookies (el que refresca la sesión): con un visitante
// logueado, PostgREST recibía `apikey` de servicio pero `Authorization` = el JWT del visitante
// (rol `authenticated`), aplicaba el RLS (organization_domains solo la ven los miembros de su
// organización) y respondía `[]` con 200. El middleware lo tomó por «el host no existe» y lo
// guardó 5 min. Ahora toda resolución de host usa este cliente: service role, SIN cookies ni
// sesión, con el mismo fetch con tiempo límite y presupuesto. El cliente con cookies solo hace
// `getUser()`. Se crea perezosamente: con las cachés vigentes no se construye nunca.
type ClienteLectura = () => SupabaseClient | null

function crearClienteLectura(presupuesto: PresupuestoBase): ClienteLectura {
  let cliente: SupabaseClient | null | undefined
  return () => {
    if (cliente !== undefined) return cliente
    const clave = process.env.SUPABASE_SERVICE_ROLE_KEY
    // Sin la clave de servicio no hay forma de leer el host sin RLS: NO se usa la anon ni la
    // sesión (daría vacío falso); las consultas devuelven FALLO y la petición sigue (fail open).
    cliente = clave
      ? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, clave, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: { fetch: crearFetchConTiempo({ ms: MW_CONSULTA_MS, origen: 'middleware', presupuesto }) },
        })
      : null
    return cliente
  }
}

// --- Caché en memoria para resolveBranchOrgByCustomDomain ---
// El middleware corre en Edge; la misma instancia atiende múltiples requests,
// así que este caché module-level evita repetir las 2 queries por cada request.
// TTL de 5 min (configurable via BRANCH_DOMAIN_CACHE_TTL_MS).
// Tamaño máximo para evitar memory leaks en instancias long-lived.
const BRANCH_DOMAIN_CACHE_TTL_MS = Number(process.env.BRANCH_DOMAIN_CACHE_TTL_MS) || 5 * 60 * 1000
const BRANCH_DOMAIN_CACHE_MAX = 500
// Valor: { orgIdentifier } o null (el host no es dominio de sede, también se guarda el TTL completo).
const branchDomainCache = new CacheResistente<{ orgIdentifier: string } | null>({
  nombre: 'branchDomainCache', ttlMs: BRANCH_DOMAIN_CACHE_TTL_MS, max: BRANCH_DOMAIN_CACHE_MAX,
})

/**
 * Lookup de org desde un dominio custom de branch.
 * Flujo: branches.custom_domain = host → organization_id → organizations.subdomain.
 * Devuelve { orgIdentifier } o null si no hay match (o si la base falla y no hay valor anterior).
 */
async function resolveBranchOrgByCustomDomain(
  cliente: ClienteLectura,
  host: string,
): Promise<{ orgIdentifier: string } | null> {
  return branchDomainCache.obtener(host, async () => {
    const supabase = cliente()
    if (!supabase) return FALLO
    const { data: branch, error } = await supabase
      .from('branches')
      .select('organization_id')
      .eq('custom_domain', host)
      .eq('is_web_published', true)
      .maybeSingle()
    if (error) return FALLO
    if (!branch?.organization_id) return null

    const { data: org, error: errorOrg } = await supabase
      .from('organizations')
      .select('subdomain')
      .eq('id', branch.organization_id)
      .maybeSingle()
    if (errorOrg) return FALLO
    if (!org?.subdomain) return null
    return { orgIdentifier: org.subdomain as string }
  })
}

// --- Sede por prefijo de ruta (/sede-norte/checkout → /checkout + x-outlet-path) ---
// Sin la reescritura, /<sede>/checkout, /<sede>/productos/1, /<sede>/carrito… caían en el
// catch-all con otro slug o en la ruta global, leían el carrito global y cobraban como sitio
// principal. Se reescribe SOLO si el primer segmento es el slug de una sede publicada de la
// organización del host; getOrgContext lo valida otra vez contra la BD.
//
// Coste: UNA consulta global (todas las sedes publicadas con slug; 0 filas el 2026-10-06)
// cada SEDES_RUTA_TTL_MS por instancia. Solo si el segmento coincide con alguna sede y el
// host es un dominio propio se consulta además organization_domains (cacheado igual).
const SEDES_RUTA_TTL_MS = Number(process.env.SEDES_RUTA_CACHE_TTL_MS) || 60 * 1000
type SedeRuta = { organizationId: number; subdomain: string | null }
const sedesRutaCache = new CacheResistente<Map<string, SedeRuta[]>>({ nombre: 'sedesRutaCache', ttlMs: SEDES_RUTA_TTL_MS })
const orgPorDominioCache = new CacheResistente<number | null>({
  nombre: 'orgPorDominioCache', ttlMs: SEDES_RUTA_TTL_MS, max: BRANCH_DOMAIN_CACHE_MAX,
})

async function sedesPublicadasPorSlug(
  cliente: ClienteLectura,
): Promise<Map<string, SedeRuta[]>> {
  const porSlug = await sedesRutaCache.obtener('todas', async () => {
    const supabase = cliente()
    if (!supabase) return FALLO
    const { data, error } = await supabase
      .from('branches')
      .select('slug, organization_id, organizations!branches_organization_id_fkey(subdomain)')
      .eq('is_web_published', true)
      .not('slug', 'is', null)
    if (error) {
      // Fallo de BD: no se reescribe (comportamiento anterior); la caché sirve el último valor bueno.
      console.error('[middleware] No se pudieron leer las sedes publicadas', error.message)
      return FALLO
    }
    const mapa = new Map<string, SedeRuta[]>()
    for (const fila of (data ?? []) as { slug: string | null; organization_id: number; organizations: { subdomain: string | null } | { subdomain: string | null }[] | null }[]) {
      if (!fila.slug) continue
      const org = Array.isArray(fila.organizations) ? fila.organizations[0] : fila.organizations
      const clave = fila.slug.toLowerCase()
      mapa.set(clave, [...(mapa.get(clave) ?? []), {
        organizationId: fila.organization_id,
        subdomain: org?.subdomain?.toLowerCase() ?? null,
      }])
    }
    return mapa
  })
  return porSlug ?? new Map()
}

async function orgDeDominio(
  cliente: ClienteLectura,
  host: string,
): Promise<number | null> {
  return orgPorDominioCache.obtener(host, async () => {
    const supabase = cliente()
    if (!supabase) return FALLO
    const { data, error } = await supabase
      .from('organization_domains')
      .select('organization_id')
      .eq('host', host)
      .eq('is_active', true)
      .eq('status', 'verified')
      .maybeSingle()
    if (error) return FALLO
    return (data as { organization_id: number } | null)?.organization_id ?? null
  })
}

// --- Redirección al dominio principal propio (lib/site/redireccionPrincipal.ts) ---
// Dominios de la organización por host y forma del principal (sonda), en memoria por instancia:
// como mucho 2 consultas por host y una sonda por principal cada REDIRECCION_TTL_MS.
const REDIRECCION_TTL_MS = Number(process.env.REDIRECCION_PRINCIPAL_TTL_MS) || 5 * 60 * 1000
type DominiosDelHost = { dominios: DominioDeOrg[]; esSede: boolean; existe: boolean }
// «El host no existe» se guarda solo HOST_INEXISTENTE_TTL_MS (nunca los 5 min de un «sí existe»):
// una tienda recién creada o un vacío raro no deja a nadie en «Sitio no encontrado» minutos.
const HOST_INEXISTENTE_TTL_MS = 20_000
const dominiosPorHostCache = new CacheResistente<DominiosDelHost>({
  nombre: 'dominiosPorHostCache', ttlMs: REDIRECCION_TTL_MS, max: BRANCH_DOMAIN_CACHE_MAX,
  ttlPorValor: (v) => (v.existe ? undefined : HOST_INEXISTENTE_TTL_MS),
})
// Valor: la forma, o null = «el principal no sirve la tienda» (respuesta real de la sonda).
const formaPrincipalCache = new CacheResistente<FormaPrincipal | null>({
  nombre: 'formaPrincipalCache', ttlMs: REDIRECCION_TTL_MS, max: BRANCH_DOMAIN_CACHE_MAX,
})

/**
 * Organización del host (y si es dominio de una sede). `FALLO` = error o tiempo agotado de la base.
 * `organizationId: null` = la consulta respondió sin filas.
 */
async function leerOrgDelHost(
  supabase: SupabaseClient,
  tenant: { subdomain: string | null; customDomainHost: string | null },
): Promise<{ organizationId: number | null; esSede: boolean } | typeof FALLO> {
  if (tenant.customDomainHost) {
    const { data, error } = await supabase
      .from('organization_domains')
      .select('organization_id, branch_id')
      .eq('host', tenant.customDomainHost)
      .eq('is_active', true)
      .eq('status', 'verified')
      .maybeSingle()
    if (error) return FALLO
    const fila = data as { organization_id: number; branch_id: number | null } | null
    return {
      organizationId: fila?.organization_id ?? null,
      esSede: fila?.branch_id !== null && fila?.branch_id !== undefined,
    }
  }
  if (tenant.subdomain) {
    const { data, error } = await supabase
      .from('organizations')
      .select('id')
      .eq('subdomain', tenant.subdomain.toLowerCase())
      .maybeSingle()
    if (error) return FALLO
    return { organizationId: (data as { id: number } | null)?.id ?? null, esSede: false }
  }
  return { organizationId: null, esSede: false }
}

/**
 * Dominios activos de la organización del host. null = fallo de la base (no se redirige, no se
 * reescribe a «no encontrado»).
 *
 * Un resultado sin filas NO se da por «no existe» a la primera: se repite UNA vez la consulta con
 * el mismo cliente de servicio y solo si también viene vacía se responde `existe: false` (que se
 * guarda unos segundos, no 5 min). Mientras tanto la caché sigue sirviendo el último «sí existe»
 * (CacheResistente conserva el valor bueno si la 2.ª consulta falla). Sin SUPABASE_SERVICE_ROLE_KEY
 * o con un error/tiempo agotado: FALLO (fail open).
 */
async function dominiosDelHost(
  cliente: ClienteLectura,
  tenant: { subdomain: string | null; customDomainHost: string | null },
): Promise<DominiosDelHost | null> {
  const clave = tenant.customDomainHost ? `d:${tenant.customDomainHost}` : `s:${(tenant.subdomain || '').toLowerCase()}`
  return dominiosPorHostCache.obtener(clave, async () => {
    const supabase = cliente()
    if (!supabase) return FALLO
    let lectura = await leerOrgDelHost(supabase, tenant)
    if (lectura === FALLO) return FALLO
    if (lectura.organizationId === null) {
      // Vacío: confirmar con una 2.ª consulta antes de dar el host por inexistente.
      lectura = await leerOrgDelHost(supabase, tenant)
      if (lectura === FALLO) return FALLO
    }
    const { organizationId, esSede } = lectura
    let dominios: DominioDeOrg[] = []
    if (organizationId !== null && !esSede) {
      const { data, error } = await supabase
        .from('organization_domains')
        .select('host, domain_type, status, is_primary, is_active, updated_at, misconfigured, branch_id')
        .eq('organization_id', organizationId)
        .eq('is_active', true)
      if (error) return FALLO
      dominios = ((data ?? []) as Array<Record<string, unknown>>).map((d) => ({
        host: String(d.host ?? ''),
        domainType: String(d.domain_type ?? ''),
        status: String(d.status ?? ''),
        isPrimary: d.is_primary === true,
        isActive: d.is_active === true,
        updatedAt: (d.updated_at as string | null) ?? null,
        misconfigured: d.misconfigured === true,
        branchId: (d.branch_id as number | null) ?? null,
      }))
    }
    return { dominios, esSede, existe: organizationId !== null }
  })
}

/**
 * Forma del principal (sonda), cacheada. Como mucho UNA sonda de MW_SONDA_MS por petición y
 * dentro del presupuesto de la petición. Si la sonda no alcanza a responder (tiempo agotado,
 * presupuesto, red), se sirve la forma anterior o, sin ella, no se redirige durante unos segundos.
 */
async function formaCacheada(principal: string, presupuesto: PresupuestoBase): Promise<FormaPrincipal | null> {
  return formaPrincipalCache.obtener(principal, async () => {
    const tiempo = Math.min(MW_SONDA_MS, restante(presupuesto))
    if (tiempo <= 0) {
      console.warn('[middleware] timeout sonda principal 0 (presupuesto agotado)')
      return FALLO
    }
    const r = await sondearPrincipal(principal, fetch, tiempo)
    if (r.estado === 'sin-respuesta') {
      console.warn(`[middleware] timeout sonda principal ${tiempo}`)
      return FALLO
    }
    if (r.forma === null) console.warn('[middleware] El dominio principal no sirve la tienda: no se redirige hacia él')
    return r.forma
  })
}

/** Host del principal al que redirigir esta petición, o null (se atiende aquí, como antes). */
async function destinoAlPrincipal(
  cliente: ClienteLectura,
  request: NextRequest,
  tenant: { subdomain: string | null; customDomainHost: string | null },
  presupuesto: PresupuestoBase,
): Promise<string | null> {
  try {
    const datos = await dominiosDelHost(cliente, tenant)
    if (!datos || datos.esSede) return null
    const principal = principalPropio(datos.dominios)
    if (!principal) return null
    const host = (request.headers.get('host') || '').toLowerCase().replace(/:\d+$/, '')
    // Visita al propio principal (lo normal): sin sonda.
    if (host === principal) return null
    return hostDestinoRedireccion({
      host,
      metodo: request.method,
      pathname: request.nextUrl.pathname,
      dominios: datos.dominios,
      esSede: false,
      forma: await formaCacheada(principal, presupuesto),
    })
  } catch (err) {
    console.error('[middleware] Redirección al principal omitida:', err instanceof Error ? err.message : String(err))
    return null
  }
}

/**
 * Slug de sede del primer segmento de la ruta, si es una sede publicada de la organización
 * del host. `null` en cualquier otro caso (y entonces nada cambia).
 */
async function sedeDelPrefijo(
  cliente: ClienteLectura,
  pathname: string,
  tenant: { subdomain: string | null; customDomainHost: string | null },
): Promise<{ slug: string; resto: string } | null> {
  const [, primero = '', ...resto] = pathname.split('/')
  if (!primero || esSlugReservado(primero) || !/^[a-z0-9-]+$/i.test(primero)) return null
  const candidatas = (await sedesPublicadasPorSlug(cliente)).get(primero.toLowerCase())
  if (!candidatas || candidatas.length === 0) return null
  let coincide = false
  if (tenant.customDomainHost) {
    const organizationId = await orgDeDominio(cliente, tenant.customDomainHost)
    coincide = organizationId !== null && candidatas.some((c) => c.organizationId === organizationId)
  } else if (tenant.subdomain) {
    const sub = tenant.subdomain.toLowerCase()
    coincide = candidatas.some((c) => c.subdomain === sub)
  }
  return coincide ? { slug: primero.toLowerCase(), resto: `/${resto.join('/')}` } : null
}

// Cabeceras de sede que SOLO este middleware puede poner. Las que traiga la petición se
// descartan: si no, `curl -H 'x-outlet-path: <slug>' /checkout` hacía que getOrgContext
// resolviera esa sede (y el branchId del pedido) sin que estuviera en la URL, y una CDN que
// cachea por URL podía guardar la versión «de sede» de /checkout o de la home.
// (En localhost la simulación con x-outlet-subdomain sigue: se lee de la petición original
// y se vuelve a poner en la respuesta más abajo.)
const CABECERAS_SEDE = ['x-outlet-path', 'x-outlet-subdomain', 'x-custom-outlet-domain'] as const

function cabecerasSinSede(request: NextRequest): Headers {
  const cabeceras = new Headers(request.headers)
  for (const nombre of CABECERAS_SEDE) cabeceras.delete(nombre)
  return cabeceras
}

export async function middleware(request: NextRequest) {
  const url = request.nextUrl.clone()
  const hostname = request.headers.get('host') || ''
  
  // Ignorar rutas de assets estáticos (pero NO /api, para que auth funcione).
  // /sitemap.xml y /robots.txt sí pasan: son por organización y necesitan las cabeceras del host.
  const esArchivoPorHost = url.pathname === '/sitemap.xml' || url.pathname === '/robots.txt'
  // /vista-previa/<carga>.<firma>: el token lleva un punto pero no es un archivo. Si se
  // tomaba por archivo salía de aquí sin `x-subdomain`, la página no resolvía la organización
  // del host y respondía 404 a todo enlace de vista previa.
  const esVistaPrevia = url.pathname.startsWith('/vista-previa/')
  // El navegador pide /favicon.ico aunque el HTML apunte a /api/favicon. No hay archivo
  // estático: si se ignorara por el punto, la pestaña se queda con el icono genérico.
  const esFavicon = url.pathname === '/favicon.ico'
  if (
    url.pathname.startsWith('/_next') ||
    url.pathname.startsWith('/static') ||
    (url.pathname.includes('.') && !esArchivoPorHost && !esVistaPrevia && !esFavicon)
  ) {
    return NextResponse.next()
  }

  // Favoritos: la página es pública (/favoritos, Figma 2764:61164). La ruta vieja de la cuenta
  // redirige antes de que el layout de /mi-cuenta mande a iniciar sesión. Conserva el prefijo de
  // sede (`/<sede>/mi-cuenta/favoritos` → `/<sede>/favoritos`) y la consulta.
  if (/\/mi-cuenta\/favoritos\/?$/.test(url.pathname)) {
    const destino = request.nextUrl.clone()
    destino.pathname = url.pathname.replace(/\/mi-cuenta\/favoritos\/?$/, '/favoritos')
    return NextResponse.redirect(destino, 308)
  }

  // --- Refresco de sesión Supabase Auth ---
  // Esto mantiene las cookies de sesión JWT válidas entre requests
  // Se reenvían las cabeceras de la petición sin las de sede (cabecerasSinSede).
  let supabaseResponse = NextResponse.next({ request: { headers: cabecerasSinSede(request) } })

  // Usar service role key si disponible (la anon key falla en runtime de Vercel)
  // Sin service role, la resolución de dominios de sucursal no encuentra filas
  // (RLS no abre branches/organizations a anon): se registra en lugar de fallar
  // en silencio. No se lanza aquí para no tumbar cada request del sitio.
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error('[middleware] Falta SUPABASE_SERVICE_ROLE_KEY: no se puede resolver el host sin RLS; la petición sigue sin redirigir ni reescribir a «sitio no encontrado» (fail open)')
  }
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  // «Recordarme» sin marcar: el refresco del token no vuelve a poner 400 días (lib/auth/sesionCorta.ts).
  const sesionCorta = request.cookies.get(MARCA_SESION_CORTA)?.value === '1'

  // Presupuesto de base de datos de ESTA petición (consultas + sonda) y fetch con tiempo límite.
  const presupuesto = crearPresupuesto(MW_PRESUPUESTO_BD_MS)
  // Resolución de host/dominio/sede: cliente de servicio SIN sesión del visitante (ver arriba).
  const clienteLectura = crearClienteLectura(presupuesto)
  // Cliente con cookies: SOLO para `getUser()` (refresco de la sesión del visitante).
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    supabaseKey,
    {
      global: { fetch: crearFetchConTiempo({ ms: MW_CONSULTA_MS, origen: 'middleware', presupuesto }) },
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request: { headers: cabecerasSinSede(request) } })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, opcionesCookieSesion(value, options, sesionCorta))
          )
        },
      },
    }
  )

  // IMPORTANTE: No usar getSession() aquí, getUser() valida contra el servidor (y refresca las
  // cookies). Solo si la petición trae la cookie de sesión de Supabase: sin ella no hay nada que
  // validar ni refrescar. Con tope de MW_GET_USER_MS: si Auth no responde, la petición sigue
  // (fail open, como el middleware del ERP); las páginas validan la sesión por su cuenta.
  if (traeCookieSesion(request.cookies.getAll().map((c) => c.name))) {
    const resultado = await conTope(
      supabase.auth.getUser().then(() => 'ok' as const, () => 'error' as const),
      MW_GET_USER_MS,
      'tiempo' as const,
    )
    if (resultado === 'tiempo') console.warn(`[middleware] timeout supabase auth/user ${MW_GET_USER_MS}`)
  }

  // --- Lógica de subdominios / dominios personalizados / outlets ---
  // Detectar si es un subdominio del sistema
  const isLocalhost = hostname.includes('localhost')
  const systemDomain = matchSystemDomain(hostname)

  // Host efectivo sin www (para lookups en BD; branches.custom_domain y
  // organization_domains.host se almacenan sin www).
  const effectiveHost = hostname.replace(/^www\./, '')

  let subdomain: string | null = null
  let outletSubdomain: string | null = null
  let isCustomDomain = false
  let isCustomOutletDomain = false

  if (isLocalhost) {
    // En desarrollo, usar query param o header para simular subdominio
    subdomain = url.searchParams.get('subdomain') || request.headers.get('x-subdomain')

    // Simular outlet por query param 'outlet' o header x-outlet-subdomain
    outletSubdomain = url.searchParams.get('outlet') || request.headers.get('x-outlet-subdomain') || null

    if (!subdomain) {
      // También intentar extraer del hostname si es algo como subdomain.localhost
      // o outlet.subdomain.localhost
      const parts = hostname.split('.')
      if (parts.length > 2 && parts[0] !== 'localhost') {
        // outlet.subdomain.localhost → outlet + subdomain
        outletSubdomain = outletSubdomain || parts[0]
        subdomain = parts[1]
      } else if (parts.length > 1 && parts[0] !== 'localhost') {
        subdomain = parts[0]
      }
    }
  } else if (systemDomain) {
    // Extraer subdominio delante del system domain matcheado (sin asumir nº de etiquetas).
    //   tugranhotel.goadmin.io        → prefix = 'tugranhotel'        → org
    //   hotel.tugranhotel.goadmin.io  → prefix = 'hotel.tugranhotel'  → outlet + org
    const prefix = hostname.slice(0, hostname.length - systemDomain.length - 1)
    const labels = prefix.split('.')
    if (labels.length >= 2) {
      // Sub-subdomain: outlet + org
      subdomain = labels[1]
      outletSubdomain = labels[0].toLowerCase() === 'www' ? null : labels[0].toLowerCase()
    } else if (labels.length === 1 && labels[0]) {
      subdomain = labels[0]
    }
  } else {
    // Dominio personalizado: clasificar por número de etiquetas (sin www).
    let parts = effectiveHost.split('.')
    if (parts[0] === 'www') parts = parts.slice(1)

    if (parts.length >= 3) {
      // Candidato a outlet por sub-subdomain en dominio custom (ej: hotel.tugranhotel.com).
      // Lookup REAL en BD: si branches.custom_domain = effectiveHost, es un outlet.
      const branchRow = await resolveBranchOrgByCustomDomain(clienteLectura, effectiveHost)
      if (branchRow?.orgIdentifier) {
        isCustomOutletDomain = true
        subdomain = branchRow.orgIdentifier // identificador de la org
      } else {
        // No matchea branches.custom_domain → tratar como custom-org.
        isCustomDomain = true
      }
    } else {
      isCustomDomain = true
    }
  }

  // Dominio principal propio: el subdominio del sistema y los demás dominios de la organización
  // (con o sin www) van con 308 al principal, misma ruta y query. Nunca sedes, ni POST, ni
  // /api, /auth, /vista-previa…, ni la sonda del propio middleware. Si la base o la sonda
  // fallan, no se redirige (todo sigue como antes).
  if (
    !isLocalhost &&
    !outletSubdomain &&
    !isCustomOutletDomain &&
    (subdomain || isCustomDomain) &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    !rutaSinRedireccion(url.pathname) &&
    !request.headers.has(CABECERA_SONDA)
  ) {
    const destino = await destinoAlPrincipal(clienteLectura, request, {
      subdomain: isCustomDomain ? null : subdomain,
      customDomainHost: isCustomDomain ? effectiveHost : null,
    }, presupuesto)
    if (destino) {
      const redireccion = NextResponse.redirect(new URL(`${url.pathname}${url.search}`, `https://${destino}`), CODIGO_REDIRECCION)
      // El navegador la recuerda una hora, no para siempre: si el principal cambia o se quita,
      // nadie queda atrapado en una redirección vieja. «private»: no la guarda la CDN.
      redireccion.headers.set('Cache-Control', 'private, max-age=3600')
      return redireccion
    }
  }

  // Vista previa privada del borrador (app/vista-previa/[token]): nunca se indexa ni se
  // cachea en el borde. Solo esa ruta; el resto de respuestas no cambia.
  if (esVistaPrevia) {
    supabaseResponse.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
    supabaseResponse.headers.set('Cache-Control', 'private, no-store, max-age=0')
    supabaseResponse.headers.set('Referrer-Policy', 'no-referrer')
  }

  // Si no hay subdominio ni dominio personalizado, salir
  if (!subdomain && !isCustomDomain) {
    return supabaseResponse
  }

  // /favicon.ico → /api/favicon, con el tenant en la petición (no solo en la respuesta).
  if (esFavicon) {
    const destino = request.nextUrl.clone()
    destino.pathname = '/api/favicon'
    const cabeceras = cabecerasSinSede(request)
    if (subdomain) cabeceras.set('x-subdomain', subdomain)
    if (outletSubdomain) cabeceras.set('x-outlet-subdomain', outletSubdomain)
    if (isCustomOutletDomain) {
      cabeceras.set('x-custom-domain', subdomain!)
      cabeceras.set('x-custom-outlet-domain', effectiveHost)
    } else if (isCustomDomain) {
      cabeceras.set('x-custom-domain', effectiveHost)
    }
    return NextResponse.rewrite(destino, { request: { headers: cabeceras } })
  }

  // Sede por prefijo de ruta: solo en el host del sitio principal (con la sede ya resuelta
  // por host —sub-subdominio o dominio propio de sede— el primer segmento es una página).
  let respuesta: NextResponse = supabaseResponse
  if (!outletSubdomain && !isCustomOutletDomain && !esArchivoPorHost) {
    const sede = await sedeDelPrefijo(clienteLectura, url.pathname, {
      subdomain: isCustomDomain ? null : subdomain,
      customDomainHost: isCustomDomain ? effectiveHost : null,
    })
    if (sede) {
      const destino = request.nextUrl.clone()
      destino.pathname = sede.resto
      respuesta = NextResponse.rewrite(destino, { request: { headers: cabecerasSinSede(request) } })
      // Conservar las cookies de sesión que refrescó Supabase y las cabeceras ya puestas.
      supabaseResponse.cookies.getAll().forEach((cookie) => respuesta.cookies.set(cookie))
      supabaseResponse.headers.forEach((valor, clave) => {
        if (clave.startsWith('x-middleware-') || clave === 'set-cookie') return
        respuesta.headers.set(clave, valor)
      })
      respuesta.headers.set('x-outlet-path', sede.slug)
    } else {
      // Sin sede en la ruta: exactamente como antes.
    }
  }

  // Agregar headers con información del tenant al response
  if (subdomain) {
    respuesta.headers.set('x-subdomain', subdomain)
  }

  if (outletSubdomain) {
    respuesta.headers.set('x-outlet-subdomain', outletSubdomain)
  }

  if (isCustomOutletDomain) {
    // Dominio custom de BRANCH: x-custom-domain lleva el identificador de la org
    // (resuelto vía lookup), NO el hostname del branch. El hostname del branch va
    // en x-custom-outlet-domain para que getOrgContext lo valide contra branches.custom_domain.
    respuesta.headers.set('x-custom-domain', subdomain!)
    respuesta.headers.set('x-custom-outlet-domain', effectiveHost)
  } else if (isCustomDomain) {
    // Dominio custom de ORG: x-custom-domain lleva el hostname (sin www).
    respuesta.headers.set('x-custom-domain', effectiveHost)
  }

  // Portada de un host sin tienda: no guardar «Sitio no encontrado» en el CDN.
  // next.config.js pone la caché de 30 s en todo `/`; esta reescritura va a una
  // Function que responde 404 con no-store (gana a next.config.js). Si la base
  // falla, no se reescribe: se deja la caché de 30 s (stale-if-error).
  if (
    url.pathname === '/' &&
    !url.searchParams.has('preview') &&
    !esVistaPrevia &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    const datos = await dominiosDelHost(clienteLectura, {
      subdomain: isCustomDomain ? null : subdomain,
      customDomainHost: isCustomDomain ? effectiveHost : null,
    })
    const sinTienda = datos !== null && datos.existe === false
    if (sinTienda) {
      const destino = request.nextUrl.clone()
      destino.pathname = RUTA_SITIO_NO_ENCONTRADO
      const cabeceras = cabecerasSinSede(request)
      if (subdomain) cabeceras.set('x-subdomain', subdomain)
      if (outletSubdomain) cabeceras.set('x-outlet-subdomain', outletSubdomain)
      if (isCustomOutletDomain) {
        cabeceras.set('x-custom-domain', subdomain!)
        cabeceras.set('x-custom-outlet-domain', effectiveHost)
      } else if (isCustomDomain) {
        cabeceras.set('x-custom-domain', effectiveHost)
      }
      const reescrita = NextResponse.rewrite(destino, { request: { headers: cabeceras } })
      supabaseResponse.cookies.getAll().forEach((cookie) => reescrita.cookies.set(cookie))
      respuesta.headers.forEach((valor, clave) => {
        if (clave.startsWith('x-middleware-') || clave === 'set-cookie') return
        reescrita.headers.set(clave, valor)
      })
      reescrita.headers.set(CABECERA_CACHE_PORTADA, CACHE_PORTADA_NO_GUARDAR)
      return reescrita
    }
  }

  return respuesta
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - public folder
     * /favicon.ico sí entra: se reescribe a /api/favicon.
     */
    '/((?!_next/static|_next/image|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
