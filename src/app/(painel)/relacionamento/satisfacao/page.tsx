import Link from "next/link";
import { headers } from "next/headers";
import { BotaoConfirmar, MenuMais } from "@/components/acoes";
import { Ajuda, Aviso, Kpi } from "@/components/ui";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { prefixoLink, siteConectado } from "@/lib/links-publicos";
import { candidatosNps, categoria, evolucao, mensagemNps, nomeTrimestre, pesquisasDo, trimestreDe } from "@/lib/nps";
import { pode } from "@/lib/usuarios";
import { dataBR, hoje, plural } from "@/lib/util";
import { enviarLoteAcao, marcarEnviadaAcao, prepararLoteAcao, publicarLoteAcao, registrarNotaAcao, tirarDoLoteAcao } from "../../acoes-nps";

type SP = Promise<{ msg?: string }>;
const TOM: Record<string, string> = { promotor: "ok", neutro: "warn", detrator: "bad" };

/** Relacionamento › Satisfação: uma pergunta por trimestre, preparada em lote, enviada no seu clique. */
export default async function Satisfacao({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const editar = pode(u, "cadastros.editar");
  const sp = await searchParams;
  const db = getDb();
  const hj = hoje();
  const t = trimestreDe(hj);
  const evo = evolucao(db, hj);
  const r = evo.at(-1)!;
  const ant = evo.at(-2)!;
  const lote = pesquisasDo(db, t);
  const faltam = candidatosNps(db, t).length;
  const zap = Boolean(sistemaZapflow(db));
  const h = await headers();
  const { prefixo: base } = prefixoLink(db, "s", `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`);
  const site = Boolean(siteConectado(db));
  const naoPublicadas = site ? lote.filter((p) => p.nota === null && !p.link_publicado_em).length : 0;
  const aEnviar = lote.filter((p) => !p.enviada_em && p.nota === null);
  const comTel = aEnviar.filter((p) => p.telefone).length;
  const respostas = lote.filter((p) => p.nota !== null).sort((a, b) => a.nota! - b.nota!);

  return (
    <>
      <Aviso msg={sp.msg} />
      <div className="grid kpis" style={{ marginBottom: 16 }}>
        <Kpi rot={`NPS · ${nomeTrimestre(t)}`} val={r.nps === null ? "—" : String(r.nps)} tom={r.nps === null ? undefined : r.nps >= 0 ? "pos" : "neg"}
          det={ant.nps === null ? "promotores − detratores" : `trimestre anterior: ${ant.nps}`} />
        <Kpi rot="Respostas" val={`${r.respostas} de ${r.enviadas}`} det={r.enviadas ? `${Math.round((r.respostas / r.enviadas) * 100)}% responderam` : "nada enviado ainda"} />
        <Kpi rot="Promotores (9 e 10)" val={String(r.promotores)} tom={r.promotores ? "pos" : undefined} />
        <Kpi rot="Detratores (0 a 6)" val={String(r.detratores)} tom={r.detratores ? "neg" : undefined} det={r.detratores ? "aparecem em Clientes em risco" : undefined} />
      </div>

      <div className="card" id="lote" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Pesquisa do trimestre <Ajuda texto="Uma pergunta: de 0 a 10, quanto recomendaria o escritório. Cada cliente recebe um link só dele. Preparar o lote não envia nada." /></h2>
          {editar && (
            <div className="acoes">
              {faltam > 0 && (
                <form action={prepararLoteAcao}>
                  <BotaoConfirmar rotulo={lote.length ? `Incluir ${plural(faltam, "cliente")}` : "Preparar lote"} classe="" perigo={false} titulo="Preparar lote" confirmar="Preparar"
                    texto={`Prepara a pesquisa de ${plural(faltam, "cliente ativo")}. Nada é enviado: você confere e envia depois.`} />
                </form>
              )}
              {zap && comTel > 0 && (
                <form action={enviarLoteAcao}>
                  <BotaoConfirmar rotulo={`Enviar ${comTel} pelo ZapFlow`} classe="" perigo={false} titulo="Enviar pesquisa" confirmar={`Enviar ${comTel}`}
                    texto={`Envia uma mensagem para cada um dos ${plural(comTel, "cliente")} abaixo ainda não enviados, pelo ZapFlow. Exemplo: “${aEnviar[0] ? mensagemNps(db, aEnviar[0], base) : ""}”`} />
                </form>
              )}
            </div>
          )}
        </div>
        {naoPublicadas > 0 && editar && (
          <form action={publicarLoteAcao} className="aviso erro linha" style={{ alignItems: "center", justifyContent: "space-between" }}>
            <span>{plural(naoPublicadas, "link")} fora do site: o cliente não conseguiria abrir.</span>
            <button className="mini" type="submit">Publicar no site</button>
          </form>
        )}
        {!site && lote.length > 0 && <p className="muted" style={{ fontSize: 13, margin: "0 0 8px" }}>Sem o site conectado, o link só abre neste computador. <Link href="/integracoes">Conectar site</Link></p>}
        {lote.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma pesquisa preparada neste trimestre.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Cliente</th><th>Enviada</th><th>Nota</th><th>Comentário</th>{editar && <th />}</tr></thead>
            <tbody>{lote.map((p) => {
              const wa = telefoneWhatsApp(p.telefone);
              return (
                <tr key={p.id}>
                  <td><Link href={`/clientes?id=${p.cliente_id}`}>{p.cliente}</Link>{!p.telefone && <div className="muted" style={{ fontSize: 12 }}>sem telefone</div>}</td>
                  <td>{p.enviada_em ? `${dataBR(p.enviada_em)}${p.enviada_como === "zapflow" ? " · ZapFlow" : ""}` : <span className="muted">não</span>}</td>
                  <td>{p.nota === null ? <span className="muted">—</span> : <span className={`tag ${TOM[categoria(p.nota)]}`}>{p.nota}</span>}
                    {p.resposta_por === "manual" && <div className="muted" style={{ fontSize: 12 }}>registrada por você</div>}</td>
                  <td style={{ maxWidth: 320 }}>{p.comentario ?? ""}</td>
                  {editar && <td>
                    <div className="acoes" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                      {!p.enviada_em && p.nota === null && wa && (
                        <a className="btn mini sec" href={`https://wa.me/${wa}?text=${encodeURIComponent(mensagemNps(db, p, base))}`} target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>
                      )}
                      {p.nota === null && (
                        <MenuMais rotulo={`Mais ações: ${p.cliente}`}>
                          <form action={registrarNotaAcao} className="linha" style={{ padding: 6, flexWrap: "nowrap" }}>
                            <input type="hidden" name="id" value={p.id} />
                            <input name="nota" type="number" min={0} max={10} required aria-label={`Nota de ${p.cliente}`} placeholder="nota" style={{ width: 70 }} />
                            <button className="mini sec" type="submit">Registrar nota</button>
                          </form>
                          {!p.enviada_em && <form action={marcarEnviadaAcao}><input type="hidden" name="id" value={p.id} /><button className="mini sec" type="submit">Marcar como enviada</button></form>}
                          {!p.enviada_em && <form action={tirarDoLoteAcao}><input type="hidden" name="id" value={p.id} />
                            <BotaoConfirmar rotulo="Tirar do lote…" classe="mini sec" titulo="Tirar do lote" confirmar="Tirar" texto={`${p.cliente} não recebe a pesquisa deste trimestre.`} /></form>}
                        </MenuMais>
                      )}
                    </div>
                  </td>}
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </div>

      {respostas.some((p) => p.comentario) && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>O que disseram</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {respostas.filter((p) => p.comentario).map((p) => <li key={p.id}><span className={`tag ${TOM[categoria(p.nota!)]}`}>{p.nota}</span> {p.cliente}: “{p.comentario}”</li>)}
          </ul>
        </div>
      )}

      <details className="card">
        <summary>Últimos trimestres</summary>
        <div className="tabela"><table>
          <thead><tr><th>Trimestre</th><th className="num">NPS</th><th className="num">Respostas</th><th className="num">Promotores</th><th className="num">Neutros</th><th className="num">Detratores</th></tr></thead>
          <tbody>{[...evo].reverse().map((e) => (
            <tr key={e.trimestre}><td>{nomeTrimestre(e.trimestre)}</td><td className="num">{e.nps ?? "—"}</td><td className="num">{e.respostas} de {e.enviadas}</td>
              <td className="num">{e.promotores}</td><td className="num">{e.neutros}</td><td className="num">{e.detratores}</td></tr>))}
          </tbody>
        </table></div>
      </details>
    </>
  );
}
