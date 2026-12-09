import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Off on purpose: every page is per-user and auth-gated, so prerendering buys nothing here.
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
