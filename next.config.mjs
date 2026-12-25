/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pacote para Windows (npm run pacote:windows): servidor autocontido em .next/standalone
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" } : {}),
  // NFS-e: o validador XSD (WebAssembly) carrega arquivos próprios em tempo de execução; não pode ser empacotado
  // WhatsApp: o Baileys (e o libsignal) carrega os próprios arquivos em tempo de execução
  // Guias: o pdf.js carrega o "worker" em tempo de execução (só texto; não usa o canvas)
  serverExternalPackages: ["xmllint-wasm", "xml-crypto", "node-forge", "pdfjs-dist", "@whiskeysockets/baileys", "pino"],
  // no pacote standalone, leva o pacote inteiro (o .wasm é lido do disco) e os esquemas XSD oficiais
  outputFileTracingIncludes: { "/**": ["./node_modules/xmllint-wasm/**", "./nfse-xsd/**", "./node_modules/pdfjs-dist/legacy/build/pdf.mjs", "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/package.json"] },
  // extrato bancário (Conciliação) vai por server action
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // cabeçalhos de proteção: não abre dentro de site de terceiros, não "adivinha" o tipo de arquivo e
  // não manda o endereço (que pode ter token de link público) para sites externos
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "same-origin" },
      // na internet: sempre https (o navegador ignora em http, como no computador) e fora do Google
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ] }];
  },
  poweredByHeader: false,
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [...(config.externals || []), { "node:sqlite": "commonjs node:sqlite" }];
    }
    return config;
  },
};
export default nextConfig;
