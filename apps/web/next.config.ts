import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  transpilePackages: ["@localforge/shared", "@localforge/db"],
  serverExternalPackages: ["pg-boss", "pg"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
