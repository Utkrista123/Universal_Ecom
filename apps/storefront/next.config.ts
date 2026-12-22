import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  distDir: process.env.STOREFRONT_DIST_DIR ?? '.next',
  transpilePackages: ['@repo/sdk'],
  experimental: {
    useTypeScriptCli: false,
  },
};

export default nextConfig;
