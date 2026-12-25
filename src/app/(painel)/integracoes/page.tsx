import { plural } from "@/lib/util";
import { DIRECAO, nomeEvento } from "@/lib/eventos";
import Link from "next/link";
import { situacaoWhatsApp } from "@/lib/whatsapp/conexao";
import { telefoneTela } from "@/lib/whatsapp/contatos";
import { infoCredenciaisInter, resumoInter } from "@/lib/inter/servico";
import { BotaoConfirmar, MenuMais } from "@/components/acoes";
import { headers } from "next/headers";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { chaveApiPortal, lerConfig } from "@/lib/config";
import { naAreaOuGeral, type Sistema } from "@/lib/financeiro";
import { Ajuda, Aviso, Tag } from "@/components/ui";
import { desde, situacaoSync } from "@/lib/situacao-sync";
import { testarConexaoNfse } from "../acoes-fiscal";
import { testarConexaoInter } from "../acoes-inter";
import { ligarPainelMarketing } from "../acoes-crescimento";
import { origemPainel, painelLigado } from "@/lib/crescimento";
import { infoCertificado } from "@/lib/nfse/certificado";
import { faltasFiscais, lerFiscal, resumoNotas } from "@/lib/nfse/servico";
import { NOME_AMBIENTE } from "@/lib/nfse/tipos";
import { conectarSite, gerarSegredoWebhook, limparLog, salvarSistema, sincronizarSistema } from "../acoes";

