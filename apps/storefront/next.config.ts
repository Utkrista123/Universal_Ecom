import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  distDir: process.env.STOREFRONT_DIST_DIR ?? '.next',
  transpilePackages: ['@repo/sdk'],
  images: { remotePatterns: [{ protocol: 'https', hostname: 'picsum.photos' }] },
  experimental: {
    useTypeScriptCli: false,
  },
};

export default nextConfig;
