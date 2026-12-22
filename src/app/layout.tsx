import "./globals.css";
import type { Metadata } from "next";
import { lerConfig } from "@/lib/config";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const nome = lerConfig(getDb(), "escritorio_nome");
  return { title: nome, description: `${nome}: faturamento, despesas, projeção, clientes e integrações do escritório.` };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
