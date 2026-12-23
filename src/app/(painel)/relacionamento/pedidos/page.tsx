import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { INTENCOES, pedidosParaResponder, sugerirResposta, type Pedido } from "@/lib/autoatendimento";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";
import { dataBR, hoje, plural } from "@/lib/util";
import { Ajuda, Aviso } from "@/components/ui";
import { BotaoConfirmar, MenuMais } from "@/components/acoes";
import { buscarPedidosAcao, responderPedidoAcao } from "../../acoes-pedidos";

export const dynamic = "force-dynamic";
type SP = Promise<{ msg?: string; conectar?: string }>;

const AJUDA = "Mensagens do WhatsApp que pedem algo padrão: 2ª via do boleto, guia do mês, documentos que faltam, certidão ou informe de rendimentos. " +
  "A Central identifica o cliente pelo telefone ou CNPJ e sugere a resposta com o que já tem (só informação; nada é emitido). " +
  "Você confere, ajusta o texto e clica em Enviar. Nada é respondido sozinho.";

/** Relacionamento › Pedidos do WhatsApp (C5): autoatendimento em modo sugestão. Lê as conversas do WhatsApp da Central. */
export default async function Pedidos({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const editar = pode(u, "cadastros.editar");
  const sp = await searchParams;
  const db = getDb();
  const d = hoje();
  const lista = pedidosParaResponder(db);
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];

  return (
    <>
      <Aviso msg={sp.msg} />
      {sp.conectar && <p style={{ margin: "0 0 12px" }}><Link className="btn mini" href="/whatsapp/conexao">Conectar o WhatsApp</Link></p>}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: lista.length ? 8 : 0 }}>
          <h2 style={{ margin: 0 }}>{lista.length ? `Responder ${plural(lista.length, "pedido")}` : "Nenhum pedido para responder"} <Ajuda texto={AJUDA} /></h2>
          {editar && <form action={buscarPedidosAcao}><button type="submit" className={lista.length ? "sec" : ""}>Buscar no WhatsApp</button></form>}
        </div>
        {lista.map((p) => <Item key={p.id} p={p} sugestao={p.resposta ?? sugerirResposta(db, p, d)} clientes={clientes} editar={editar} />)}
      </div>
    </>
  );
}

function Item({ p, sugestao, clientes, editar }: { p: Pedido; sugestao: string; clientes: { id: number; nome: string }[]; editar: boolean }) {
  const quem = p.cliente ?? p.contato_nome ?? "Contato sem cadastro";
  return (
    <div style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
      <div className="barra" style={{ marginBottom: 6 }}>
        <div>
          <strong>{quem}</strong> <span className="tag">{INTENCOES[p.intencao]}</span>
          {!p.cliente_id && <span className="tag warn" style={{ marginLeft: 4 }}>cliente não identificado</span>}
          <div className="muted" style={{ fontSize: 13 }}>{dataBR(p.recebido_em)} · “{p.texto}”</div>
        </div>
        {editar && <MenuMais>
          <form action={responderPedidoAcao} className="campo" style={{ gap: 6, padding: 8 }}>
            <input type="hidden" name="id" value={p.id} />
            <label className="campo">Cliente
              <select name="cliente_id" defaultValue={p.cliente_id ?? ""}>
                <option value="">— sem cliente —</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </label>
            <button type="submit" className="mini sec" name="acao" value="cliente">Trocar cliente</button>
          </form>
          <form action={responderPedidoAcao}>
            <input type="hidden" name="id" value={p.id} />
            <BotaoConfirmar rotulo="Descartar" classe="mini sec" name="acao" value="descartar" titulo="Descartar pedido"
              texto="O pedido sai da lista. Nada é enviado ao cliente." confirmar="Descartar" />
          </form>
        </MenuMais>}
      </div>
      <form action={responderPedidoAcao}>
        <input type="hidden" name="id" value={p.id} />
        <textarea name="texto" defaultValue={sugestao} rows={Math.max(3, Math.min(12, sugestao.split("\n").length + 1))} style={{ width: "100%" }} readOnly={!editar} />
        {editar && <div className="acoes" style={{ marginTop: 6 }}>
          <BotaoConfirmar rotulo="Enviar resposta" classe="" perigo={false} name="acao" value="enviar" titulo="Enviar pelo WhatsApp"
            texto={<>A resposta vai para <strong>{quem}</strong>{p.telefone ? ` (${p.telefone})` : ""} pelo WhatsApp, com o texto que está na caixa.</>} confirmar="Enviar" />
          {telefoneWhatsApp(p.telefone) && <a className="btn sec" href={`https://wa.me/${telefoneWhatsApp(p.telefone)}?text=${encodeURIComponent(p.resposta ?? sugestao)}`} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp ↗</a>}
        </div>}
      </form>
    </div>
  );
}
