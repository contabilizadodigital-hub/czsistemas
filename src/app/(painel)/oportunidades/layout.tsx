import { AbasRota } from "@/components/abas-rota";
import { getDb } from "@/lib/db";
import { abasVendas } from "@/lib/menu-vendas";

export default function LayoutOportunidades({ children }: { children: React.ReactNode }) {
  const abas = abasVendas(getDb()).oportunidades;
  return (
    <>
      <h1>Oportunidades</h1>
      {abas.length > 1 && <AbasRota abas={abas} />}
      {children}
    </>
  );
}
