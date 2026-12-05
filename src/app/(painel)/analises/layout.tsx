import { AbasRota } from "@/components/abas-rota";

const ABAS: [string, string][] = [
  ["/analises/projecao", "Projeção"], ["/analises/dre", "DRE"], ["/analises/rentabilidade", "Rentabilidade"], ["/analises/reajuste", "Reajuste anual"],
];

export default function LayoutAnalises({ children }: { children: React.ReactNode }) {
  return (
    <>
      <h1>Análises</h1>
      <AbasRota abas={ABAS} />
      {children}
    </>
  );
}
