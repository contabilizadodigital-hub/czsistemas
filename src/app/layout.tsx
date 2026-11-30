import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Central CZ Sistemas",
  description: "Gestão de faturamento, despesas, projeção e integrações dos sistemas CZ.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
