/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pacote para Windows (npm run pacote:windows): servidor autocontido em .next/standalone
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" } : {}),
  serverExternalPackages: [],
  // extrato bancário (Conciliação) vai por server action
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [...(config.externals || []), { "node:sqlite": "commonjs node:sqlite" }];
    }
    return config;
  },
};
export default nextConfig;
