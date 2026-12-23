import Link from "next/link";
import { headers } from "next/headers";
import { BotaoConfirmar, BotaoJanela, MenuMais } from "@/components/acoes";
import { CampoDocumento } from "@/components/cadastro";
import { Aviso } from "@/components/ui";
import { Atualizar, Compositor, FimDaConversa, Preparar } from "@/components/whatsapp";
import { itensPendentes, sugerirItem, sugerirTipo, TIPOS_ARQUIVO } from "@/lib/arquivos-recebidos";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { prefixoLink } from "@/lib/links-publicos";
import { mensagemProposta, NOME_CICLO, proposta } from "@/lib/propostas";
import { pode } from "@/lib/usuarios";
import { brl, hoje, mesAtual, plural } from "@/lib/util";
import { situacaoWhatsApp } from "@/lib/whatsapp/conexao";
import {
  buscar, citadosNoTexto, conversas, ETAPAS, indiceClientes, leadDoContato, mensagens, noFiltro, ORIGENS, propostaDoContato, telefoneTela,
  type Filtro, type LinhaConversa, type Mensagem,
} from "@/lib/whatsapp/contatos";
import { resumoDaImportacao } from "@/lib/whatsapp/importar-zapflow";
import { contratoDoCliente, nomeEscritorio, pendenciasDoCliente, retomarProposta } from "@/lib/whatsapp/painel";
import { cadastrarClienteAcao, guardarAcao, ignorarAcao, ligarClienteAcao, novaConversaAcao, novoContatoAcao, salvarContatoAcao, semRespostaAcao } from "../acoes-whatsapp";

type SP = Promise<{ c?: string; f?: string; q?: string; v?: string; msg?: string }>;

