// Next.js makes the pictures smaller before it sends them, and only takes them from addresses named here.
const posUrl = process.env.POS_URL?.trim().replace(/\/+$/, '');
const picturesUrl = process.env.PICTURES_URL?.trim().replace(/\/+$/, '');
const patterns = [posUrl && `${posUrl}/uploads/**`, picturesUrl && `${picturesUrl}/**`].filter(Boolean).map((address) => new URL(address));

// The POS on this computer or in this building. Next.js refuses such an address unless it is told that it is meant.
const isNearby = ({ hostname }) => !hostname.includes('.') || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The tests with a POS build beside the real one, not over it.
  distDir: process.env.SHOP_BUILD_DIR || '.next',
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  images: { remotePatterns: patterns, dangerouslyAllowLocalIP: patterns.some(isNearby) },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
