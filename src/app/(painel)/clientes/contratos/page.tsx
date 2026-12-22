import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listarContratos, resumoContratos } from "@/lib/contratos";
import { brl, dataBR, hoje, plural } from "@/lib/util";
import { Ajuda, Aviso, Kpi } from "@/components/ui";
import { BotaoConfirmar } from "@/components/acoes";
import { preencherDataContrato } from "../../acoes";

export const dynamic = "force-dynamic";

const VER: [string, string][] = [["", "Pedem atenção"], ["ativos", "Ativos"], ["encerrados", "Encerrados"], ["todos", "Todos"]];
const casa = (m: number) => (m < 12 ? `${m} ${m === 1 ? "mês" : "meses"}` : `${plural(Math.floor(m / 12), "ano")}${m % 12 ? ` e ${m % 12} m` : ""}`);

export default async function Contratos({ searchParams }: { searchParams: Promise<{ ver?: string; msg?: string }> }) {
  await exigirLogin("financeiro.ver");
  const sp = await searchParams;
  const ver = sp.ver ?? "";
  const h = hoje();
  const todos = listarContratos(getDb(), h);
  const r = resumoContratos(todos);
  type L = typeof todos[number];
  const F: Record<string, (l: L) => boolean> = { "": (l) => l.status !== "cancelada" && l.situacao.atencao, ativos: (l) => l.status === "ativa",
    encerrados: (l) => l.status === "cancelada", todos: () => true };
  const filtro = F[ver] ?? F.todos;
  const lista = todos.filter(filtro).sort((a, b) => (a.situacao.dias ?? 99999) - (b.situacao.dias ?? 99999));
  const cont = (k: string) => todos.filter(F[k]).length;
  return (
    <>
      <div className="grid kpis">
        <Kpi rot="Receita contratada" val={`${brl(r.mrr)}/mês`} det={`${plural(r.ativos, "contrato ativo")} · ticket ${brl(r.ticketMedio)}`} ajuda="Soma dos contratos ativos, convertida para valor mensal (trimestral ÷ 3, anual ÷ 12)." />
        <Kpi rot="Vencem ou renovam em 60 dias" val={String(r.vencendo)} tom={r.vencendo ? "neg" : undefined} det="hora de conversar e reajustar" />
        <Kpi rot="Tempo médio de casa" val={casa(r.tempoMedioMeses)} det={`já pagou em média ${brl(r.ltvMedio)}`} ajuda="Meses desde o início de cada contrato ativo. O valor pago é a soma das faturas pagas por cliente." />
        <Kpi rot="Sem data de contrato" val={String(r.semData)} tom={r.semData ? "neg" : undefined} det={r.semData ? "registre na ficha do cliente" : "tudo registrado"} />
      </div>
      <Aviso msg={sp.msg} />
      {r.semData > 0 && (
        <form action={preencherDataContrato} className="card destaque barra">
          {todos.filter((l) => l.status === "ativa" && !l.contrato_data).map((l) => <input key={l.id} type="hidden" name="ids" value={l.id} />)}
          <span>{plural(r.semData, "contrato")} sem data de assinatura. Se foram assinados no início, use a data de início.</span>
          <BotaoConfirmar rotulo="Usar a data de início" titulo="Usar a data de início" confirmar="Preencher" classe="sec" perigo={false}
            texto={`${plural(r.semData, "contrato")} sem data ${r.semData === 1 ? "recebe" : "recebem"} a data de início da assinatura como data de assinatura. Nada mais muda; dá para ajustar cada um na ficha.`} />
        </form>
      )}
      <nav className="abas" aria-label="Filtro">
        {VER.map(([k, rot]) => <Link key={k} href={k ? `/clientes/contratos?ver=${k}` : "/clientes/contratos"} className={ver === k ? "ativa" : ""}>{rot} ({cont(k)})</Link>)}
      </nav>
      <div className="card tabela">
        {lista.length === 0 ? <p className="muted">Nenhum contrato aqui.</p> : (
          <table>
            <thead><tr><th>Cliente</th><th>Situação</th><th className="so-pc">Assinado em</th><th className="so-pc">Vigência</th><th>Vence / renova</th><th className="so-pc">Aniversário <Ajuda texto="Data para aplicar o reajuste anual (Análises › Reajuste anual)." /></th><th className="so-pc">Tempo de casa</th><th className="num">Valor/mês</th></tr></thead>
            <tbody>
              {lista.map((l) => (
                <tr key={l.id}>
                  <td><Link href={`/clientes?id=${l.cliente_id}#assinaturas`}>{l.cliente}</Link><div className="muted" style={{ fontSize: 12 }}>{l.plano}</div></td>
                  <td><span className={`tag ${l.situacao.tom}`}>{l.situacao.rot}</span></td>
                  <td className="so-pc">{l.contrato_data ? dataBR(l.contrato_data) : <span className="muted">—</span>}</td>
                  <td className="so-pc">{l.vigencia_meses ? `${l.vigencia_meses} meses${l.renova_auto ? " (renova)" : ""}` : "indeterminada"}</td>
                  <td>{l.situacao.venceEm ? dataBR(l.situacao.venceEm) : "—"}</td>
                  <td className="so-pc">{l.status === "cancelada" ? "—" : dataBR(l.situacao.aniversario)}</td>
                  <td className="so-pc">{casa(l.meses_casa)}</td>
                  <td className="num">{brl(l.mensal_centavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
