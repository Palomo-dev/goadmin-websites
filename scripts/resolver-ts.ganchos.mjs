/** Ganchos de resolver-ts.mjs (no lo uses suelto). */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const RAIZ = new URL('../', import.meta.url)

export async function resolve(specifier, context, nextResolve) {
  // Alias `@/…` de tsconfig (raíz del repo), solo desde un `.ts`.
  if (specifier.startsWith('@/') && context.parentURL && context.parentURL.endsWith('.ts')) {
    const base = new URL(specifier.slice(2), RAIZ)
    for (const ext of ['', '.ts', '/index.ts']) {
      const url = new URL(base.href + ext)
      if (/\.[cm]?[jt]sx?$/.test(url.pathname) && existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
    }
  }
  const relativo = specifier.startsWith('./') || specifier.startsWith('../')
  const sinExtension = !/\.[cm]?[jt]sx?$/.test(specifier)
  if (relativo && sinExtension && context.parentURL && context.parentURL.endsWith('.ts')) {
    for (const ext of ['.ts', '/index.ts']) {
      const url = new URL(specifier + ext, context.parentURL)
      if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
    }
  }
  return nextResolve(specifier, context)
}
