/** @type {import('next').NextConfig} */
// Caché de la portada publicada en el CDN de Vercel (aprobado por Juan el 28-nov-2026): 30 s
// fresca + 30 s sirviendo la copia mientras se renueva por detrás. `Vercel-CDN-Cache-Control`
// manda sobre el `Cache-Control: private, no-store` que pone Next a la página dinámica, solo
// para el CDN (el navegador no lo ve). Hay que ponerla aquí, en `headers()`, no en el
// middleware: si se pone en el middleware, Vercel no la usa al decidir si guarda la respuesta
// de la página dinámica (la portada volvía a MISS siempre). El valor debe coincidir con
// CACHE_PORTADA en lib/site/cachePortada.ts.
//
// Esta cabecera se aplica a todo `/` (también a un 404). Un 404 real SÍ es cacheable si lleva
// `Vercel-CDN-Cache-Control` (pisa el private/no-store). Por eso el middleware, si el host no
// tiene tienda, reescribe `/` a la ruta de lib/site/cachePortada.ts, cuya función responde 404
// con `Vercel-CDN-Cache-Control: no-store` (una Function gana a next.config.js).
const CACHE_PORTADA = 'max-age=30, stale-while-revalidate=30, stale-if-error=300'

const nextConfig = {
  async headers() {
    return [
      {
        source: '/',
        missing: [{ type: 'query', key: 'preview' }],
        headers: [{ key: 'Vercel-CDN-Cache-Control', value: CACHE_PORTADA }],
      },
    ]
  },
  experimental: {
    // Íconos del catálogo nuevo (app/api/iconos/[peso]/[nombre]): la ruta lee los SVG de
    // @phosphor-icons/core con fs, así que hay que decirle a Vercel que los lleve en la función.
    outputFileTracingIncludes: {
      '/api/iconos/[peso]/[nombre]': ['./node_modules/@phosphor-icons/core/assets/**/*.svg'],
    },
  },
  images: {
    // Supabase Storage sirve las imágenes con `cache-control: public, max-age=3600`.
    // Vercel usa max(minimumCacheTTL, max-age del origen) como TTL de la imagen
    // optimizada, y factura una transformación en cada MISS *y* en cada STALE.
    // Sin esto el TTL efectivo era 1 hora => cada variante se re-transformaba y
    // se re-facturaba cada hora (~1.1M transformaciones / 8 días).
    // Los archivos llevan timestamp en el nombre (scraped_<ts>_0.png), así que una
    // imagen nueva siempre es una URL nueva: no hay riesgo de servir contenido viejo.
    minimumCacheTTL: 2678400, // 31 días

    // Un solo formato => una transformación por variante en vez de dos.
    formats: ['image/webp'],

    // Por defecto Next incluye también 2048 y 3840. Son fotos de producto dentro de
    // grillas (sizes máximo 100vw), nunca se ven a 4K, pero sí entran en el srcset y
    // los bots las piden. 3840px era el 12% de las transformaciones.
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],

    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'taqjemqjtumhwptchcxk.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      // Imágenes de producto recuperadas con URL completa (storage_path = https://...).
      // Hosts sacados de product_images/shared_images el 3-nov-2026; si aparece otro, agregarlo aquí.
      { protocol: 'https', hostname: '*.vteximg.com.br', pathname: '/arquivos/**' },
      { protocol: 'https', hostname: 'media.falabella.com', pathname: '/**' },
      { protocol: 'https', hostname: 'cdn.shopify.com', pathname: '/**' },
      { protocol: 'https', hostname: 'cdn.dam.alkosto.com', pathname: '/**' },
    ],
  },
}

module.exports = nextConfig
