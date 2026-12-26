import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the floating dev badge sits on top of the workspace's bottom-left controls
  devIndicators: false,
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
