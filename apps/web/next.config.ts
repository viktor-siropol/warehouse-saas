import type { NextConfig } from "next";

const securityHeaders = [
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin",
  },
];

const nextConfig: NextConfig = {
  devIndicators: false,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },

  experimental: {
    serverActions: {
      bodySizeLimit: "3mb",
    },
  },
};

const warehouseOriginal = nextConfig;

const warehouseConfig: import('next').NextConfig = warehouseOriginal;
const warehouseHeaders = warehouseConfig.headers?.bind(warehouseConfig);

export default {
  ...warehouseConfig,
  async headers() {
    const existing = warehouseHeaders ? await warehouseHeaders() : [];
    return [
      ...existing,
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'" },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
} satisfies import('next').NextConfig;
