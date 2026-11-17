/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@aass/shared'],
  reactStrictMode: true,
  /**
   * Same-origin API proxy.
   *
   * The browser always talks to `/v1/...` on THIS origin; these rewrites forward
   * the request to the API — `http://localhost:4000` locally, the deployed API
   * (e.g. `https://aass-api.vercel.app`) in production via `API_PROXY_TARGET`.
   *
   * Why: it removes cross-origin requests entirely, so `CORS_ORIGIN` stops
   * being a deploy-blocking variable and cookies/headers/credentials behave
   * like first-party traffic. On Vercel this runs as an edge proxy in front of
   * the API function deployment.
   */
  async rewrites() {
    const target = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';
    return [{ source: '/v1/:path*', destination: `${target}/v1/:path*` }];
  },
};

export default nextConfig;
