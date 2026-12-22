import Link from "next/link";
import { revalidatePath } from "next/cache";
import { exigirLogin, exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { CORES_DESTAQUE, lerConfig } from "@/lib/config";
import { lerCrescimento, origemPainel } from "@/lib/crescimento";
import { arteSvg, desmarcarPostado, ideiasArtigo, lerMetricas, marcarPostado, proximasPostagens } from "@/lib/marketing-guia";
import { dataBR, hoje } from "@/lib/util";
import { Ajuda } from "@/components/ui";
import { BaixarArte, CopiarTexto } from "@/components/marketing";

export const dynamic = "force-dynamic";

async function marcar(f: FormData) {
  "use server";
  await exigirPermissao("financeiro.ver");
  const chave = String(f.get("chave") ?? "");
  if (!chave) return;
  if (f.get("desfazer")) desmarcarPostado(getDb(), chave);
  else marcarPostado(getDb(), chave, String(f.get("canal") ?? "instagram"), String(f.get("titulo") ?? "").slice(0, 200));
  revalidatePath("/marketing/guia");
}

const ABAS: [string, string][] = [["postar", "Próximas postagens"], ["site", "Ideias para o site"], ["metricas", "O que as métricas dizem"]];
const DIA_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const semana = (iso: string) => DIA_SEMANA[new Date(`${iso}T12:00:00Z`).getUTCDay()];

export default async function GuiaMarketing({ searchParams }: { searchParams: Promise<{ aba?: string; todas?: string }> }) {
  await exigirLogin("financeiro.ver");
  const sp = await searchParams;
  const aba = ABAS.some(([k]) => k === sp.aba) ? sp.aba! : "postar";
  const db = getDb();
  const h = hoje();
  const escritorio = lerConfig(db, "escritorio_nome") || "Escritório";
  const cor = (CORES_DESTAQUE[lerConfig(db, "cor_destaque")] ?? CORES_DESTAQUE.roxo).cor;
  const site = Boolean(origemPainel(db));
  const snap = site ? (await lerCrescimento(db, "30d")).dados : null;
  const posts = proximasPostagens(db, h, escritorio, snap);
  const pendentes = posts.filter((p) => !p.postadoEm);
  const lista = sp.todas ? posts : pendentes;
  const artigos = ideiasArtigo(db, snap);
  const leitura = lerMetricas(snap);

  return (
    <>
      <nav className="abas" aria-label="Guia">
        {ABAS.filter(([k]) => k === "postar" || site).map(([k, rot]) => (
          <Link key={k} href={`/marketing/guia?aba=${k}`} className={aba === k ? "ativa" : ""} aria-current={aba === k ? "page" : undefined}>
            {rot}{k === "postar" && pendentes.length > 0 ? ` (${pendentes.length})` : ""}
          </Link>
        ))}
      </nav>

      {aba === "postar" && (
        <section>
          <p className="muted">Próximos 30 dias. Copie a legenda, baixe a imagem e poste você mesmo. Depois marque como postado.
            <Ajuda texto="Os lembretes saem dos prazos da agenda da Receita, já ajustados para dia útil (3 dias antes). Com o site conectado, entram também as pautas do que as pessoas estão buscando. Nada é publicado pela Central." /></p>
          {lista.length === 0 && <div className="card muted">Nada para postar agora. {posts.length > 0 && <Link href="/marketing/guia?todas=1">Ver as já postadas</Link>}</div>}
          <div className="posts">
            {lista.map((p) => (
              <article key={p.chave} className={`card post${p.postadoEm ? " feito" : ""}`}>
                <div className="post-topo">
                  <span className="tag info">{semana(p.data)} {dataBR(p.data)}</span>
                  <span className={`tag ${p.origem === "prazo" ? "warn" : "ok"}`}>{p.origem === "prazo" ? "Lembrete de prazo" : "Pauta"}</span>
                  {p.conferir && <span className="tag bad" title="Este prazo cai em fim de semana ou feriado e a regra não foi conferida em fonte oficial. Confira a data antes de postar.">Confira a data</span>}
                  {p.postadoEm && <span className="tag inativo">Postado</span>}
                </div>
                {p.imagem && <div className="post-arte" dangerouslySetInnerHTML={{ __html: arteSvg(p.imagem, cor, escritorio) }} />}
                <h3>{p.titulo}</h3>
                <pre className="legenda">{p.legenda}</pre>
                <div className="acoes-linha">
                  <form action={marcar}>
                    <input type="hidden" name="chave" value={p.chave} /><input type="hidden" name="canal" value={p.canal} /><input type="hidden" name="titulo" value={p.titulo} />
                    {p.postadoEm ? <button className="btn sec" name="desfazer" value="1">Desfazer</button> : <button className="btn">Marcar como postado</button>}
                  </form>
                  <CopiarTexto texto={p.legenda} />
                  {p.imagem && <BaixarArte svg={arteSvg(p.imagem, cor, escritorio)} nome={p.chave.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)} />}
                </div>
              </article>
            ))}
          </div>
          {!sp.todas && posts.length > pendentes.length && <p className="muted"><Link href="/marketing/guia?todas=1">Mostrar também as já postadas ({posts.length - pendentes.length})</Link></p>}
          {!site && <p className="muted">Conecte o site em <Link href="/integracoes#conectar">Integrações</Link> para receber pautas do que as pessoas buscam e a leitura das métricas.</p>}
        </section>
      )}

      {aba === "site" && site && (
        <section>
          <p className="muted">Assuntos que estão sendo buscados e onde o site quase aparece no Google. Escreva o artigo e publique no site.
            <Ajuda texto="Vem das pautas e das buscas do painel do site (Search Console). Confira prazos e valores na fonte oficial antes de publicar." /></p>
          {artigos.length === 0 && <div className="card muted">Sem pautas no momento.</div>}
          {artigos.length > 0 && <div className="card tabela"><table>
            <thead><tr><th>Assunto</th><th className="so-pc">Roteiro</th><th></th></tr></thead>
            <tbody>
              {artigos.map((a) => (
                <tr key={a.chave}>
                  <td><b>{a.titulo}</b>{a.postadoEm && <> <span className="tag inativo">Publicado</span></>}</td>
                  <td className="so-pc">{a.roteiro?.join(" · ")}</td>
                  <td className="acoes-linha">
                    <form action={marcar}>
                      <input type="hidden" name="chave" value={a.chave} /><input type="hidden" name="canal" value="site" /><input type="hidden" name="titulo" value={a.titulo} />
                      {a.postadoEm ? <button className="btn sec" name="desfazer" value="1">Desfazer</button> : <button className="btn sec">Marcar como publicado</button>}
                    </form>
                    <CopiarTexto rotulo="Copiar roteiro" texto={`${a.titulo}\n\n${(a.roteiro ?? []).map((r, i) => `${i + 1}. ${r}`).join("\n")}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>}
        </section>
      )}

      {aba === "metricas" && site && (
        <section>
          {!leitura && <div className="card muted">O painel do site ainda não respondeu. <Link href="/marketing/crescimento">Abrir Métricas do site</Link></div>}
          {leitura && <>
            <p className="muted">{leitura.periodo}. <Link href="/marketing/crescimento">Ver todos os números</Link></p>
            <div className="grid duas">
              <div className="card">
                <h3>O que fazer agora</h3>
                {leitura.atencao.length === 0 ? <p>Nada pedindo atenção.</p> : (
                  <ul className="lista-limpa">{leitura.atencao.map((i) => <li key={i.nome}><b>{i.nome}</b>: {i.acao} <Ajuda texto={i.porque} rotulo={i.nome} /></li>)}</ul>
                )}
              </div>
              <div className="card">
                <h3>O que foi bem</h3>
                {leitura.bons.length === 0 ? <p>Sem destaques no período.</p> : <ul className="lista-limpa">{leitura.bons.map((t) => <li key={t}>{t}</li>)}</ul>}
                {leitura.melhorPost && <>
                  <h3>Post que mais rendeu</h3>
                  <p>{leitura.melhorPost.legenda.slice(0, 140)}{leitura.melhorPost.legenda.length > 140 ? "…" : ""}<br />
                    <span className="muted">{(leitura.melhorPost.alcance || leitura.melhorPost.views).toLocaleString("pt-BR")} de alcance · faça mais posts nesse estilo</span></p>
                </>}
              </div>
            </div>
          </>}
        </section>
      )}
    </>
  );
}
