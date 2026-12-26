import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The website forwards /api/* to the API, so both run as one service and the
  // browser talks to a single address.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.API_INTERNAL_URL ?? "http://localhost:4000"}/api/:path*` }];
  },
  // A short link for customers to print on labels and send in messages.
  async redirects() {
    return [{ source: "/t", destination: "/track", permanent: false }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
