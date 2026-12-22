import Link from "next/link";
import { BotaoConfirmar, MenuMais } from "@/components/acoes";
import { CampoArquivo } from "@/components/campos";
import { Ajuda } from "@/components/ui";
import { getDb } from "@/lib/db";
import { caixas, frequencias, mensagens, ORGAOS, type Caixa, type Orgao } from "@/lib/governo";
import { dataBR, hoje, plural } from "@/lib/util";
import { conferidoAcao, mensagemStatusAcao, registrarMensagemAcao, salvarCaixasAcao } from "../acoes-obrigacoes";

const LISTA_ORGAOS = Object.keys(ORGAOS) as Orgao[];

function Situacao({ c }: { c: Caixa }) {
  const txt = c.dias === null ? "nunca conferida" : c.dias === 0 ? "conferida hoje" : `há ${plural(c.dias, "dia")}`;
  return <span className={`tag ${c.atrasada ? (c.dias === null || c.dias >= c.frequencia * 2 ? "bad" : "warn") : "ok"}`} title={c.ultima_por ? `por ${c.ultima_por}` : undefined}>{txt}</span>;
}

/**
 * Obrigações › Governo: controle manual das caixas postais. Você confere no portal e registra aqui;
 * a Central não acessa e-CAC, DTE nem prefeitura.
 */
