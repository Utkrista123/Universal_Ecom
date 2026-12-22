import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@repo/sdk'],
  devIndicators: false,
  experimental: { useTypeScriptCli: false },
};

export default nextConfig;
