import type { NextConfig } from "next";

const config: NextConfig = {
  allowedDevOrigins: process.env.PHANTOM_DEV_HOST ? [process.env.PHANTOM_DEV_HOST] : [],
  // src/proxy.ts makes Next hold each request body in memory, 10 MB by default. A longer body is cut here,
  // so this must stay above the 1 MiB scan limit for the route to still refuse it.
  experimental: { proxyClientMaxBodySize: "2mb" },
};

export default config;