export function AbaGoverno({ editar, ver, nova, todasCaixas }: { editar: boolean; ver?: string; nova?: boolean; todasCaixas?: boolean }) {
  const db = getDb();
  const d = hoje();
  const lista = caixas(db, d);
  const msgs = mensagens(db, d, ver === "todas" ? "todas" : "abertas");
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];
  const base = "/obrigacoes?aba=governo";
  const aqui = `${base}${ver === "todas" ? "&ver=todas" : ""}${todasCaixas ? "&caixas=todas" : ""}`;

  const porCliente = new Map<number, { nome: string; caixas: Partial<Record<Orgao, Caixa>> }>();
  for (const c of lista) {
    const x = porCliente.get(c.cliente_id) ?? { nome: c.cliente, caixas: {} };
    x.caixas[c.orgao] = c;
    porCliente.set(c.cliente_id, x);
  }
  const linhas = [...porCliente.entries()].filter(([, x]) => todasCaixas || Object.values(x.caixas).some((c) => c!.atrasada));
  const orgaosUsados = LISTA_ORGAOS.filter((o) => lista.some((c) => c.orgao === o));
  const freq = frequencias(db);
  const ligadas = new Set(lista.map((c) => `${c.cliente_id}:${c.orgao}`));
  const primeiraVez = lista.length === 0;

  return (<>
    {editar && (nova ? (
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Registrar mensagem <Ajuda texto="Mensagem que você viu na Caixa Postal do e-CAC, no DTE da SEFAZ-ES ou no domicílio eletrônico da prefeitura. Com prazo, ela aparece no Meu dia 7 dias antes. Registrar também conta como conferência dessa caixa." /></h2>
          <Link className="btn sec" href={base}>Fechar</Link>
        </div>
        <form action={registrarMensagemAcao} className="linha" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <label>Cliente<select name="cliente_id" required defaultValue=""><option value="" disabled>— escolha —</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
          <label>Órgão<select name="orgao" required>{LISTA_ORGAOS.map((o) => <option key={o} value={o}>{ORGAOS[o]}</option>)}</select></label>
          <label style={{ flex: 1, minWidth: 240 }}>Assunto<input name="assunto" required maxLength={200} placeholder="Ex.: Intimação, termo de exclusão, aviso de pendência" /></label>
          <label>Recebida em<input type="date" name="recebida_em" defaultValue={d} /></label>
          <label>Prazo (se houver)<input type="date" name="prazo" /></label>
          <label style={{ flexBasis: "100%" }}>Observação<input name="observacao" maxLength={1000} placeholder="O que precisa ser feito" /></label>
          <CampoArquivo name="anexo" accept="application/pdf,image/png,image/jpeg" rotulo="Anexo (PDF ou print, até 3 MB)" />
          <button type="submit">Registrar</button>
        </form>
      </div>
    ) : (
      <div className="acoes" style={{ marginBottom: 12 }}>
        <Link className="btn" href={`${base}&nova=1`}>Registrar mensagem</Link>
      </div>
    ))}

    <div className="card" style={{ marginBottom: 16 }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Mensagens</h2>
        <div className="abas" style={{ margin: 0 }}>
          <Link className={ver !== "todas" ? "ativa" : ""} href={base}>Em aberto</Link>
          <Link className={ver === "todas" ? "ativa" : ""} href={`${base}&ver=todas`}>Todas</Link>
        </div>
      </div>
      {msgs.length === 0 ? <p className="muted" style={{ margin: 0 }}>{ver === "todas" ? "Nenhuma mensagem registrada." : "Nenhuma mensagem em aberto."}</p> : (
        <div className="tabela"><table>
          <thead><tr><th>Prazo</th><th>Cliente</th><th>Órgão</th><th>Assunto</th><th>Recebida</th><th></th></tr></thead>
          <tbody>{msgs.map((m) => (
            <tr key={m.id}>
              <td>{m.status === "resolvida" ? <span className="tag ok">Resolvida</span>
                : m.prazo ? <span className={`tag ${m.dias! < 0 ? "bad" : m.dias! <= 7 ? "warn" : ""}`}>{dataBR(m.prazo)}</span> : <span className="muted">sem prazo</span>}</td>
              <td>{m.cliente}</td>
              <td>{ORGAOS[m.orgao]}</td>
              <td>{m.assunto}{m.observacao && <div className="muted">{m.observacao}</div>}</td>
              <td>{dataBR(m.recebida_em)}</td>
              <td>
                <div className="acoes" style={{ justifyContent: "flex-end" }}>
                  {m.anexo_nome && <a className="btn sec mini" href={`/obrigacoes/governo/${m.id}`} target="_blank" rel="noopener noreferrer">Anexo ↗</a>}
                  {editar && m.status === "aberta" && <form action={mensagemStatusAcao}>
                    <input type="hidden" name="id" value={m.id} /><input type="hidden" name="voltar" value={aqui} />
                    <button type="submit" className="mini" name="acao" value="resolver">Resolvida</button>
                  </form>}
                  {editar && <MenuMais>
                    {m.status === "resolvida" && <form action={mensagemStatusAcao}>
                      <input type="hidden" name="id" value={m.id} /><input type="hidden" name="voltar" value={aqui} />
                      <button type="submit" name="acao" value="reabrir">Reabrir</button>
                    </form>}
                    <form action={mensagemStatusAcao}>
                      <input type="hidden" name="id" value={m.id} /><input type="hidden" name="voltar" value={aqui} />
                      <BotaoConfirmar rotulo="Excluir…" name="acao" value="excluir" titulo="Excluir mensagem"
                        texto={<>A mensagem “{m.assunto}” de <strong>{m.cliente}</strong> e o anexo serão apagados da Central.</>} confirmar="Excluir" />
                    </form>
                  </MenuMais>}
                </div>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>

    <div className="card" style={{ marginBottom: 16 }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Caixas postais <Ajuda texto={`Confira no portal e clique em “Conferido, nada novo”. Fica atrasada depois de ${plural(freq.ecac, "dia")} no e-CAC, ${freq.dte_es} no DTE e ${freq.prefeitura} na prefeitura (muda em “Configurar”).`} /></h2>
        {lista.length > 0 && <div className="abas" style={{ margin: 0 }}>
          <Link className={!todasCaixas ? "ativa" : ""} href={`${base}${ver === "todas" ? "&ver=todas" : ""}`}>A conferir</Link>
          <Link className={todasCaixas ? "ativa" : ""} href={`${base}${ver === "todas" ? "&ver=todas" : ""}&caixas=todas`}>Todas</Link>
        </div>}
      </div>
      {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma caixa ligada. Abra “Configurar caixas e frequência” abaixo e marque o que conferir de cada cliente.</p>
        : linhas.length === 0 ? <p className="muted" style={{ margin: 0 }}>Tudo conferido dentro do prazo.</p> : (
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th>{orgaosUsados.map((o) => <th key={o}>{ORGAOS[o]}</th>)}</tr></thead>
          <tbody>{linhas.map(([id, x]) => (
            <tr key={id}>
              <td>{x.nome}</td>
              {orgaosUsados.map((o) => {
                const c = x.caixas[o];
                if (!c) return <td key={o}><span className="muted">—</span></td>;
                return (
                  <td key={o}>
                    <div className="acoes">
                      <Situacao c={c} />
                      {editar && <form action={conferidoAcao}>
                        <input type="hidden" name="cliente_id" value={id} /><input type="hidden" name="orgao" value={o} /><input type="hidden" name="voltar" value={aqui} />
                        <button type="submit" className="mini sec" title={`${ORGAOS[o]} de ${x.nome}: conferido hoje, nada novo`}>Conferido, nada novo</button>
                      </form>}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>

    {editar && (
      <details className="card" open={primeiraVez}>
        <summary><strong>Configurar caixas e frequência</strong></summary>
        <form action={salvarCaixasAcao} style={{ marginTop: 10 }}>
          <div className="linha" style={{ flexWrap: "wrap", marginBottom: 10 }}>
            {LISTA_ORGAOS.map((o) => <label key={o}>{ORGAOS[o]}: conferir a cada<span className="linha" style={{ gap: 6 }}><input type="number" name={`freq_${o}`} min={1} max={90} defaultValue={freq[o]} style={{ width: 70 }} /> dias</span></label>)}
          </div>
          {primeiraVez && <p className="muted">Sugestão: e-CAC já vem marcado para todos os clientes ativos. Marque o DTE e a prefeitura de quem tiver.</p>}
          <div className="tabela"><table>
            <thead><tr><th>Cliente</th>{LISTA_ORGAOS.map((o) => <th key={o}>{ORGAOS[o]}</th>)}</tr></thead>
            <tbody>{clientes.map((c) => (
              <tr key={c.id}>
                <td>{c.nome}<input type="hidden" name="clientes" value={c.id} /></td>
                {LISTA_ORGAOS.map((o) => (
                  <td key={o}><input type="checkbox" name="caixa" value={`${c.id}:${o}`} aria-label={`${ORGAOS[o]} de ${c.nome}`}
                    defaultChecked={ligadas.has(`${c.id}:${o}`) || (primeiraVez && o === "ecac")} /></td>
                ))}
              </tr>
            ))}</tbody>
          </table></div>
          <div className="acoes" style={{ marginTop: 10 }}><button type="submit">Salvar caixas</button></div>
        </form>
      </details>
    )}
  </>);
}
