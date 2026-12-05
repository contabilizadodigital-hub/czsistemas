import { AbasRota } from "@/components/abas-rota";
import { getDb } from "@/lib/db";
import { abasVendas } from "@/lib/menu-vendas";

export default function LayoutMarketing({ children }: { children: React.ReactNode }) {
  const abas = abasVendas(getDb()).marketing;
  return (
    <>
      <h1>Marketing</h1>
      {abas.length > 1 && <AbasRota abas={abas} />}
      {children}
    </>
  );
}
