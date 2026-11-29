/**
 * encabezado-servidor.mjs — el encabezado (y la barra de abajo) salen del servidor, sin saltos al
 * hidratar (Playwright, arnés app/pruebas-internas/encabezado, sin Supabase).
 *
 *   npm run pruebas:encabezado-servidor                 (build + start)
 *   npm run pruebas:encabezado-servidor -- --sin-build  (reusa el .next existente)
 *   npm run pruebas:encabezado-servidor -- --url http://localhost:3311   (servidor ya arrancado)
 *
 * Necesita `playwright` o `playwright-core` (no es dependencia del repo: instálalo aparte y usa
 * NODE_PATH) y un Chrome/Chromium (CHROME_PATH o el de Playwright).
 *
 * Por cada tienda del fixture (scripts/pruebas/fixtures/encabezados.json), a 390×844 y 1280×800:
 *  a. HTML del servidor (JavaScript apagado): el encabezado visible mide > 40 px y trae logo o
 *     nombre, íconos/enlaces y, en el celular, el botón de menú si la tienda lo tiene; la barra de
 *     abajo, si la tienda tiene, ya está.
 *  b. Hidratado (JavaScript encendido, red externa bloqueada): sin errores de hidratación
 *     (#418/#423/#425, «did not match»), mismo alto y posición del encabezado y de la barra que en el
 *     HTML del servidor, y CLS de la página < 0,01.
 *  c. Carrito con 3 unidades y moneda que llega 1,5 s tarde: los íconos del encabezado no se mueven.
 * Punto de corte (tienda 342) con mobile_breakpoint 640 / 768 / 1024 y JavaScript apagado: a
 * 600/700/900 px se ve la variante que toca solo por CSS.
 * Rutas que no cambian: /api/*, /favicon.ico, /robots.txt, /sitemap.xml responden como antes
 * (no 5xx por el encabezado) — el 308 al dominio principal y /vista-previa/* los cubre
 * verify:redireccion-principal y verify:middleware-tiempos (no pasan por el encabezado).
 *
 * Sale con 1 si algo falla. Resumen en scripts/pruebas/salida/encabezado-servidor.json.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SALIDA = join(RAIZ, 'scripts', 'pruebas', 'salida')
const requerir = createRequire(join(RAIZ, 'package.json'))
const args = process.argv.slice(2)
const valor = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }

const ENTORNO = {
  ...process.env,
  PRUEBAS_INTERNAS: '1',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'clave-falsa-de-pruebas',
  SUPABASE_SERVICE_ROLE_KEY: 'clave-falsa-de-pruebas',
  NEXT_TELEMETRY_DISABLED: '1',
}

function cargarPlaywright() {
  for (const nombre of ['playwright', 'playwright-core']) {
    try { return requerir(nombre) } catch {}
    try { return createRequire(import.meta.url)(nombre) } catch {}
    try { return createRequire(join(process.env.NODE_PATH || '', 'x'))(nombre) } catch {}
  }
  console.error('Falta playwright (npm i playwright-core en otra carpeta y NODE_PATH=<carpeta>/node_modules).')
  process.exit(2)
}

const puertoLibre = () => new Promise((ok) => { const s = createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => ok(port)) }) })

function next(argumentos, esperar = true) {
  const hijo = spawn(process.execPath, [requerir.resolve('next/dist/bin/next'), ...argumentos], { cwd: RAIZ, env: ENTORNO, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  hijo.stdout.on('data', (d) => { log += d })
  hijo.stderr.on('data', (d) => { log += d })
  if (!esperar) return { hijo, log: () => log }
  return new Promise((ok, mal) => hijo.on('exit', (c) => (c === 0 ? ok(log) : mal(new Error(log.slice(-3000))))))
}

async function esperar(url, ms = 120000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.status < 500) return } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('el servidor no arrancó')
}

const fallos = []
const resultados = []
const check = (c, m) => { if (!c) fallos.push(m) }

// Medidas del encabezado visible y de la barra de abajo visible (lo mismo con y sin JavaScript).
const MEDIR = () => {
  const vis = (e) => e && e.getClientRects().length > 0 && e.getBoundingClientRect().height > 0
  const rect = (e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), w: Math.round(b.width) } }
  const header = Array.from(document.querySelectorAll('[data-hdr-variante] header')).find(vis) || null
  const barra = Array.from(document.querySelectorAll('nav[data-barra-app], nav[data-barra-inferior], nav[data-menu-inferior]')).find(vis) || null
  const iconos = header ? Array.from(header.querySelectorAll('a, button')).filter((e) => vis(e) && !e.closest('nav[data-barra-app], nav[data-barra-inferior], nav[data-menu-inferior]')).map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] }) : []
  return {
    header: header ? rect(header) : null,
    variante: header ? header.closest('[data-hdr-variante]').getAttribute('data-hdr-variante') : null,
    logo: header ? !!header.querySelector('img, a[href="/"]') : false,
    menu: header ? Array.from(header.querySelectorAll('button[aria-label="Abrir menú"]')).some(vis) : false,
    iconos,
    barra: barra ? rect(barra) : null,
    ancho: document.documentElement.clientWidth,
    idsRepetidos: (() => { const v = {}; document.querySelectorAll('[id]').forEach((e) => { v[e.id] = (v[e.id] || 0) + 1 }); return Object.keys(v).filter((k) => v[k] > 1) })(),
    headerH: getComputedStyle(document.querySelector('[data-raiz-sitio]')).getPropertyValue('--header-h').trim(),
  }
}

async function main() {
  const playwright = cargarPlaywright()
  let base = valor('--url')
  let servidor = null
  if (!base) {
    if (!args.includes('--sin-build')) await next(['build'])
    const puerto = await puertoLibre()
    servidor = next(['start', '-p', String(puerto)], false)
    base = `http://localhost:${puerto}`  // con 127.0.0.1 el middleware lo trata como dominio propio
  }
  await esperar(`${base}/pruebas-internas/encabezado?org=342`)
  const tiendas = JSON.parse(readFileSync(join(RAIZ, 'scripts', 'pruebas', 'fixtures', 'encabezados.json'), 'utf8')).tiendas
  const navegador = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] })

  // hidratar=false con js=true: corre el HTML y sus <script> en línea pero no los chunks de Next
  // (= lo que se ve con el primer pintado, antes de hidratar).
  const contexto = async (ancho, alto, js, extra = {}, hidratar = true) => {
    const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, javaScriptEnabled: js, ...(ancho < 768 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}), ...extra })
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url())
      if (u.origin !== new URL(base).origin) return r.abort()
      if (!hidratar && u.pathname.startsWith('/_next/static/') && u.pathname.endsWith('.js')) return r.abort()
      if (u.pathname === '/api/currency') {
        return setTimeout(() => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ baseCurrency: 'COP', targetCurrency: 'COP', conversionRate: 1, locale: 'es-CO', decimals: 0, availableCurrencies: [{ code: 'COP', country: 'Colombia', locale: 'es-CO' }, { code: 'USD', country: 'Estados Unidos', locale: 'en-US' }] }) }).catch(() => {}), 1500)
      }
      if (u.pathname.startsWith('/api/')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      return r.continue()
    })
    // Barra de desplazamiento siempre visible: si no, que la página crezca al hidratar movería
    // los íconos de la derecha 15 px y no sería un salto del encabezado.
    if (js) await ctx.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const e = document.createElement('style'); e.textContent = 'html{overflow-y:scroll}'; document.head.appendChild(e) }) })
    return ctx
  }

  for (const tienda of tiendas) {
    for (const [ancho, alto] of [[390, 844], [1280, 800]]) {
      const url = `${base}/pruebas-internas/encabezado?org=${tienda.id}`
      // a. HTML del servidor: sin JavaScript (encabezado completo) y con el primer pintado real
      // (scripts en línea sí, chunks de Next no) para --header-h y las posiciones.
      const c0 = await contexto(ancho, alto, false)
      const p0 = await c0.newPage()
      await p0.goto(url, { waitUntil: 'load' })
      const sinJs = await p0.evaluate(MEDIR)
      await c0.close()
      const c1 = await contexto(ancho, alto, true, {}, false)
      const p1 = await c1.newPage()
      await p1.goto(url, { waitUntil: 'load' })
      const servidorM = await p1.evaluate(MEDIR)
      await c1.close()
      // b/c. Hidratado, con carrito y moneda tarde
      const c2 = await contexto(ancho, alto, true)
      await c2.addInitScript(([sub]) => {
        try { localStorage.setItem(`cart_${sub}`, JSON.stringify([{ id: 1, name: 'x', price: 1000, quantity: 3 }])) } catch {}
        window.__cls = 0
        window.__shifts = []
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push({ t: Math.round(e.startTime), v: e.value, n: (e.sources || []).map((s) => s.node && s.node.nodeName).join(',') }) } }).observe({ type: 'layout-shift', buffered: true })
      }, [tienda.subdomain])
      const p2 = await c2.newPage()
      const errores = []
      p2.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()) })
      p2.on('pageerror', (e) => errores.push(String(e)))
      await p2.goto(url, { waitUntil: 'load' })
      await p2.waitForFunction(() => document.documentElement.hasAttribute('data-pruebas-listo'), null, { timeout: 15000 }).catch(() => {})
      await p2.waitForTimeout(2500)
      const clienteM = await p2.evaluate(MEDIR)
      const cls = await p2.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts }))
      // El menú del celular se abre con el botón del encabezado visible (se monta al abrir).
      let menuAbre = null
      if (ancho < 768 && clienteM.menu) {
        await p2.locator('[data-hdr-variante="movil"] header button[aria-label="Abrir menú"]').first().click()
        await p2.waitForTimeout(800)
        menuAbre = await p2.evaluate(() => Array.from(document.querySelectorAll('[role=dialog], [aria-modal=true]')).some((e) => e.getClientRects().length > 0))
      }
      const carrito = await p2.evaluate(() => document.querySelectorAll('[data-icono-carrito] span, nav[data-barra-app] li span span, nav[data-barra-inferior] span').length)
      await c2.close()
      const hidratacion = errores.filter((e) => /#418|#423|#425|did not match|Hydration|hydrat/i.test(e))
      const caso = `${tienda.id}@${ancho}`
      const r = { caso, menuAbre, sinJs, servidor: servidorM, cliente: clienteM, cls, hidratacion, carrito }
      resultados.push(r)
      check(sinJs.header && sinJs.header.h > 40 && sinJs.logo && sinJs.iconos.length >= 2, `${caso}: sin JavaScript el encabezado se ve con logo e íconos (alto ${sinJs.header?.h ?? 0})`)
      check(!clienteM.barra || (sinJs.barra && Math.abs(sinJs.barra.h - clienteM.barra.h) <= 1), `${caso}: sin JavaScript la barra de abajo ya está`)
      check(servidorM.header && servidorM.header.h > 40, `${caso}: el HTML del servidor trae el encabezado visible (alto ${servidorM.header?.h ?? 0})`)
      check(servidorM.variante === (ancho < (tienda.legacy?.mobile_breakpoint ?? 768) ? 'movil' : 'escritorio') || servidorM.variante === (ancho < 768 ? 'movil' : 'escritorio'), `${caso}: variante ${servidorM.variante} por CSS`)
      check(servidorM.logo && servidorM.iconos.length >= 2, `${caso}: logo e íconos en el HTML del servidor`)
      check(!clienteM.menu || servidorM.menu, `${caso}: el botón de menú ya está en el HTML del servidor`)
      check(!clienteM.barra || (servidorM.barra && Math.abs(servidorM.barra.h - clienteM.barra.h) <= 1 && Math.abs(servidorM.barra.top - clienteM.barra.top) <= 1), `${caso}: la barra de abajo sale del servidor con el mismo alto (${JSON.stringify(servidorM.barra)} → ${JSON.stringify(clienteM.barra)})`)
      check(clienteM.header && Math.abs(clienteM.header.h - servidorM.header.h) <= 1 && clienteM.header.top === servidorM.header.top, `${caso}: mismo alto del encabezado antes y después de hidratar (${servidorM.header?.h} → ${clienteM.header?.h})`)
      check(JSON.stringify(clienteM.iconos) === JSON.stringify(servidorM.iconos), `${caso}: íconos en el mismo sitio con carrito y moneda cargados`)
      check(menuAbre !== false, `${caso}: el menú del celular abre desde el encabezado visible`)
      check(sinJs.idsRepetidos.length === 0, `${caso}: sin ids repetidos en el HTML (${sinJs.idsRepetidos.join(', ')})`)
      check(hidratacion.length === 0, `${caso}: sin errores de hidratación (${hidratacion[0] ?? ''})`)
      check(cls.cls < 0.01, `${caso}: CLS ${cls.cls.toFixed(4)} ${JSON.stringify(cls.shifts.slice(0, 3))}`)
      check(Math.abs(parseFloat(servidorM.headerH) - (servidorM.header?.h ?? 0)) <= 1 && Math.abs(parseFloat(clienteM.headerH) - (clienteM.header?.h ?? 0)) <= 1, `${caso}: --header-h correcto desde el primer pintado (${servidorM.headerH} → ${clienteM.headerH}, encabezado ${servidorM.header?.h})`)
    }
  }

  // Punto de corte por CSS (sin JavaScript).
  for (const [bp, ancho, esperada] of [[640, 600, 'movil'], [640, 700, 'escritorio'], [768, 700, 'movil'], [768, 900, 'escritorio'], [1024, 900, 'movil'], [1024, 1100, 'escritorio']]) {
    const c = await contexto(ancho, 800, false)
    const p = await c.newPage()
    await p.goto(`${base}/pruebas-internas/encabezado?org=342&bp=${bp}`, { waitUntil: 'load' })
    const m = await p.evaluate(MEDIR)
    await c.close()
    resultados.push({ caso: `bp${bp}@${ancho}`, m })
    check(m.variante === esperada && m.header && m.header.h > 40, `bp ${bp} a ${ancho}px: variante ${m.variante} (esperada ${esperada}) sin JavaScript`)
  }

  // Rutas que no pasan por el encabezado.
  for (const ruta of ['/favicon.ico', '/robots.txt', '/sitemap.xml', '/api/currency']) {
    const r = await fetch(`${base}${ruta}`, { redirect: 'manual' }).catch(() => null)
    resultados.push({ caso: ruta, status: r?.status ?? null })
    check(r && r.status < 500, `${ruta}: responde sin error del servidor (${r?.status})`)
  }

  await navegador.close()
  if (servidor) servidor.hijo.kill()
  mkdirSync(SALIDA, { recursive: true })
  writeFileSync(join(SALIDA, 'encabezado-servidor.json'), JSON.stringify({ fallos, resultados }, null, 1))
  if (fallos.length) {
    for (const f of fallos) console.error('✗ ' + f)
    console.error(`encabezado-servidor: ${fallos.length} fallos en ${resultados.length} casos`)
    process.exit(1)
  }
  console.log(`✓ encabezado-servidor: ${resultados.length} casos sin fallos`)
}

main().catch((e) => { console.error(e); process.exit(1) })
