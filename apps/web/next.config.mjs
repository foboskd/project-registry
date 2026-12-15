/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  // В docker-compose запросы /api на API отправляет nginx, здесь ничего не нужно.
  // Без nginx (локальная разработка или сборка с API_URL) /api проксирует сам Next.js.
  async rewrites() {
    const target =
      process.env.API_URL ?? (process.env.NODE_ENV !== 'production' ? 'http://localhost:3001' : null);
    return target ? [{ source: '/api/:path*', destination: `${target}/api/:path*` }] : [];
  },
};

export default nextConfig;
