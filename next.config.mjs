/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pacote para Windows (npm run pacote:windows): servidor autocontido em .next/standalone
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" } : {}),
  // NFS-e: o validador XSD (WebAssembly) carrega arquivos próprios em tempo de execução; não pode ser empacotado
  serverExternalPackages: ["xmllint-wasm", "xml-crypto", "node-forge"],
  // no pacote standalone, leva o pacote inteiro (o .wasm é lido do disco) e os esquemas XSD oficiais
  outputFileTracingIncludes: { "/**": ["./node_modules/xmllint-wasm/**", "./nfse-xsd/**"] },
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
