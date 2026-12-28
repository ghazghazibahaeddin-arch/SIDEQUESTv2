import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/** @type {(phase: string) => import('next').NextConfig} */
const nextConfig = (phase) => {
  const isDevServer = phase === PHASE_DEVELOPMENT_SERVER;

  return {
    output: 'standalone',
    distDir: isDevServer ? '.next-dev' : '.next',
    reactStrictMode: true,
    eslint: {
      ignoreDuringBuilds: false,
    },
    typescript: {
      ignoreBuildErrors: false,
    },
    turbopack: {
      resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'],
    },
    serverExternalPackages: ['pg', 'drizzle-orm', '@google/genai', 'dotenv', 'jsdom', 'axe-core'],
    outputFileTracingExcludes: {
      '*': [
        './tests/**',
        './docs/**',
        './scripts/**',
        './supabase/**',
        './.github/**',
        './node_modules/@playwright/**',
        './node_modules/playwright/**',
        './node_modules/playwright-core/**',
        './node_modules/jsdom/**',
        './node_modules/axe-core/**',
        './node_modules/typescript/**',
        './node_modules/eslint/**',
        './node_modules/drizzle-kit/**',
      ],
    },
    // Allow access to remote image placeholder.
    images: {
      remotePatterns: [
        {
          protocol: 'https',
          hostname: 'picsum.photos',
          port: '',
          pathname: '/**',
        },
      ],
    },
    productionBrowserSourceMaps: false,
    async headers() {
      const securityHeaders = [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'X-DNS-Prefetch-Control', value: 'off' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
        ...(!isDevServer
          ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }]
          : []),
      ];
      return [
        {
          source: '/:path*',
          headers: securityHeaders,
        },
      ];
    },
    experimental: {
      cpus: 1,
      ...(isDevServer ? { webpackMemoryOptimizations: true } : {}),
      optimizePackageImports: ['lucide-react', 'motion'],
    },
    ...(isDevServer
      ? {
          onDemandEntries: {
            maxInactiveAge: 15 * 1000,
            pagesBufferLength: 2,
          },
          webpack: (config) => {
            // Disable persistent PackFileCacheStrategy on container overlay FS in dev
            // to prevent ENOENT pack rename, stale chunks, and memory/I/O stalls.
            config.cache = false;
            // HMR is disabled in AI Studio via DISABLE_HMR env var.
            // Do not modify—file watching is disabled to prevent flickering during agent edits.
            if (process.env.DISABLE_HMR === 'true') {
              config.watchOptions = {
                ignored: /.*/,
              };
            }
            return config;
          },
        }
      : {}),
  };
};

export default nextConfig;
