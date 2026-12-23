import Link from "next/link";
import QRCode from "qrcode";
import { BotaoConfirmar } from "@/components/acoes";
import { Aviso } from "@/components/ui";
import { Atualizar } from "@/components/whatsapp";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { dataBR, plural } from "@/lib/util";
import { codigoQr, situacaoWhatsApp } from "@/lib/whatsapp/conexao";
import { ignorados, telefoneTela } from "@/lib/whatsapp/contatos";
import { falhaDaImportacao, resumoDaImportacao } from "@/lib/whatsapp/importar-zapflow";
import { desconectarAcao, gerarQrAcao, importacaoVistaAcao, voltarIgnoradoAcao } from "../../acoes-whatsapp";

/** WhatsApp › Conexão: gerar o QR Code, ver se está ligado e desconectar. */
export default async function Conexao({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await exigirLogin("integracoes");
  const sp = await searchParams;
  const db = getDb();
  const c = situacaoWhatsApp(db), fora = ignorados(db), imp = resumoDaImportacao(db);
  const codigo = codigoQr();
  const qr = codigo ? await QRCode.toDataURL(codigo, { width: 280, margin: 1 }) : null;
  return (
    <>
      <div className="barra" style={{ marginBottom: 14 }}><h1 style={{ margin: 0 }}>Conexão do WhatsApp</h1><Link className="btn sec mini" href="/whatsapp">Voltar às conversas</Link></div>
      <Atualizar cada={2000} />
      <Aviso msg={sp.msg} />
      {c.erro && <div className="aviso erro">{c.erro}</div>}
      <div className="card wa-conexao">
        {c.status === "conectado" ? (
          <>
            <h2>Conectado</h2>
            <p>{telefoneTela(c.numero)}{c.nome ? ` · ${c.nome}` : ""}{c.simulado ? " · simulado: nada é enviado" : ""}<br /><span className="muted">desde {dataBR(c.conectado_em)}</span></p>
            <p>As mensagens entram sozinhas. Para enviar, sempre é preciso o seu clique.</p>
            <div className="acoes"><Link className="btn" href="/whatsapp">Abrir conversas</Link>
              <form action={desconectarAcao}><BotaoConfirmar rotulo="Desconectar" classe="sec" titulo="Desconectar o WhatsApp?" confirmar="Desconectar" texto="A Central para de receber mensagens. As conversas já guardadas continuam aqui. Para voltar, é preciso ler outro QR Code." /></form></div>
          </>
        ) : qr ? (
          <div className="wa-qr">
            <img src={qr} width={280} height={280} alt="QR Code para conectar o WhatsApp" />
            <div><h2>Leia com o celular do escritório</h2>
              <ol><li>Abra o WhatsApp no celular.</li><li>Toque em Dispositivos conectados.</li><li>Toque em Conectar dispositivo e aponte para o código.</li></ol>
              <p className="muted">O código troca sozinho. Esta tela muda quando conectar.</p>
              <form action={desconectarAcao}><button type="submit" className="sec">Cancelar</button></form></div>
          </div>
        ) : c.status === "conectando" || c.ligada ? (
          <>
            <h2>Conectando…</h2>
            <p className="muted">Falando com o WhatsApp. Pode levar alguns segundos.</p>
            <form action={desconectarAcao}><button type="submit" className="sec">Cancelar</button></form>
          </>
        ) : (
          <form action={gerarQrAcao}>
            <h2>Conectar o WhatsApp do escritório</h2>
            <p>A ligação é pelo QR Code, como no WhatsApp Web, e não custa nada. O celular continua funcionando normalmente. Ao conectar, entram as conversas dos últimos 30 dias (sem grupos); nada é respondido nem enviado.</p>
            <div className="aviso erro"><strong>Leia antes.</strong> Esta não é a forma oficial da Meta. O WhatsApp pode bloquear o número, e a Central não tem como impedir nem desfazer. Enviar muitas mensagens seguidas, ou para quem nunca falou com o escritório, aumenta o risco.</div>
            <label className="check"><input type="checkbox" name="ciente" value="sim" required /> Entendi que o WhatsApp pode bloquear este número</label>
            <div className="acoes" style={{ marginTop: 14 }}><button type="submit">Gerar QR Code</button></div>
          </form>
        )}
      </div>
      {imp && <Importacao r={imp} />}
      {!imp && falhaDaImportacao() && <div className="aviso erro" style={{ marginTop: 16 }}>Não consegui trazer os contatos e as mensagens do ZapFlow: {falhaDaImportacao()}. Nada foi perdido nem mudado. Tento de novo na próxima vez que você abrir a Central.</div>}
      {fora.length > 0 && <div className="card"><h2>Números ignorados</h2>
        {fora.map((x) => <form key={x.id} action={voltarIgnoradoAcao} className="wa-fora"><input type="hidden" name="id" value={x.id} /><span>{x.nome ?? telefoneTela(x.telefone)}{x.nome && <small className="muted"> {telefoneTela(x.telefone)}</small>}</span><button type="submit" className="mini sec">Voltar para as conversas</button></form>)}</div>}
    </>
  );
}

const NOMES = { contato: ["contato", "contatos"], mensagem: ["mensagem", "mensagens"], arquivo: ["arquivo", "arquivos"] } as const;

/** O que veio do ZapFlow na primeira abertura desta versão: quanto entrou, o que ficou de fora e por quê. */
function Importacao({ r }: { r: NonNullable<ReturnType<typeof resumoDaImportacao>> }) {
  const c = r.contatos, m = r.mensagens, a = r.arquivos;
  return (
    <div className="card" id="importacao" style={{ marginTop: 16 }}>
      <h2>O que veio do ZapFlow</h2>
      <p style={{ marginTop: 0 }}>
        <strong>{c.novos + c.juntados} de {plural(c.lidos, "contato")}</strong>{c.juntados > 0 && ` (${c.juntados} já ${c.juntados === 1 ? "estava" : "estavam"} aqui)`}, {c.clientes} {c.clientes === 1 ? "ligado" : "ligados"} a clientes<br />
        <strong>{m.entraram} de {plural(m.lidas, "mensagem")}</strong>{m.repetidas > 0 && ` (${m.repetidas} já ${m.repetidas === 1 ? "estava" : "estavam"} aqui)`}
        {a.entraram + a.repetidos > 0 && <><br /><strong>{plural(a.entraram, "arquivo")}</strong> para conferir em <Link href="/documentos?aba=arquivos">Documentos</Link></>}
      </p>
      {r.fora.length > 0 ? <><h3>Ficou de fora</h3><ul>{r.fora.map((f) => <li key={f.o_que + f.motivo}>{f.quantos} {NOMES[f.o_que][f.quantos === 1 ? 0 : 1]}: {f.motivo}{f.exemplos.length > 0 && <span className="muted"> ({f.exemplos.join(", ")})</span>}</li>)}</ul></>
        : <p className="muted">Nada ficou de fora.</p>}
      {r.avisos.length > 0 && <details><summary>Para conferir ({r.avisos.length})</summary><ul>{r.avisos.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
      <p className="muted">Em {dataBR(r.feita_em)}. Cópia de antes: {`dados\\${r.copia}`}. A pasta {"dados\\zapflow"} continua onde estava.</p>
      {!r.vista && <form action={importacaoVistaAcao}><button type="submit" className="sec">Entendi</button></form>}
    </div>
  );
}
