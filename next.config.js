const path = require("path");
const withPWA = require("next-pwa")({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: false, // We register manually in ServiceWorkerRegister.tsx
  skipWaiting: true,
  // Disable precaching - SW activates instantly, assets cached on-demand via runtimeCaching
  buildExcludes: [/.*/], // Exclude all build files from precache
  // Exclude all of public/ too: one file that fails to download would stop the
  // service worker from installing, and notifications with it
  publicExcludes: ["!**/*"],
  // Runtime caching still works - assets get cached as they're fetched
  runtimeCaching: [
    {
      // Assistant sign-in pages and endpoints must never be kept on the device
      urlPattern: /^https?:\/\/[^/]+\/(oauth|api\/oauth|api\/mcp|\.well-known)\//i,
      handler: "NetworkOnly",
    },
    {
      // Nor feedback pages: their address is a player's private link
      urlPattern: /^https?:\/\/[^/]+\/l\/[^/]+\/feedback\//i,
      handler: "NetworkOnly",
    },
    {
      // Cache JS/CSS with stale-while-revalidate
      urlPattern: /\/_next\/static\/.*/i,
      handler: "StaleWhileRevalidate",
      options: {
        cacheName: "next-static",
        expiration: { maxEntries: 64, maxAgeSeconds: 86400 },
      },
    },
    {
      // Cache images
      urlPattern: /\.(?:jpg|jpeg|gif|png|svg|ico|webp)$/i,
      handler: "StaleWhileRevalidate",
      options: {
        cacheName: "images",
        expiration: { maxEntries: 64, maxAgeSeconds: 86400 },
      },
    },
    {
      // Cache fonts
      urlPattern: /\.(?:woff|woff2|ttf|otf|eot)$/i,
      handler: "CacheFirst",
      options: {
        cacheName: "fonts",
        expiration: { maxEntries: 16, maxAgeSeconds: 31536000 },
      },
    },
    {
      // Network-first for API calls
      urlPattern: /\/api\/.*/i,
      handler: "NetworkFirst",
      options: {
        cacheName: "apis",
        networkTimeoutSeconds: 10,
        expiration: { maxEntries: 16, maxAgeSeconds: 86400 },
      },
    },
    {
      // Network-first for pages
      urlPattern: ({ url }) => url.origin === self.location.origin,
      handler: "NetworkFirst",
      options: {
        cacheName: "pages",
        networkTimeoutSeconds: 10,
        expiration: { maxEntries: 32, maxAgeSeconds: 86400 },
      },
    },
  ],
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Avoid picking a parent folder when ~/package-lock.json exists (monorepo-ish layout)
  outputFileTracingRoot: path.join(__dirname),
  output: "standalone", // Optimizes the output for production
  trailingSlash: true, // Ensures all URLs have trailing slashes (helps with PWA scope matching)
  poweredByHeader: false,
  generateEtags: true,
  compress: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  async headers() {
    return [
      {
        // Pages and redirects: ask the server every time. They depend on who is
        // signed in and change with every deploy, so a kept copy shows old pages
        // or an old redirect. "private": never kept by a shared cache either.
        // Later rules win, so the exceptions are below.
        source: "/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-cache, must-revalidate",
          },
        ],
      },
      {
        // Files in public/: the same for everyone, so they may be kept for a day
        source: "/:folder(audio|help|images)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, must-revalidate" }],
      },
      {
        source: "/:file(favicon\\.ico|[\\w-]+\\.svg)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, must-revalidate" }],
      },
      {
        // Service worker should not be cached
        // (must come after the /:path* rule above, which would otherwise win)
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
      {
        // Allow longer caching for static assets (they have hashed filenames)
        source: "/_next/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // API routes should not be cached
        source: "/api/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
      {
        // Assistant sign-in details: switching the feature on or off must show at once
        source: "/.well-known/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        // Assistant consent pages: personal, and must not be framed by another
        // site that could trick an owner into clicking Allow
        source: "/oauth/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      {
        // Feedback pages: the address is a player's private link
        source: "/l/:leagueSlug/feedback/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        // League loading images: the URL changes on every upload, so cache them
        // (must come after the /api rule above, which would otherwise win)
        source: "/api/uploads/league-images/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Cache user-uploaded content for 1 year
        source: "/uploads/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
  webpack: (config, { dev, isServer }) => {
    // Production optimizations
    if (!dev) {
      config.optimization = {
        ...config.optimization,
        nodeEnv: "production",
        minimize: true,
        mergeDuplicateChunks: true,
        removeEmptyChunks: true,
      };
    }
    return config;
  },
};

module.exports = withPWA(nextConfig);
