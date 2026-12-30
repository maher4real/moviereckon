/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/watch-sources/{files,fetch}": [
      "./scripts/nuvio-runner.cjs", "./scripts/yoru-*.local",
      "./node_modules/quickjs-emscripten-core/{package.json,dist/*.js}",
      "./node_modules/@jitl/quickjs-*/{package.json,dist/*.js,dist/*.cjs}",
    ],
  },
  serverExternalPackages: ["@grpc/grpc-js", "@grpc/proto-loader"],
  images: {
    formats: ["image/avif", "image/webp"],
    // TMDB/avatar URLs are content-addressed, so optimized variants can live long.
    minimumCacheTTL: 2592000,
    remotePatterns: [
      { protocol: "https", hostname: "image.tmdb.org" },
      { protocol: "https", hostname: "**.public.blob.vercel-storage.com" },
      { protocol: "https", hostname: "**.googleusercontent.com" },
      { protocol: "https", hostname: "secure.gravatar.com" },
      { protocol: "https", hostname: "www.gravatar.com" },
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
    ],
  },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "@radix-ui/react-dialog",
      "@radix-ui/react-select",
      "@radix-ui/react-tooltip",
      "@radix-ui/react-tabs",
      "@radix-ui/react-popover",
      "@radix-ui/react-dropdown-menu",
    ],
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias || {}),
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
      ".cjs": [".cts", ".cjs"],
    };

    return config;
  },
};

export default nextConfig;
