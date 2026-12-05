import { AbasRota } from "@/components/abas-rota";
import { getDb } from "@/lib/db";
import { abasVendas } from "@/lib/menu-vendas";

export default function LayoutRelacionamento({ children }: { children: React.ReactNode }) {
  const abas = abasVendas(getDb()).relacionamento;
  return (
    <>
      <h1>Relacionamento</h1>
      {abas.length > 1 && <AbasRota abas={abas} />}
      {children}
    </>
  );
}
