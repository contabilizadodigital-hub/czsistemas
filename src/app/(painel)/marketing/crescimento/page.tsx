import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { lerCrescimento, origemPainel, painelLigado, PERIODOS, variacao, type AreaDiagnostico, type Numeros, type Snapshot } from "@/lib/crescimento";
import { diagnosticoFinanceiro } from "@/lib/diagnostico";
import { getDb } from "@/lib/db";
import { brl, dataBR } from "@/lib/util";
import { Aviso, Barras, Tag } from "@/components/ui";
import { atualizarCrescimento } from "../../acoes-crescimento";

export const dynamic = "force-dynamic";

// 3 abas: "Conteúdo e origem" entra na Visão geral; as pautas ficam no Guia (o endereço antigo ?aba=tendencias continua abrindo)
const ABAS: [string, string][] = [["visao", "Visão geral"], ["diagnostico", "Diagnóstico"], ["fontes", "Fontes"]];
const ABAS_OCULTAS = ["conteudo", "tendencias"];
const n0 = (v: number) => Math.round(v).toLocaleString("pt-BR");
const n1 = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const reais = (v: number) => brl(Math.round(v * 100));
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function quando(iso: string | null) {
  if (!iso) return "nunca";
  const t = Date.parse(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.round(min / 60)} h`;
  return `em ${dataBR(new Date(t).toISOString().slice(0, 10))}`;
}

/** Cartão de número com a comparação com o período anterior. */
function Num({ rot, a, b, fmt = n0, bomSubir = true, det }: { rot: string; a: number; b: number; fmt?: (v: number) => string; bomSubir?: boolean; det?: string }) {
  const v = variacao(a, b);
  const cls = v === null || Math.abs(v) < 0.5 ? "" : (v > 0) === bomSubir ? "pos" : "neg";
  const txt = v === null ? "novo no período" : Math.abs(v) < 0.5 ? "igual ao período anterior" : `${v > 0 ? "▲" : "▼"} ${n0(Math.abs(v))}% vs. anterior`;
  return (
    <div className="card kpi">
      <div className="rot">{rot}</div>
      <div className="val">{fmt(a)}</div>
      <div className="det"><span className={cls}>{txt}</span>{det ? ` · ${det}` : ""}</div>
    </div>
  );
}

function Visao({ d }: { d: Snapshot }) {
  const a: Numeros = d.atual, b: Numeros = d.anterior;
  const corIns: Record<string, string> = { bom: "ok", ruim: "bad", info: "info" };
  return (
    <>
      <div className="grid kpis de-quatro">
        <Num rot="Seguidores novos" a={a.seg_ig + a.seg_tt} b={b.seg_ig + b.seg_tt} det={`IG ${n0(a.seg_ig)} · TT ${n0(a.seg_tt)}`} />
        <Num rot="Alcance no Instagram" a={a.alcance_ig} b={b.alcance_ig} />
        <Num rot="Views no TikTok" a={a.views_tt} b={b.views_tt} />
        <Num rot="Visitas no site" a={a.sessoes} b={b.sessoes} det={`${n0(a.usuarios_novos)} pessoas novas`} />
        <Num rot="Cliques do Google" a={a.busca_cliques} b={b.busca_cliques} det={a.busca_pos ? `posição média ${n1(a.busca_pos)}` : undefined} />
        <Num rot="Cliques no WhatsApp" a={a.wa} b={b.wa} det={a.sessoes > 20 ? `${n1((a.wa / a.sessoes) * 100)}% das visitas` : undefined} />
        <Num rot="Google Meu Negócio" a={a.gmb_acoes} b={b.gmb_acoes} det={`ações · ${n0(a.gmb_impr)} aparições`} />
        <Num rot="Gasto em anúncios" a={a.ads_gasto} b={b.ads_gasto} fmt={reais} bomSubir={false}
             det={a.ads_leads ? `${n0(a.ads_leads)} contatos · ${reais(a.ads_cpl)} cada` : "sem contatos"} />
      </div>

      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Visitas no site × cliques no WhatsApp</h2>
          <Barras rotulos={d.series.dias} rotulo={ddmm} formato={n0}
            series={[{ nome: "Visitas no site", cor: "var(--primary)", valores: d.series.sessoes }]}
            linha={{ nome: "Cliques no WhatsApp", cor: "#22c55e", valores: d.series.wa }} />
        </div>
        <div className="card">
          <h2>Seguidores novos por dia</h2>
          <Barras rotulos={d.series.dias} rotulo={ddmm} formato={n0} empilhar={[["Instagram", "TikTok"]]}
            series={[{ nome: "Instagram", cor: "#e1306c", valores: d.series.seg_ig }, { nome: "TikTok", cor: "#0E1420", valores: d.series.seg_tt }]} />
        </div>
      </div>

      <div className="card">
        <h2>O que mudou no período</h2>
        {d.insights.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma mudança importante no período.</p> : (
          <div className="tabela"><table><tbody>
            {d.insights.map((x, i) => (
              <tr key={i}><td style={{ width: 90 }}><span className={`tag ${corIns[x.tipo] ?? ""}`}>{x.tipo === "bom" ? "Bom" : x.tipo === "ruim" ? "Atenção" : "Dica"}</span></td>
                <td style={{ color: "var(--texto-2)", fontWeight: 500 }}>{x.texto}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </div>
    </>
  );
}

function Diagnostico({ areas }: { areas: AreaDiagnostico[] }) {
  const cor = (nota: number | null) => (nota === null ? "var(--muted)" : nota >= 70 ? "var(--ok)" : nota >= 40 ? "var(--warn)" : "var(--bad)");
  return (
    <>
      <div className="grid kpis">
        {areas.map((a) => (
          <a key={a.area} href={`#area-${a.area.replace(/\W+/g, "-")}`} className="card kpi" style={{ textDecoration: "none" }}>
            <div className="rot">{a.area}</div>
            <div className="val" style={{ color: cor(a.nota) }}>{a.nota === null ? "—" : a.nota}<span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{a.nota === null ? "" : " /100"}</span></div>
            <div className="det">{a.itens.filter((i) => i.status === "ruim").length} para agir · {a.itens.filter((i) => i.status === "atencao").length} em atenção</div>
          </a>
        ))}
      </div>
      {areas.map((a) => (
        <div key={a.area} id={`area-${a.area.replace(/\W+/g, "-")}`} className="card" style={{ marginBottom: 16, scrollMarginTop: 70 }}>
          <h2>{a.area}</h2>
          <div className="tabela"><table>
            <thead><tr><th>Indicador</th><th>Situação</th><th>Valor</th><th>O que fazer</th></tr></thead>
            <tbody>
              {a.itens.map((i, k) => (
                <tr key={k}>
                  <td>{i.nome}<div className="muted" style={{ fontWeight: 400, fontSize: 13, maxWidth: 320 }}>{i.porque}</div></td>
                  <td><Tag s={i.status} /></td>
                  <td style={{ whiteSpace: "nowrap", color: "var(--forte)" }}>{i.valor}</td>
                  <td style={{ minWidth: 260 }}>{i.acao}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ))}
    </>
  );
}

function Conteudo({ d }: { d: Snapshot }) {
  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Posts que mais engajaram no período</h2>
        {d.posts.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum post no período.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Post</th><th>Rede</th><th className="num">Views</th><th className="num">Curtidas</th><th className="num">Coment.</th><th className="num">Compart.</th><th className="num">Salvos</th></tr></thead>
            <tbody>{d.posts.map((p, i) => (
              <tr key={i}>
                <td style={{ maxWidth: 380 }}>{p.link ? <a href={p.link} target="_blank" rel="noopener noreferrer">{p.legenda || "sem legenda"} ↗</a> : (p.legenda || "sem legenda")}
                  <div className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{p.data ? dataBR(p.data.slice(0, 10)) : ""}{p.tipo ? ` · ${p.tipo}` : ""}</div></td>
                <td>{p.fonte === "tiktok" ? "TikTok" : "Instagram"}</td>
                <td className="num">{n0(p.views)}</td><td className="num">{n0(p.curtidas)}</td><td className="num">{n0(p.comentarios)}</td>
                <td className="num">{n0(p.compartilhamentos)}</td><td className="num">{n0(p.salvos)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>De onde vêm os cliques no WhatsApp</h2>
          {d.wa_origens.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum clique rastreado. Use os links da tela "Links WhatsApp" do painel.</p> : (
            <div className="tabela"><table><tbody>{d.wa_origens.map((o) => <tr key={o.origem}><td>{o.origem}</td><td className="num">{n0(o.cliques)}</td></tr>)}</tbody></table></div>
          )}
        </div>
        <div className="card">
          <h2>De onde vêm as visitas do site</h2>
          {d.site_origens.length === 0 ? <p className="muted" style={{ margin: 0 }}>Sem dados do Google Analytics.</p> : (
            <div className="tabela"><table><tbody>{d.site_origens.map((o) => <tr key={o.origem}><td>{o.origem}</td><td className="num">{n0(o.visitas)}</td></tr>)}</tbody></table></div>
          )}
        </div>
      </div>
      <div className="card">
        <h2>O que as pessoas buscaram no Google para chegar em você</h2>
        {d.termos.length === 0 ? <p className="muted" style={{ margin: 0 }}>Sem dados do Search Console.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Termo</th><th className="num">Cliques</th><th className="num">Aparições</th></tr></thead>
            <tbody>{d.termos.map((t) => <tr key={t.termo}><td>{t.termo}</td><td className="num">{n0(t.cliques)}</td><td className="num">{n0(t.impressoes)}</td></tr>)}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

function Tendencias({ d }: { d: Snapshot }) {
  const op = d.oportunidades;
  const g = (t: string) => `https://www.google.com/search?q=${encodeURIComponent(t)}`;
  return (
    <>
      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Calendário fiscal: pautas dos próximos 60 dias</h2>
          {d.calendario.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada no período.</p> : (
            <div className="tabela"><table><tbody>{d.calendario.map((c, i) => (
              <tr key={i}><td style={{ whiteSpace: "nowrap" }}>{dataBR(c.data)}</td>
                <td><span style={{ color: "var(--forte)", fontWeight: 600 }}>{c.titulo}</span><div className="muted" style={{ fontSize: 13 }}>Pauta: {c.pauta}</div></td></tr>
            ))}</tbody></table></div>
          )}
          <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>Datas típicas: confira as oficiais do ano antes de publicar.</p>
        </div>
        <div className="card">
          <h2>O público procura e você ainda não aparece</h2>
          {d.pautas.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada novo por enquanto.</p> : (
            <div className="tabela"><table><tbody>{d.pautas.map((t) => (
              <tr key={t.termo}><td><a href={g(t.termo)} target="_blank" rel="noopener noreferrer">{t.termo}</a>{t.novo && <> <span className="tag info">novo</span></>}</td>
                <td className="muted">{t.semente}</td></tr>
            ))}</tbody></table></div>
          )}
        </div>
      </div>
      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Quase na 1ª página do Google</h2>
          <p className="muted" style={{ marginTop: -6 }}>Termos na posição 8 a 20: reforçar a página que aparece costuma trazer cliques rápido.</p>
          {op.quase.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum termo agora.</p> : (
            <div className="tabela"><table><thead><tr><th>Termo</th><th className="num">Posição</th><th className="num">Aparições</th></tr></thead>
              <tbody>{op.quase.map((t) => <tr key={t.termo}><td>{t.termo}</td><td className="num">{n1(t.pos)}</td><td className="num">{n0(t.impr)}</td></tr>)}</tbody></table></div>
          )}
        </div>
        <div className="card">
          <h2>Aparece bem, mas pouca gente clica</h2>
          <p className="muted" style={{ marginTop: -6 }}>Reescreva o título e a descrição dessas páginas (número, benefício e ano).</p>
          {op.ctr.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum termo agora.</p> : (
            <div className="tabela"><table><thead><tr><th>Termo</th><th className="num">Taxa de clique</th><th className="num">Esperado</th></tr></thead>
              <tbody>{op.ctr.map((t) => <tr key={t.termo}><td>{t.termo}</td><td className="num neg">{n1(t.ctr)}%</td><td className="num">{t.esperado}%</td></tr>)}</tbody></table></div>
          )}
        </div>
      </div>
      <div className="grid duas">
        <div className="card">
          <h2>Termos em alta nas suas buscas</h2>
          {op.alta.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum termo crescendo agora.</p> : (
            <div className="tabela"><table><tbody>{op.alta.map((t) => <tr key={t.termo}><td>{t.termo}</td>
              <td className="num pos">{t.cresc === null || t.cresc === undefined ? "novo" : `+${n0(t.cresc)}%`}</td></tr>)}</tbody></table></div>
          )}
        </div>
        <div className="card">
          <h2>Em alta no Brasil hoje</h2>
          {d.trends_brasil.length === 0 ? <p className="muted" style={{ margin: 0 }}>Sem dados do Google Trends.</p> : (
            <div className="tabela"><table><tbody>{d.trends_brasil.map((t) => (
              <tr key={t.termo}><td>{t.url ? <a href={t.url} target="_blank" rel="noopener noreferrer">{t.termo} ↗</a> : t.termo}
                {t.nicho && <> <span className="tag ok">seu nicho</span></>}
                {t.noticia && <div className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{t.noticia}</div>}</td>
                <td className="num muted">{t.trafego}</td></tr>
            ))}</tbody></table></div>
          )}
        </div>
      </div>
    </>
  );
}

function Fontes({ d }: { d: Snapshot }) {
  return (
    <div className="card">
      <h2>De onde vêm os números</h2>
      <p className="muted" style={{ marginTop: -6 }}>O painel do site puxa tudo pelo Windsor.ai uma vez por dia (cron da HostGator).</p>
      <div className="tabela"><table>
        <thead><tr><th>Fonte</th><th>Situação</th><th>Última leitura com sucesso</th><th>Erro</th></tr></thead>
        <tbody>{d.fontes.map((f) => (
          <tr key={f.fonte}><td>{f.nome}</td>
            <td><Tag s={f.erro ? "erro" : f.tem_dados ? "ok" : "ignorado"} /></td>
            <td>{f.ultimo_ok ? f.ultimo_ok.slice(0, 16).replace("T", " ").split(" ").map((x, i) => (i === 0 ? dataBR(x) : x)).join(" ") : "nunca"}</td>
            <td className="muted" style={{ maxWidth: 420, whiteSpace: "normal" }}>{f.erro ?? ""}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

export default async function Crescimento({ searchParams }: { searchParams: Promise<{ p?: string; aba?: string; msg?: string; falhou?: string }> }) {
  await exigirLogin("financeiro.ver");
  const sp = await searchParams;
  const p = sp.p && sp.p in PERIODOS ? sp.p : "30d";
  const aba = ABAS.some(([k]) => k === sp.aba) || ABAS_OCULTAS.includes(sp.aba ?? "") ? sp.aba! : "visao";
  const db = getDb();
  if (!painelLigado(db)) return (
    <>
      <div className="barra"><h1>{aba === "diagnostico" ? "Diagnóstico financeiro" : "Métricas do site"}</h1></div>
      <div className="card">
        <h2>Painel de marketing não instalado (opcional)</h2>
        <p className="muted" style={{ margin: 0 }}>A Central funciona normalmente sem ele. Se um dia instalar, ligue em <Link href="/integracoes#conectar">Integrações</Link>.</p>
      </div>
      {/* o diagnóstico financeiro é da própria Central: o Painel continua trazendo para cá */}
      {aba === "diagnostico" && <div style={{ marginTop: 16 }}><Diagnostico areas={[diagnosticoFinanceiro(db)]} /></div>}
    </>
  );
  const l = await lerCrescimento(db, p, sp.falhou ? 0 : 30);   // depois de uma falha, não esconde o erro atrás da cópia recente
  const o = origemPainel(db);
  const d = l.dados;
  const areas = [diagnosticoFinanceiro(db), ...(d?.diagnostico ?? [])];

  return (
    <>
      <div className="barra">
        <span className="muted">Dados do painel do site {l.buscadoEm ? `· atualizado ${quando(l.buscadoEm)}` : "· ainda não lidos"}</span>
        <div className="acoes">
          {o && <a className="btn sec" href={new URL("/painel/", o.url).toString()} target="_blank" rel="noopener noreferrer">Abrir painel ↗</a>}
          <form action={atualizarCrescimento}>
            <input type="hidden" name="p" value={p} /><input type="hidden" name="aba" value={aba} />
            <button type="submit">Atualizar agora</button>
          </form>
        </div>
      </div>
      <Aviso msg={sp.msg} />
      {l.erro && <div className="aviso erro">Não consegui ler o painel do site: {l.erro}{d ? ` Mostrando a cópia de ${quando(l.buscadoEm)}.` : ""}</div>}
      {l.semPainel && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Como instalar</h2>
          <ol style={{ margin: 0, paddingLeft: 18 }}>
            <li>Envie a pasta <code>painel</code> para o <code>public_html</code> do site. Ela não vem no <code>subir-no-site.zip</code>.</li>
            <li>Na pasta, copie <code>config.example.php</code> como <code>config.php</code> e preencha o banco de dados e a chave do Windsor.ai (pago depois do período de teste).</li>
            <li>Abra <code>/painel/</code> no site, crie a senha e, em Status, clique em Sincronizar agora.</li>
            <li>Volte aqui e clique em Atualizar agora.</li>
          </ol>
          <p className="muted" style={{ margin: "10px 0 0" }}>Não usa o painel? Desligue em <Link href="/integracoes">Integrações</Link>.</p>
        </div>
      )}
      {!l.configurado && (
        <div className="aviso">
          Para ver redes, site e Google aqui, conecte o site em <Link href="/integracoes">Configurações → Integrações e site</Link> e
          envie a pasta <code>painel</code> para o <code>public_html</code>. A aba Diagnóstico já usa os dados financeiros da Central.
        </div>
      )}

      <div className="barra">
        <div className="abas" style={{ margin: 0 }}>
          {ABAS.map(([k, nome]) => <Link key={k} href={`/marketing/crescimento?p=${p}&aba=${k}`} className={k === aba ? "ativa" : undefined}>{nome}</Link>)}
        </div>
        {d && !["diagnostico", "fontes", "tendencias"].includes(aba) && (
          <div className="alternar">
            {Object.entries(PERIODOS).map(([k, nome]) => <Link key={k} href={`/marketing/crescimento?p=${k}&aba=${aba}`} className={k === p ? "ativa" : undefined}>{nome}</Link>)}
          </div>
        )}
      </div>
      {d && <p className="muted" style={{ margin: "-6px 0 14px", fontSize: 13 }}>{d.periodo.nome}: {dataBR(d.periodo.de)} a {dataBR(d.periodo.ate)}, comparado com {dataBR(d.periodo.de_ant)} a {dataBR(d.periodo.ate_ant)}.</p>}

      {aba === "diagnostico" ? <Diagnostico areas={areas} />
        : !d ? (l.erro ? null : <div className="card muted">Ainda não há números do painel.{l.configurado ? " Clique em Atualizar agora." : ""}</div>)
        : aba === "conteudo" ? <Conteudo d={d} />
        : aba === "tendencias" ? <Tendencias d={d} />
        : aba === "fontes" ? <Fontes d={d} />
        : <><Visao d={d} /><Conteudo d={d} /></>}
    </>
  );
}
