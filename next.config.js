/** @type {import('next').NextConfig} */
// Caché de la portada publicada en el CDN de Vercel (aprobado por Juan el 28-nov-2026): 30 s fresca
// + 30 s sirviendo la copia mientras se renueva por detrás = cada tienda ve sus cambios en 60 s como
// mucho. `Vercel-CDN-Cache-Control` manda sobre el `Cache-Control: private, no-store` que pone Next
// a la página dinámica, solo para el CDN de Vercel (el navegador no lo ve ni guarda nada).
// La llave del CDN es método + host + URL completa (con la consulta) + despliegue: cada tienda y
// cada sede por dominio tiene su copia. Las cookies no entran en la llave, por eso solo `/`: la
// portada no lee la sesión ni cookies (las rutas con cliente —favoritos de la carta, cuenta,
// checkout— no se tocan). Respuestas con `Set-Cookie` (refresco de sesión) el CDN no las guarda.
// NO se cachean: `?preview=1` (lienzo y edición en vivo del ERP), /vista-previa/* (borrador; además
// el middleware le pone `private, no-store`) ni ninguna otra ruta.
// `stale-if-error`: si la base se satura (incidente del 504), se sirve la última portada buena
// hasta 5 min en lugar de un error.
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
