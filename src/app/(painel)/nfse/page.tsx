import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { brl, dataBR, nomeMes, plural } from "@/lib/util";
import { Ajuda } from "@/components/ui";
import {
  contarNotas, ESTADO_NOTA, filaParaEmitir, lerFiscal, listarNotas, resumoNotas, type FiltroNotas,
} from "@/lib/nfse/servico";

type SP = Promise<{ ver?: string }>;

const FILTROS: [FiltroNotas, string][] = [["atencao", "Precisa de atenção"], ["autorizadas", "Autorizadas"], ["canceladas", "Canceladas"], ["todas", "Todas"]];

/**
 * Fiscal › Notas fiscais: só lista e leva para onde agir. Emitir, cancelar e reenviar continuam nos mesmos botões
 * de antes (Faturamento e ficha da fatura); esta tela não transmite nada.
 */
export default async function NotasFiscais({ searchParams }: { searchParams: SP }) {
  await exigirLogin("financeiro.ver");
  const db = getDb();
  const sp = await searchParams;
  const cfg = lerFiscal(db);
  const resumo = resumoNotas(db);
  const cont = contarNotas(db);
  const fila = filaParaEmitir(db);
  const ver = (FILTROS.find(([k]) => k === sp.ver)?.[0]) ?? (cont.atencao > 0 ? "atencao" : "todas");
  const notas = listarNotas(db, ver);
  const producao = cfg.ambiente === "1";
  return (
    <>
      <div className="barra">
        <div>
          <h1>Notas fiscais</h1>
          <p className="sub" style={{ margin: 0 }}>NFS-e emitidas pela Central, mais novas primeiro.</p>
        </div>
        <div className="acoes">
          <span className={`tag ${producao ? "bad" : "info"}`}>{producao ? "Produção" : "Produção restrita (teste)"}</span>
          <Ajuda texto="O ambiente só muda em Configurações › Fiscal, e só você troca. A lista mostra as notas do ambiente atual." />
        </div>
      </div>

      {!resumo.configurada && (
        <div className="aviso">A NFS-e não está configurada (CNPJ do escritório e certificado A1). <Link href="/configuracoes#fiscal">Configurar</Link></div>
      )}

      {fila.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra">
            <div><h2 style={{ margin: 0 }}>Notas para emitir</h2>
              <p className="muted" style={{ margin: "4px 0 0" }}>{plural(fila.length, "fatura")} sem nota · {brl(fila.reduce((t, f) => t + f.valor_centavos, 0))}</p></div>
            <Link className="btn" href="/faturamento#fila">Conferir e emitir</Link>
          </div>
        </div>
      )}

      <div className="card">
        <div className="abas" style={{ marginTop: 0 }}>
          {FILTROS.map(([k, r]) => (
            <Link key={k} href={`/nfse?ver=${k}`} className={ver === k ? "ativa" : ""} aria-current={ver === k ? "page" : undefined}>
              {r} <b>{cont[k]}</b>
            </Link>
          ))}
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th><th>Competência</th><th>Número</th><th>Situação</th><th className="num">Valor</th><th></th></tr></thead>
          <tbody>
            {notas.length === 0 && <tr><td colSpan={6} className="muted">Nenhuma nota aqui.</td></tr>}
            {notas.map((n) => {
              const e = ESTADO_NOTA[n.status];
              return (
                <tr key={n.id}>
                  <td><Link href={`/clientes?id=${n.cliente_id}`}>{n.cliente}</Link><br /><small className="muted">{n.fatura}</small></td>
                  <td>{nomeMes(n.competencia)}</td>
                  <td>{n.numero_nfse ? `nº ${n.numero_nfse}` : <span className="muted">DPS {n.serie}/{n.numero_dps}</span>}
                    {n.emitida_em && <><br /><small className="muted">{dataBR(n.emitida_em.slice(0, 10))}</small></>}</td>
                  <td><span className={`tag ${e.tom}`}>{e.rotulo}</span></td>
                  <td className="num">{brl(n.valor_centavos)}</td>
                  <td className="num"><span style={{ display: "inline-flex", gap: 12 }}>
                    {n.status === "emitida" && <><a href={`/nfse/${n.id}/danfse`}>PDF</a><a href={`/nfse/${n.id}/xml`}>XML</a></>}
                    <Link href={`/faturamento?competencia=${n.competencia}`}>Abrir</Link>
                  </span></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </div>
    </>
  );
}