export default async function Integracoes({ searchParams }: { searchParams: Promise<{ msg?: string; sistema?: string }> }) {
  await exigirLogin("integracoes");
  const sp = await searchParams;
  const db = getDb();
  const h = await headers();
  const base = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const sistemas = db.prepare(`SELECT * FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as unknown as Sistema[];
  const soNfse = sp.sistema === "nfse";
  const filtro = sp.sistema && !soNfse ? Number(sp.sistema) : null;
  const log = db.prepare(`
    SELECT e.*, s.nome AS sistema FROM eventos_integracao e LEFT JOIN sistemas s ON s.id = e.sistema_id
    WHERE ${naAreaOuGeral("escritorio", "e.sistema_id")} AND (? IS NULL OR e.sistema_id = ?) AND (? = 0 OR e.tipo LIKE 'nfse.%')
    ORDER BY e.id DESC LIMIT 60`).all(filtro, filtro, soNfse ? 1 : 0) as Record<string, any>[];
  const fiscal = lerFiscal(db);
  const cert = infoCertificado(db);
  const faltaNfse = faltasFiscais(db);
  const notas = resumoNotas(db);
  const apiKey = Boolean(chaveApiPortal(db));
  const wa = situacaoWhatsApp(db);
  const painelMkt = painelLigado(db);

  const portal = sistemas.find((s) => s.slug === "portal");
  const siteConectado = Boolean(portal?.sso_endpoint && portal.api_token);
  const site = portal?.sso_endpoint?.replace(/\/api\/central\.php.*$/, "") ?? "https://contabilizadodigital.com";
  const intervalo = Number(lerConfig(db, "sync_intervalo_min")) || 0;
  const ri = resumoInter(db);
  const cred = infoCredenciaisInter(db);
  const nfseLigada = !faltaNfse.length || notas.configurada;
  const ligado = (s: Sistema) => (s.slug === "portal" && siteConectado) || Boolean(s.api_url || s.webhook_secret || s.ultima_sync);
  const sistemasLigados = sistemas.filter(ligado);
  const outros = sistemas.filter((s) => !ligado(s) && s.slug !== "portal" && s.slug !== "minhas-financas");
  const disponiveis = [!siteConectado && "Site do escritório (Portal + Minhas Finanças)", !wa.ligada && "WhatsApp", !nfseLigada && "NFS-e Nacional",
    !ri.configurado && "Banco Inter", ...outros.map((s) => s.nome.split(" (")[0]), !painelMkt && "Painel de marketing"].filter(Boolean) as string[];
  const amb = (producao: boolean, teste: string) => <span className={`tag ${producao ? "bad" : "info"}`}>{producao ? "Produção" : teste}</span>;

  return (
    <>
      <div className="barra">
        <div><h1>Integrações</h1>
          <p className="sub" style={{ margin: 0 }}>Só as ligadas aparecem. <Ajuda texto="Testar conexão só consulta: não emite, não cobra e não envia nada. Nenhum segredo aparece na tela; o segredo do webhook sai só por arquivo baixado. A troca para Produção é sempre sua, em Configurações." /></p></div>
      </div>
      <Aviso msg={sp.msg} />

      <div className="cartoes-integ">
        {sistemasLigados.map((s) => {
          const sy = situacaoSync(s.ultima_sync, intervalo);
          return (
            <div className="card integ" key={s.id} style={{ borderLeftColor: s.cor }}>
              <div className="integ-topo"><h2>{s.slug === "portal" ? "Portal e site" : s.nome.split(" (")[0]}</h2>
                <span className={`tag ${sy.tom}`}>{sy.tom === "ok" ? "Em dia" : sy.tom === "warn" ? "Atrasada" : "Nunca sincronizou"}</span></div>
              <p className="muted">{s.ultima_sync ? `Última sincronização ${desde(s.ultima_sync)}` : "Ainda não sincronizou"}{s.status === "homologacao" ? " · em homologação" : ""}</p>
              <div className="acoes">
                <form action={sincronizarSistema}><input type="hidden" name="id" value={s.id} /><button type="submit" disabled={!s.api_url}>Sincronizar agora</button></form>
                <MenuMais>
                  {s.slug === "portal" && <a href="/integracoes/site-config">Baixar central-config.php</a>}
                  <Link href={`/integracoes?sistema=${s.id}#registro`}>Ver registro</Link>
                  <a href={`#sistema-${s.id}`}>Endereço, token e webhook</a>
                </MenuMais>
              </div>
            </div>
          );
        })}

        {nfseLigada && (
          <div className="card integ">
            <div className="integ-topo"><h2>NFS-e Nacional</h2>{amb(fiscal.ambiente === "1", "Teste")}</div>
            <p className="muted">
              {cert ? `Certificado A1 válido até ${new Date(cert.validoAte).toLocaleDateString("pt-BR")}` : "Sem certificado A1"}
              {faltaNfse.length > 0 && ` · falta: ${faltaNfse.join(", ")}`}
            </p>
            {notas.rejeitadas + notas.semResposta > 0 && <p style={{ margin: "0 0 8px" }}><Link className="tag bad" href="/nfse">{plural(notas.rejeitadas + notas.semResposta, "nota")} com problema</Link></p>}
            <div className="acoes">
              <form action={testarConexaoNfse}><input type="hidden" name="voltar" value="integracoes" /><button type="submit" className="sec">Testar conexão</button></form>
              <MenuMais>
                <Link href="/nfse">Notas fiscais</Link>
                <Link href="/configuracoes#fiscal">Configurações fiscais</Link>
                <Link href="/integracoes?sistema=nfse#registro">Ver registro</Link>
              </MenuMais>
            </div>
          </div>
        )}

        {ri.configurado && (
          <div className="card integ">
            <div className="integ-topo"><h2>Banco Inter</h2>{amb(ri.ambiente === "producao", "Sandbox")}</div>
            <p className="muted">{cred?.validoAte ? `Certificado válido até ${cred.validoAte.split("-").reverse().join("/")}` : "Boleto com Pix"}
              {ri.ambiente !== "producao" && " · nenhuma cobrança real"}</p>
            {ri.confirmados.length > 0 && <p style={{ margin: "0 0 8px" }}><Link className="tag warn" href="/faturamento#inter">{plural(ri.confirmados.length, "pagamento")} para dar baixa</Link></p>}
            <div className="acoes">
              <form action={testarConexaoInter}><input type="hidden" name="voltar" value="integracoes" /><button type="submit" className="sec">Testar conexão</button></form>
              <MenuMais><Link href="/configuracoes#inter">Configurações do Inter</Link><Link href="/faturamento#inter">Boletos no Inter</Link></MenuMais>
            </div>
          </div>
        )}

        {wa.ligada && (
          <div className="card integ" style={{ borderLeftColor: "#25D366" }}>
            <div className="integ-topo"><h2>WhatsApp</h2>{wa.status === "conectado" ? <span className="tag ok">Conectado</span> : <span className="tag warn">Sem ligação</span>}</div>
            <p className="muted">{telefoneTela(wa.numero)} · conversas, pedidos, fechados e origem dos clientes.</p>
            <div className="acoes"><Link className="btn sec" href="/whatsapp">Abrir conversas</Link><Link className="btn sec" href="/whatsapp/conexao">Ver conexão</Link></div>
          </div>
        )}

        {painelMkt && (
          <div className="card integ">
            <div className="integ-topo"><h2>Painel de marketing</h2><span className="tag info">Ligado</span></div>
            <p className="muted">{origemPainel(db) ? "Redes sociais, Google e anúncios, pelo painel instalado no site." : "Falta conectar o site do escritório."}</p>
            <div className="acoes">
              {origemPainel(db) && <Link className="btn sec" href="/marketing/crescimento?aba=visao">Ver métricas</Link>}
              <form action={ligarPainelMarketing}><input type="hidden" name="ligado" value="0" /><button type="submit" className="sec">Desligar</button></form>
            </div>
          </div>
        )}
      </div>

      {disponiveis.length > 0 && (
        <details className="card" id="conectar" open={!siteConectado && !wa.ligada} style={{ marginBottom: 16, scrollMarginTop: 70 }}>
          <summary><strong>Ligar outra integração</strong> <span className="muted">· {disponiveis.join(", ")}</span></summary>
          <div className="grid" style={{ gap: 14, marginTop: 12 }}>
            {!siteConectado && (
              <div>
                <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Site do escritório (Portal + Minhas Finanças)</h3>
                <p className="muted" style={{ marginTop: 0 }}>Honorários, clientes e despesas entram como Portal; assinantes e cobranças, como Minhas Finanças.</p>
                <form action={conectarSite} className="linha">
                  <label style={{ flex: 1, minWidth: 240 }}>Endereço do site<input name="site" defaultValue={site} required /></label>
                  <button type="submit">Conectar site</button>
                </form>
              </div>
            )}
            {!wa.ligada && <div><h3 style={{ fontSize: 14, margin: "0 0 6px" }}>WhatsApp</h3><Link className="btn sec" href="/whatsapp/conexao">Conectar o WhatsApp</Link></div>}
            {!nfseLigada && <div><h3 style={{ fontSize: 14, margin: "0 0 6px" }}>NFS-e Nacional</h3><p className="muted" style={{ marginTop: 0 }}>Falta: {faltaNfse.join(", ")}.</p><Link className="btn sec" href="/configuracoes#fiscal">Configurar</Link></div>}
            {!ri.configurado && <div><h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Banco Inter</h3><Link className="btn sec" href="/configuracoes#inter">Configurar</Link></div>}
            {outros.map((s) => <div key={s.id}><h3 style={{ fontSize: 14, margin: "0 0 6px" }}>{s.nome.split(" (")[0]}</h3><p className="muted" style={{ marginTop: 0 }}>Informe o endereço e o token em Detalhes técnicos, ou gere o segredo do webhook.</p></div>)}
            {!painelMkt && (
              <div>
                <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Painel de marketing (opcional)</h3>
                <p className="muted" style={{ marginTop: 0 }}>Só para quem instalou a pasta <code>painel</code> no site. Ela usa o Windsor.ai, que é pago depois do período de teste.</p>
                <form action={ligarPainelMarketing}><input type="hidden" name="ligado" value="1" /><button type="submit" className="sec">Ligar painel de marketing</button></form>
              </div>
            )}
          </div>
        </details>
      )}

      {siteConectado && (
        <details className="card" style={{ marginBottom: 16 }}>
          <summary><strong>Atualizar o site</strong> <span className="muted">· {site}</span></summary>
          <form action={conectarSite} className="linha" style={{ marginTop: 12 }}>
            <label style={{ flex: 1, minWidth: 240 }}>Endereço do site<input name="site" defaultValue={site} required /></label>
            <button type="submit" className="sec">Atualizar</button>
            <a className="btn sec" href="/integracoes/site-config">Baixar central-config.php</a>
          </form>
          <ol className="muted" style={{ margin: "12px 0 0", paddingLeft: 18 }}>
            <li>Envie o <code>central-config.php</code> baixado para a pasta <code>api/</code> do site. Não edite: um espaço a mais no token dá 401.</li>
            <li>Envie os arquivos do <code>subir-no-site.zip</code> (só arquivos novos; não troca <code>central.php</code>, <code>admin.html</code> nem <code>.htaccess</code>).</li>
            <li>Clique em <strong>Sincronizar agora</strong> no cartão do Portal.</li>
          </ol>
        </details>
      )}

      <details className="card" style={{ marginBottom: 16 }} id="tecnico">
        <summary><strong>Detalhes técnicos</strong> <span className="muted">· API da Central, endereços, tokens e webhooks</span></summary>
        <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>API da Central (área do cliente e admin do Portal)</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          Autenticação: <code>Authorization: Bearer &lt;chave&gt;</code> — {apiKey ? <Tag s="ok" /> : <span className="tag bad">Gere a chave em Configurações &gt; API do Portal</span>}
        </p>
        <div className="tabela"><table>
          <thead><tr><th>Uso</th><th>Endpoint</th></tr></thead>
          <tbody>
            <tr><td>Área do cliente: faturas e assinaturas do cliente</td><td><code>GET {base}/api/v1/clientes/{"{cpf_cnpj}"}/financeiro</code></td></tr>
            <tr><td>Admin: indicadores do mês (receita recorrente, faturado, atraso, despesas)</td><td><code>GET {base}/api/v1/resumo?competencia=AAAA-MM</code></td></tr>
            <tr><td>Admin: lista de inadimplentes</td><td><code>GET {base}/api/v1/inadimplentes</code></td></tr>
            <tr><td>Admin: dar baixa numa fatura</td><td><code>POST {base}/api/v1/faturas/{"{id}"}/baixa</code></td></tr>
            <tr><td>Monitoramento</td><td><code>GET {base}/api/v1/saude</code></td></tr>
          </tbody>
        </table></div>
        {sistemas.map((s) => (
          <div key={s.id} id={`sistema-${s.id}`} style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--linha)", scrollMarginTop: 70 }}>
            <div className="barra"><h3 style={{ fontSize: 14, margin: 0 }}><span className="dot" style={{ background: s.cor }} />{s.nome}</h3><Tag s={s.status} /></div>
            <div className="grid duas">
              <div>
                <h4 style={{ fontSize: 13, margin: "0 0 8px" }}>A Central busca no sistema</h4>
                <form action={salvarSistema} className="linha">
                  <input type="hidden" name="id" value={s.id} /><input type="hidden" name="voltar" value="/integracoes" />
                  <label style={{ flex: 1, minWidth: 220 }}>URL base da API<input name="api_url" defaultValue={s.api_url ?? ""}
                    placeholder="https://portal.czsistemas.com.br/api" /></label>
                  <label>Token {s.api_token ? "(definido)" : ""}<input name="api_token" type="password" autoComplete="off" placeholder={s.api_token ? "•••••• manter" : "Bearer token"} /></label>
                  <button className="sec" type="submit">Salvar</button>
                </form>
              </div>
              <div>
                <h4 style={{ fontSize: 13, margin: "0 0 8px" }}>O sistema avisa a Central (webhook)</h4>
                <div className="campo">URL do webhook<pre style={{ margin: 0 }}>{base}/api/webhooks/{s.slug}</pre></div>
                <p style={{ margin: "8px 0 0" }}>Segredo HMAC (header <code>X-Central-Assinatura</code>): {s.webhook_secret ? <span className="tag ok">definido</span> : <span className="tag inativo">não gerado</span>}</p>
                <div className="acoes" style={{ marginTop: 10 }}>
                  {s.webhook_secret && <a className="btn sec mini" href={`/integracoes/segredo?id=${s.id}`}>Baixar segredo</a>}
                  <form action={gerarSegredoWebhook}><input type="hidden" name="id" value={s.id} />
                    {s.webhook_secret
                      ? <BotaoConfirmar rotulo="Gerar novo segredo" classe="sec mini" titulo="Gerar novo segredo" confirmar="Gerar"
                          texto="O segredo atual deixa de valer. O sistema de origem precisa receber o novo (baixe o arquivo depois) ou os avisos dele serão recusados." />
                      : <button className="sec mini" type="submit">Gerar segredo</button>}
                  </form>
                </div>
              </div>
            </div>
          </div>
        ))}
      </details>

      <div className="card" id="registro" style={{ scrollMarginTop: 70 }}>
        <div className="barra">
          <h2 style={{ margin: 0 }}>Registro de eventos</h2>
          <div className="acoes">
            <form className="linha" action="/integracoes">
              <select name="sistema" defaultValue={sp.sistema ?? ""}><option value="">Todos</option>
                {sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}<option value="nfse">NFS-e</option></select>
              <button className="sec mini">Filtrar</button>
            </form>
            <form action={limparLog}><BotaoConfirmar rotulo="Limpar > 30 dias" classe="sec mini" perigo={false} titulo="Limpar registro antigo" confirmar="Limpar"
              texto="Os eventos com mais de 30 dias são apagados do registro. Os dados de clientes, faturas e notas não mudam." /></form>
          </div>
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Quando</th><th>Sistema</th><th>Direção</th><th>Evento</th><th>Situação</th><th>Mensagem</th></tr></thead>
          <tbody>
            {log.length === 0 && <tr><td colSpan={6} className="muted">Nenhum evento ainda.</td></tr>}
            {log.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.criado_em + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
                <td>{e.sistema?.split(" (")[0] ?? (String(e.tipo).startsWith("nfse.") ? "NFS-e" : "—")}</td>
                <td className="nq">{DIRECAO[e.direcao] ?? e.direcao}</td>
                <td title={e.tipo}>{nomeEvento(e.tipo)}</td>
                <td><Tag s={e.status} /></td>
                <td>{e.mensagem}{e.payload && <details><summary className="muted" style={{ fontWeight: 400 }}>dados enviados</summary><pre>{e.payload}</pre></details>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    </>
  );
}
