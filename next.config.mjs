/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pacote para Windows (npm run pacote:windows): servidor autocontido em .next/standalone
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" } : {}),
  // NFS-e: o validador XSD (WebAssembly) carrega arquivos próprios em tempo de execução; não pode ser empacotado
  // Guias: o pdf.js carrega o "worker" em tempo de execução (só texto; não usa o canvas)
  serverExternalPackages: ["xmllint-wasm", "xml-crypto", "node-forge", "pdfjs-dist"],
  // no pacote standalone, leva o pacote inteiro (o .wasm é lido do disco) e os esquemas XSD oficiais
  outputFileTracingIncludes: { "/**": ["./node_modules/xmllint-wasm/**", "./nfse-xsd/**", "./node_modules/pdfjs-dist/legacy/build/pdf.mjs", "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/package.json"] },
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
