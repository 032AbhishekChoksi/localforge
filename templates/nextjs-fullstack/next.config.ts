import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  turbopack: {
    rules: {
      "*.tsx": {
        condition: {
          all: ["development", { not: "foreign" }, { path: /^src\// }],
        },
        loaders: [path.join(import.meta.dirname, "scripts/lf-source-loader.cjs")],
        as: "*.tsx",
      },
    },
  },
};

export default nextConfig;
