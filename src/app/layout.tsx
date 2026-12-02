import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Central do Escritório",
  description: "Central do escritório CZ Sistemas: faturamento, despesas, projeção, atendimento e integrações.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