const FILTROS: [Filtro, string][] = [["esperando", "Esperando"], ["clientes", "Clientes"], ["novos", "Novos"], ["todas", "Todas"]];
const TZ = "America/Sao_Paulo";
const dia = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
function nomeDia(iso: string, hj: string): string {
  const d = dia(iso);
  if (d === hj) return "Hoje";
  if (d === new Date(Date.parse(`${hj}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)) return "Ontem";
  return `${d.slice(8, 10)}/${d.slice(5, 7)}${d.slice(0, 4) === hj.slice(0, 4) ? "" : `/${d.slice(0, 4)}`}`;
}
function espera(iso: string): string {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? "agora" : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.floor(m / 60)} h` : `há ${Math.floor(m / 1440)} d`;
}
const iniciais = (n: string) => (/^[+(\d]|^Número|^Quem é/.test(n) ? "?" : n.trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join("").toUpperCase());
const kb = (n: number | null) => (!n ? "" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const SITUACAO: Record<string, string> = { enviando: "enviando", enviada: "enviada", entregue: "entregue", lida: "lida", falhou: "não enviada" };

/** WhatsApp › Conversas: quem espera resposta primeiro, a conversa no meio e quem é a pessoa ao lado. Nada é enviado sem o seu clique. */
export default async function Conversas({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const sp = await searchParams;
  const db = getDb();
  const editar = pode(u, "obrigacoes.editar"), financeiro = pode(u, "financeiro.ver");
  const con = situacaoWhatsApp(db), conectado = con.status === "conectado";
  const todas = conversas(db);
  const resumo = pode(u, "integracoes") ? resumoDaImportacao(db) : null, imp = resumo && !resumo.vista ? resumo : null;

  if (!con.ligada && !todas.length) return (
    <>
      <h1 className="so-leitor">WhatsApp</h1>
      <Aviso msg={sp.msg} />
      <div className="card wa-inicio">
        <h2>As conversas do escritório, aqui dentro</h2>
        <p>Cada mensagem já aparece com o cliente, o que está pendente e a resposta preparada. Você confere e clica em Enviar.</p>
        {pode(u, "integracoes") ? <Link className="btn" href="/whatsapp/conexao">Conectar o WhatsApp</Link> : <p className="muted">Peça a um administrador para conectar.</p>}
      </div>
    </>
  );

  const esperando = todas.filter(noFiltro.esperando).length;
  const filtro: Filtro = FILTROS.some(([k]) => k === sp.f) ? (sp.f as Filtro) : esperando ? "esperando" : "todas";
  const q = (sp.q ?? "").trim();
  const lista = q ? buscar(todas, q) : todas.filter(noFiltro[filtro]);
  const pedida = sp.c ? todas.find((x) => x.id === Number(sp.c)) : undefined;
  const sel = pedida ?? lista[0] ?? null;
  const vista = !pedida ? "lista" : sp.v === "quem" ? "quem" : "conv";
  const url = (p: Record<string, string | number | undefined>) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries({ f: q ? undefined : filtro, q: q || undefined, ...p })) if (v !== undefined) s.set(k, String(v));
    return `/whatsapp?${s}`;
  };
  const clientes = indiceClientes(db).lista;

  return (
    <>
      <h1 className="so-leitor">WhatsApp: conversas</h1>
      <Atualizar />
      <div className="wa" data-v={vista}>
        {(sp.msg || con.erro || imp) && <div className="wa-avisos">
          <Aviso msg={sp.msg} />
          {con.erro && <div className="aviso erro">{con.erro} {pode(u, "integracoes") && <Link href="/whatsapp/conexao">Ver conexão</Link>}</div>}
          {imp && <div className="aviso">Veio do ZapFlow: {plural(imp.contatos.novos + imp.contatos.juntados, "contato")} e {plural(imp.mensagens.entraram, "mensagem")}. <Link href="/whatsapp/conexao#importacao">Ver o resumo</Link></div>}
        </div>}
        <div className="wa-tres">
          <section className="wa-lista" aria-label="Lista de conversas">
            <div className="wa-busca">
              <form action="/whatsapp" role="search"><input type="search" name="q" defaultValue={q} placeholder="Buscar nome, telefone ou empresa" aria-label="Buscar" /></form>
              {editar && <BotaoJanela rotulo="Nova" titulo="Nova conversa" classe="sec">
                <form action={novaConversaAcao} className="wa-form">
                  <label>Cliente<select name="cliente" defaultValue=""><option value="">Não é cliente</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
                  <label>Telefone com DDD<input name="telefone" inputMode="tel" maxLength={30} placeholder="Em branco: usa o do cadastro" /></label>
                  <label>Nome da pessoa<input name="nome" maxLength={80} placeholder="Opcional" /></label>
                  <div className="acoes"><button type="submit">Abrir conversa</button></div>
                </form>
              </BotaoJanela>}
            </div>
            {q ? <p className="wa-resultado">{lista.length ? `Resultado para “${q}”` : `Ninguém encontrado para “${q}”`} <Link href="/whatsapp">Limpar</Link></p>
              : <nav className="wa-filtros" aria-label="Filtro">{FILTROS.map(([k, n]) => <Link key={k} href={`/whatsapp?f=${k}`} className={k === filtro ? "on" : ""} aria-current={k === filtro ? "true" : undefined}>{n} {todas.filter(noFiltro[k]).length}</Link>)}</nav>}
            <div className="wa-itens">
              {lista.map((c) => <Item key={c.id} c={c} on={c.id === sel?.id} href={url({ c: c.id })} />)}
              {!lista.length && !q && <p className="wa-vazio">{filtro === "esperando" ? "Ninguém esperando resposta." : "Nenhuma conversa aqui."}</p>}
            </div>
            <Link href={pode(u, "integracoes") ? "/whatsapp/conexao" : "/whatsapp"} className="wa-con"><i className={conectado ? "ok" : "bad"} />{conectado ? `Conectado: ${telefoneTela(con.numero)}` : con.status === "desligado" ? "Desconectado" : "Conectando…"}{con.simulado ? " (simulado)" : ""}</Link>
          </section>
          {sel ? <Conversa key={sel.id} c={sel} editar={editar} conectado={conectado} marcar={Boolean(pedida) && editar} filtro={filtro} lista={url({})} quem={url({ c: sel.id, v: "quem" })} />
            : <section className="wa-conv"><p className="wa-vazio">Escolha uma conversa.</p></section>}
          {sel ? <Quem c={sel} editar={editar} financeiro={financeiro} cadastrar={pode(u, "cadastros.editar")} propor={pode(u, "financeiro.editar")} filtro={filtro} conv={url({ c: sel.id })} /> : <aside className="wa-quem" />}
        </div>
      </div>
    </>
  );
}

function Item({ c, on, href }: { c: LinhaConversa; on: boolean; href: string }) {
  return (
    <Link href={href} prefetch={false} scroll={false} className={`wa-item${on ? " on" : ""}${c.espera_desde ? " esp" : ""}`} aria-current={on ? "true" : undefined}>
      <span className={`wa-av${c.cliente ? "" : " x"}`} aria-hidden="true">{iniciais(c.titulo)}</span>
      <span className="wa-l1"><b>{c.titulo}</b><time>{c.espera_desde ? espera(c.espera_desde) : c.ultima_em ? (dia(c.ultima_em) === hoje() ? hora(c.ultima_em) : nomeDia(c.ultima_em, hoje())) : ""}</time></span>
      <span className="wa-l2"><span>{c.previa}</span>{c.nao_lidas > 0 && <i aria-label={`${c.nao_lidas} não lidas`}>{c.nao_lidas}</i>}</span>
      <span className="wa-l3">{c.cliente ? (c.cliente.nome === c.titulo ? telefoneTela(c.telefone) : c.cliente.nome) : c.tipo === "novo" ? <><em>Novo contato</em>{c.origem ? ` · ${c.origem}` : ""}{c.etapa !== "novo" ? ` · ${ETAPAS[c.etapa]}` : ""}</> : <em>Não identificado</em>}</span>
    </Link>
  );
}

function Conversa({ c, editar, conectado, marcar, filtro, lista, quem }: { c: LinhaConversa; editar: boolean; conectado: boolean; marcar: boolean; filtro: Filtro; lista: string; quem: string }) {
  const db = getDb(), ms = mensagens(db, c.id), hj = hoje();
  let anterior = "";
  return (
    <section className="wa-conv" aria-label={`Conversa com ${c.titulo}`}>
      <header className="wa-cab">
        <Link href={lista} className="btn mini sec wa-volta" aria-label="Voltar para as conversas">←</Link>
        <span className={`wa-av${c.cliente ? "" : " x"}`} aria-hidden="true">{iniciais(c.titulo)}</span>
        <div className="wa-nome"><b>{c.titulo}</b><small>{c.cliente && c.cliente.nome !== c.titulo ? c.cliente.nome : telefoneTela(c.telefone)}</small></div>
        <Link href={quem} className="btn mini sec wa-verq">Quem é</Link>
        {editar && c.espera_desde && <form action={semRespostaAcao}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="filtro" value={filtro} />
          <button type="submit" className="mini sec"><span className="wa-longo">Não precisa responder</span><span className="wa-curto">Dispensar</span></button></form>}
      </header>
      <div className="wa-msgs" tabIndex={0} role="log" aria-label="Mensagens">
        {!ms.length && <p className="wa-vazio">Nenhuma mensagem ainda. Escreva abaixo para começar.</p>}
        {ms.map((m) => {
          const d = nomeDia(m.em, hj), novo = d !== anterior;
          anterior = d;
          return <div key={m.id} className="wa-bl">{novo && <span className="wa-dia">{d}</span>}<Balao m={m} c={c} editar={editar} filtro={filtro} /></div>;
        })}
        <FimDaConversa id={c.id} ultima={ms.at(-1)?.id ?? 0} marcar={marcar} />
      </div>
      {editar && <Compositor contato={c.id} conectado={conectado} telefone={telefoneWhatsApp(c.telefone)} />}
    </section>
  );
}

function Balao({ m, c, editar, filtro }: { m: Mensagem; c: LinhaConversa; editar: boolean; filtro: Filtro }) {
  const eu = m.de === "escritorio", tem = Boolean(m.tem_arquivo || m.arquivo_id), href = `/whatsapp/arquivo/${m.id}`;
  const parada = m.situacao === "enviando" && Date.now() - Date.parse(m.em) > 120_000;
  return (
    <div className={`wa-m${eu ? " eu" : ""}${m.situacao === "falhou" ? " falhou" : ""}`}>
      {m.tipo === "imagem" && tem && <a href={href} target="_blank" rel="noopener noreferrer"><img src={href} alt={m.texto || "Foto recebida"} loading="lazy" /></a>}
      {m.tipo === "audio" && tem && <audio controls preload="none" src={href} />}
      {(m.tipo === "arquivo" || (!tem && m.tipo !== "texto" && m.tipo !== "outro")) && (
        <div className="wa-arq"><span aria-hidden="true">{(m.arquivo_nome?.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "ARQ"}</span>
          <div>{tem ? <a href={href} target="_blank" rel="noopener noreferrer">{m.arquivo_nome}</a> : <b>{m.tipo === "audio" ? "Áudio" : m.tipo === "imagem" ? "Foto" : m.arquivo_nome}</b>}
            <small>{m.erro && !eu ? m.erro : tem ? kb(m.tamanho) : eu || m.historico ? "Abra no celular." : "baixando…"}</small></div></div>
      )}
      {m.texto && <p>{m.texto}</p>}
      {!eu && Boolean(m.na_fila) && <Link className="wa-ok" href="/documentos?aba=arquivos">Em Documentos, para conferir</Link>}
      {!eu && m.arquivo_id && !m.na_fila && <span className="wa-ok">✓ Guardado na ficha{m.guardado ? `: ${TIPOS_ARQUIVO[m.guardado]}` : ""}</span>}
      {!eu && editar && c.cliente && m.tem_arquivo > 0 && !m.arquivo_id && (m.tipo === "arquivo" || m.tipo === "imagem") && <Guardar m={m} cliente={c.cliente} filtro={filtro} />}
      <time title={new Date(m.em).toLocaleString("pt-BR", { timeZone: TZ })}>{hora(m.em)}{eu ? ` · ${parada ? "sem confirmação, confira no celular" : SITUACAO[m.situacao] ?? ""}${m.por === "celular" ? " pelo celular" : ""}` : ""}</time>
      {eu && m.erro && <small className="wa-erro">{m.erro}</small>}
    </div>
  );
}

function Guardar({ m, cliente, filtro }: { m: Mensagem; cliente: { id: number; nome: string }; filtro: Filtro }) {
  const db = getDb(), mes = mesAtual();
  const tipo = sugerirTipo(m.arquivo_nome ?? "", m.mime ?? "", m.texto, Buffer.alloc(0));
  const itens = itensPendentes(db, cliente.id, mes), item = sugerirItem(db, cliente.id, tipo, mes);
  return (
    <BotaoJanela rotulo="Guardar na ficha" titulo="Guardar na ficha" largura={440}>
      <form action={guardarAcao} className="wa-form">
        <input type="hidden" name="mensagem" value={m.id} /><input type="hidden" name="filtro" value={filtro} />
        <p>{m.arquivo_nome}<br /><span className="muted">{cliente.nome}</span></p>
        <label>O que é<select name="tipo" defaultValue={tipo}>{Object.entries(TIPOS_ARQUIVO).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        {itens.length > 0 && <label>Baixa o documento pedido<select name="item" defaultValue={item ?? ""}><option value="">Nenhum</option>{itens.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</select></label>}
        <div className="acoes"><button type="submit">Guardar</button></div>
      </form>
    </BotaoJanela>
  );
}

async function Quem({ c, editar, financeiro, cadastrar, propor, filtro, conv }: { c: LinhaConversa; editar: boolean; financeiro: boolean; cadastrar: boolean; propor: boolean; filtro: Filtro; conv: string }) {
  const db = getDb(), ix = indiceClientes(db);
  const oculto = <><input type="hidden" name="id" value={c.id} /><input type="hidden" name="filtro" value={filtro} /></>;
  const volta = <Link href={conv} className="btn mini sec wa-volta">← Conversa</Link>;
  const ligar = (rotulo: string, classe: string, sugerido?: number) => (
    <BotaoJanela rotulo={rotulo} titulo="Ligar o número a um cliente" classe={classe} largura={440}>
      <form action={ligarClienteAcao} className="wa-form">{oculto}
        <label>Cliente<select name="cliente" required defaultValue={sugerido ?? ""}><option value="">Escolha</option>{ix.lista.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <p className="muted">As próximas mensagens já chegam identificadas.</p>
        <div className="acoes"><button type="submit">Ligar ao cliente</button></div>
      </form>
    </BotaoJanela>
  );
  const ignorarForm = <form action={ignorarAcao}>{oculto}<BotaoConfirmar rotulo="Ignorar este número" classe="sec" perigo={false} titulo="Ignorar este número?" confirmar="Ignorar" texto="A conversa some desta tela. Dá para voltar atrás em Conexão." /></form>;
  const topo = (titulo: string, sub: string, mais?: React.ReactNode) => (
    <div className="wa-topo"><span className={`wa-av${c.cliente ? "" : " x"}`} aria-hidden="true">{iniciais(titulo)}</span><div className="wa-nome"><h2>{titulo}</h2><small>{sub}</small></div>{mais}</div>
  );

  if (c.cliente) {
    const pend = pendenciasDoCliente(db, c.cliente.id, c.nome, hoje(), { financeiro });
    const contrato = contratoDoCliente(db, c.cliente.id, financeiro);
    return (
      <aside className="wa-quem" aria-label="Quem é">{volta}
        {topo(c.cliente.nome, [c.nome, telefoneTela(c.telefone)].filter(Boolean).join(" · "), editar && <MenuMais>{ligar("Trocar o cliente", "sec")}{ignorarForm}</MenuMais>)}
        <div className="wa-sec"><h3>Precisa de atenção</h3>
          {pend.map((p) => <div key={p.chave} className="wa-pend"><i className={p.tom} /><div><b>{p.titulo}</b><small>{p.detalhe}</small></div>
            {editar && <Preparar rotulo={p.botao} ver={conv} p={{ contato: c.id, texto: p.texto, preparo: p.preparo, anexo: p.anexo }} />}</div>)}
          {!pend.length && <p className="muted">Nada pendente.</p>}
        </div>
        {contrato.length > 0 && <div className="wa-sec"><h3>Contrato</h3>{contrato.map((a) => <dl key={a.plano + a.desde}><dt>Plano</dt><dd>{a.plano}</dd>{a.valor && <><dt>Honorário</dt><dd>{a.valor}</dd></>}<dt>Desde</dt><dd>{a.desde}</dd></dl>)}</div>}
        <div className="wa-sec"><Link className="btn sec" href={`/clientes?id=${c.cliente.id}`}>Abrir ficha completa</Link></div>
      </aside>
    );
  }

  if (c.tipo === "novo") {
    const p = financeiro ? propostaDoContato(db, c.id) : null, inteira = p ? proposta(db, p.id) : null, escritorio = nomeEscritorio(db);
    let texto: string | null = null;
    const parado = c.ultima_em ? Math.floor((Date.now() - Date.parse(c.ultima_em)) / 86_400_000) : 0;
    if (inteira?.status === "aberta") {
      const h = await headers();
      const link = `${prefixoLink(db, "p", `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`).prefixo}${inteira.token_publico}`;
      texto = parado >= 3 ? retomarProposta(c.nome, escritorio, inteira.plano, link) : mensagemProposta(inteira, link, escritorio);
    }
    const nova = `/oportunidades/propostas?${new URLSearchParams({ lead: leadDoContato(c.id), nome: c.nome ?? "", telefone: c.telefone ? telefoneTela(c.telefone) : "", plano: c.interesse ?? "", documento: c.documento ?? "", email: c.email ?? "",
      valor: c.valor_centavos ? (c.valor_centavos / 100).toFixed(2).replace(".", ",") : "" })}`;
    const cad = cadastrar && (
      <BotaoJanela rotulo="Cadastrar como cliente" titulo="Cadastrar como cliente" classe={c.etapa === "fechado" ? "" : "sec"} largura={480}>
        <form action={cadastrarClienteAcao} className="wa-form">{oculto}
          <label>Nome ou razão social<input name="nome" required maxLength={120} defaultValue={c.nome ?? ""} /></label>
          <CampoDocumento />
          <div className="acoes"><button type="submit">Cadastrar</button></div>
        </form>
      </BotaoJanela>
    );
    return (
      <aside className="wa-quem" aria-label="Quem é">{volta}
        {topo(c.titulo, telefoneTela(c.telefone), <span className="tag info">Novo contato</span>)}
        <form action={salvarContatoAcao} className="wa-sec wa-form" key={`${c.id}${c.etapa}${c.origem}${c.nome}${c.valor_centavos}${c.anotacoes}`}>{oculto}
          <h3>Venda</h3>
          <label>Nome<input name="nome" defaultValue={c.nome ?? ""} maxLength={80} disabled={!editar} /></label>
          <label>De onde veio<input name="origem" list="wa-origens" defaultValue={c.origem ?? ""} maxLength={40} placeholder="Instagram, site, indicação…" disabled={!editar} /></label>
          <datalist id="wa-origens">{ORIGENS.map((o) => <option key={o} value={o} />)}</datalist>
          <label>Interesse<input name="interesse" defaultValue={c.interesse ?? ""} maxLength={120} placeholder="Abertura, troca de contador…" disabled={!editar} /></label>
          <label>Valor combinado por mês (R$)<input name="valor" inputMode="decimal" defaultValue={c.valor_centavos ? (c.valor_centavos / 100).toFixed(2).replace(".", ",") : ""} maxLength={20} disabled={!editar} /></label>
          <label>Anotações<textarea name="anotacoes" rows={3} maxLength={2000} defaultValue={c.anotacoes ?? ""} disabled={!editar} /></label>
          <label>Etapa<select name="etapa" defaultValue={c.etapa} disabled={!editar}>{Object.entries(ETAPAS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          {editar && <div className="acoes"><button type="submit" className="mini sec">Salvar</button></div>}
        </form>
        {p && <div className="wa-sec"><h3>Proposta</h3><dl><dt>{p.plano}</dt><dd>{brl(p.valor_centavos)} {NOME_CICLO[p.ciclo as keyof typeof NOME_CICLO] ?? ""}</dd></dl><Link href={`/oportunidades/propostas?p=${p.id}`}>Abrir a proposta</Link></div>}
        {editar && <div className="wa-sec wa-botoes">
          {c.etapa === "fechado" ? cad : texto ? <Preparar rotulo={parado >= 3 ? "Retomar a proposta" : "Preparar mensagem da proposta"} classe="" ver={conv} p={{ contato: c.id, texto, preparo: { tipo: "proposta", ids: [p!.id] }, anexo: null }} />
            : propor && !p ? <Link className="btn" href={nova}>Criar proposta</Link> : null}
          {c.etapa !== "fechado" && cad}
          {ligar("Já é cliente? Ligar ao cadastro", "sec")}
          {ignorarForm}
        </div>}
      </aside>
    );
  }

  const mesmos = ix.doTelefone(c.telefone), citados = mesmos.length ? [] : citadosNoTexto(ix.lista, [c.nome ?? "", ...mensagens(db, c.id, 20).filter((m) => m.de === "contato").map((m) => m.texto)]);
  return (
    <aside className="wa-quem" aria-label="Quem é">{volta}
      {topo("Quem é este número?", mesmos.length ? `${telefoneTela(c.telefone)} está em ${mesmos.length} cadastros.` : `${telefoneTela(c.telefone)} não está em nenhum cadastro.`)}
      {editar && (mesmos.length + citados.length > 0) && <div className="wa-sec"><h3>{mesmos.length ? "De qual empresa?" : "Sugestão"}</h3>
        {!mesmos.length && <p className="muted">A conversa cita este nome:</p>}
        {[...mesmos, ...citados].map((x) => <div key={x.id} className="wa-pend"><div><b>{x.nome}</b></div>{ligar(mesmos.length ? "É este" : "Conferir", "mini sec", x.id)}</div>)}</div>}
      {editar && <div className="wa-sec wa-botoes">
        {ligar("Ligar a um cliente", "")}
        <form action={novoContatoAcao}>{oculto}<button type="submit" className="sec">É um novo contato</button></form>
        {ignorarForm}
      </div>}
    </aside>
  );
}
