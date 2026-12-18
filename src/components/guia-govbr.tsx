/**
 * Passo a passo para o cliente assinar o contrato de graça pelo gov.br (página pública do link).
 * Texto resumido das etapas oficiais em gov.br/governodigital (Assinatura Eletrônica). Ilustrações próprias, simples.
 * O site (site/api/link.php) mostra o mesmo texto e os mesmos desenhos.
 */

const tracos = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Desenhos: 1 baixar PDF, 2 entrar com a conta, 3 assinar no documento, 4 devolver o arquivo. */
export const DESENHOS_GOVBR: string[][] = [
  ["M12 4h11l7 7v21H12z", "M23 4v7h7", "M21 16v10", "M17 22l4 4 4-4"],
  ["M13 4h14a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M17 32h6", "M20 15a3 3 0 1 0 0-.1", "M15 25c1-3 3-4 5-4s4 1 5 4"],
  ["M8 4h13l6 6v14", "M21 4v6h6", "M8 4v28h11", "M12 16h10", "M12 21h7", "M22 34l2-6 10-10 4 4-10 10z", "M32 20l4 4"],
  ["M20 26V10", "M14 16l6-6 6 6", "M8 26v6a2 2 0 0 0 2 2h20a2 2 0 0 0 2-2v-6"],
];

function Desenho({ n }: { n: number }) {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" style={{ flex: "0 0 40px", color: "var(--primary-2)" }}>
      {DESENHOS_GOVBR[n].map((d) => <path key={d} d={d} {...tracos} />)}
    </svg>
  );
}

export function GuiaGovbr({ linkPdf }: { linkPdf: string }) {
  const passos: React.ReactNode[] = [
    <><a href={linkPdf}>Baixe o contrato (PDF)</a> no seu celular ou computador.</>,
    <>Abra <a href="https://assinador.iti.br" target="_blank" rel="noreferrer">assinador.iti.br</a> e entre com sua conta gov.br (CPF e senha). A conta precisa ser nível prata ou ouro.</>,
    <>Toque em “Escolher arquivo” e escolha o contrato. Toque no lugar da assinatura, depois em “Assinar digitalmente”, e confirme com o código que chega no aplicativo gov.br.</>,
    <>Baixe o arquivo assinado e envie aqui embaixo. Não use “Imprimir” para salvar: o arquivo impresso perde a assinatura.</>,
  ];
  return (
    <ol className="guia-govbr" style={{ listStyle: "none", padding: 0, margin: "0 0 12px", display: "grid", gap: 10 }}>
      {passos.map((p, i) => (
        <li key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start", background: "var(--primary-weak)", borderRadius: 12, padding: 10 }}>
          <Desenho n={i} />
          <div><strong>{i + 1}.</strong> {p}</div>
        </li>
      ))}
    </ol>
  );
}
