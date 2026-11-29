/**
 * barra-en-fila — arnés en navegador del hook `useBarraAbajo` (components/site/header/barraEnFila.ts).
 *
 *   npm run pruebas:barra-en-fila            (CHROME_PATH=/usr/bin/google-chrome si no hay Chromium de Playwright)
 *
 * Monta el hook REAL (tipos quitados con node:module) con React 18 UMD en una fila como la de los
 * encabezados (mega con «Buscador grande», mega con barra simple, centrado con la barra junto a los
 * íconos), sin Next ni Supabase. Casos:
 * - 1280/1384/1440/1920: la barra empieza en la fila; un ícono de 900 px la baja; al quitarlo vuelve
 *   a la fila (el caso de Click Boom); reordenar los íconos (vista previa del editor) no la mueve ni
 *   cambia el orden; sin vaivén en reposo; sin avisos de React.
 * - 800–1024 con y sin botón ancho: si no cabe baja como hoy, sin vaivén, también al achicar y volver.
 * - 390/767: el hook no hace nada (el celular no se toca).
 */
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const AQUI = dirname(fileURLToPath(import.meta.url))
const RAIZ = join(AQUI, '..', '..', '..')
const requerir = createRequire(join(RAIZ, 'package.json'))
let chromium
try { ({ chromium } = requerir('playwright')) } catch { ({ chromium } = requerir(process.env.PLAYWRIGHT_PATH || 'playwright-core')) }

const TMP = mkdtempSync(join(tmpdir(), 'barra-en-fila-'))
copyFileSync(join(dirname(requerir.resolve('react/package.json')), 'umd/react.development.js'), join(TMP, 'react.development.js'))
copyFileSync(join(dirname(requerir.resolve('react-dom/package.json')), 'umd/react-dom.development.js'), join(TMP, 'react-dom.development.js'))
let hook = stripTypeScriptTypes(readFileSync(join(RAIZ, 'components/site/header/barraEnFila.ts'), 'utf8'), { mode: 'transform' })
hook = hook.replace(/^'use client'.*$/m, '')
  .replace(/import \{[^}]*\} from 'react'/, 'const { useEffect, useLayoutEffect, useRef, useState } = React')
  .replace(/import \{ flushSync \} from 'react-dom'/, 'const { flushSync } = ReactDOM')
  .replace(/export /g, '')
hook += '\nwindow.BarraHook = { useBarraAbajo, ControlBarra, espacioLibreFila };\n'
writeFileSync(join(TMP, 'hook.js'), hook)
copyFileSync(join(AQUI, 'pagina.html'), join(TMP, 'index.html'))

const url = (q) => pathToFileURL(join(TMP, 'index.html')).href + '?' + q;
const espera = (p, ms) => p.waitForTimeout(ms);
const estado = (p) => p.evaluate(() => ({ abajo: !!document.querySelector('[data-barra-abajo]'), renders: window.renders.length, cambios: window.renders.filter((v, i, a) => i > 0 && v !== a[i - 1]).length, fila: document.querySelector('[data-acciones-encabezado]').closest('div[style*="justify-content: space-between"]').clientWidth, barra: (document.querySelector('[data-buscador]')||{getBoundingClientRect:()=>({width:0})}).getBoundingClientRect().width, err: window.__err || null }));
(async () => {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
  const res = [];
  const ok = (c, m) => { res.push((c ? 'OK  ' : 'FAIL') + ' ' + m); };
  for (const [layout, tipo] of [['mega', 'mega'], ['mega', 'bar'], ['centered', 'bar']]) {
    for (const w of [1280, 1384, 1440, 1920]) {
      const p = await b.newPage({ viewport: { width: w, height: 900 } });
      const errs = []; p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()) });
      await p.goto(url(`layout=${layout}&tipo=${tipo}`)); await espera(p, 400);
      let e = await estado(p); ok(!e.abajo, `${layout}/${tipo} ${w}: inicio en la fila (fila ${e.fila}, barra ${Math.round(e.barra)})`);
      await p.evaluate(() => { const d = document.createElement('div'); d.id = 'ancho'; d.style.cssText = 'width:900px;height:10px;flex-shrink:0'; document.querySelector('[data-acciones-encabezado]').appendChild(d) }); await espera(p, 300);
      e = await estado(p); ok(e.abajo, `${layout}/${tipo} ${w}: ícono de 900 px → abajo`);
      await p.evaluate(() => document.getElementById('ancho').remove()); await espera(p, 300);
      e = await estado(p); ok(!e.abajo, `${layout}/${tipo} ${w}: se quita → vuelve a la fila (barra ${Math.round(e.barra)})`);
      // reordenar íconos (como la vista previa del editor)
      await p.evaluate(() => { const a = document.querySelector('[data-acciones-encabezado]'); a.insertBefore(a.lastElementChild, a.firstElementChild); a.appendChild(a.children[1]) }); await espera(p, 300);
      e = await estado(p); const orden = await p.evaluate(() => [...document.querySelectorAll('[data-acciones-encabezado] [data-ic]')].map((x) => x.dataset.ic).join(','));
      ok(!e.abajo, `${layout}/${tipo} ${w}: reordenar íconos → sigue en la fila (orden ${orden})`);
      const r0 = e.cambios; await espera(p, 1500); e = await estado(p); ok(e.cambios === r0, `${layout}/${tipo} ${w}: sin vaivén en reposo (cambios ${e.cambios})`);
      ok(errs.length === 0, `${layout}/${tipo} ${w}: sin errores/avisos de React ${errs.slice(0,1).join('|').slice(0,160)}`);
      await p.close();
    }
    for (const [w, cta] of [[800, 300], [900, 300], [1024, 400], [1024, 0], [800, 0]]) {
      const p = await b.newPage({ viewport: { width: w, height: 900 } });
      await p.goto(url(`layout=${layout}&tipo=${tipo}&cta=${cta}`)); await espera(p, 500);
      let e = await estado(p); const c0 = e.cambios; await espera(p, 1500); const e2 = await estado(p);
      ok(e2.cambios === c0 && e2.cambios <= 1, `${layout}/${tipo} estrecho ${w} cta ${cta}: ${e2.abajo ? 'abajo' : 'en la fila'} (barra ${Math.round(e2.barra)}), cambios ${e2.cambios}, estable`);
      if (!e2.abajo) ok(e2.barra >= 240 || tipo==='mega', `  barra ≥ 240 en la fila`);
      // achicar la ventana y volver
      await p.setViewportSize({ width: w - 200, height: 900 }); await espera(p, 400);
      await p.setViewportSize({ width: w, height: 900 }); await espera(p, 600);
      const e3 = await estado(p); const c3 = e3.cambios; await espera(p, 1000); const e4 = await estado(p);
      ok(e4.cambios === c3 && e4.abajo === e2.abajo, `  ${w}: achicar y volver → igual que al inicio (${e4.abajo ? 'abajo' : 'fila'}), sin vaivén`);
      await p.close();
    }
  }
  // celular: el hook no hace nada
  for (const w of [390, 767]) { const p = await b.newPage({ viewport: { width: w, height: 844 } }); await p.goto(url('layout=mega&tipo=mega')); await espera(p, 500); const e = await estado(p); ok(e.cambios === 0 && !e.abajo, `celular ${w}: el hook no cambia nada`); await p.close(); }
  console.log(res.join('\n'));
  const fallos = res.filter((r) => r.startsWith('FAIL')).length
  console.log(`barra-en-fila: ${fallos} fallos de ${res.length}`);
  await b.close();
  process.exit(fallos ? 1 : 0);
})();
