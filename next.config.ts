import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: false,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    // yt-dlp and file streams run only in the Node.js runtime.
    serverActions: { bodySizeLimit: '2mb' },
  },
};

export default nextConfig;
