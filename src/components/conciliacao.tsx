"use client";

import { plural } from "@/lib/util";

/** Marca (ou desmarca) as linhas com sugestão de alta confiança. Só marca: a baixa continua no botão "Dar baixa nas marcadas". */
export function MarcarSugestoes({ total }: { total: number }) {
  const alternar = (v: boolean) => document.querySelectorAll<HTMLInputElement>('input[name="marcar"][data-alta="1"]').forEach((i) => { i.checked = v; });
  if (!total) return null;
  return (<>
    <button type="button" className="mini sec" onClick={() => alternar(true)}>Marcar as {plural(total, "sugestão")} de alta confiança</button>
    <button type="button" className="mini sec" onClick={() => document.querySelectorAll<HTMLInputElement>('input[name="marcar"]').forEach((i) => { i.checked = false; })}>Desmarcar tudo</button>
  </>);
}

/** Ao trocar a fatura/despesa escolhida na linha, marca a linha (a pessoa escolheu: quer conciliar). */
export function EscolhaAlvo({ id, children, padrao }: { id: number; children: React.ReactNode; padrao: string }) {
  return (
    <select name={`alvo_${id}`} defaultValue={padrao} style={{ maxWidth: 340 }}
      onChange={(e) => { const c = document.getElementById(`marcar_${id}`) as HTMLInputElement | null; if (c) c.checked = !!e.target.value; }}>
      {children}
    </select>
  );
}
