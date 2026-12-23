import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  reactStrictMode: true,
  // The workspace packages are TypeScript sources.
  transpilePackages: ['@playground/docmap', '@playground/scenarios', '@playground/sim-core'],
};

export default nextConfig;
