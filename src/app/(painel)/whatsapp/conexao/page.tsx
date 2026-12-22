import Link from "next/link";
import QRCode from "qrcode";
import { BotaoConfirmar } from "@/components/acoes";
import { Aviso } from "@/components/ui";
import { Atualizar } from "@/components/whatsapp";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { dataBR } from "@/lib/util";
import { codigoQr, situacaoWhatsApp } from "@/lib/whatsapp/conexao";
import { ignorados, telefoneTela } from "@/lib/whatsapp/contatos";
import { desconectarAcao, gerarQrAcao, voltarIgnoradoAcao } from "../../acoes-whatsapp";

/** WhatsApp › Conexão: gerar o QR Code, ver se está ligado e desconectar. */
export default async function Conexao({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await exigirLogin("integracoes");
  const sp = await searchParams;
  const db = getDb();
  const c = situacaoWhatsApp(db), fora = ignorados(db);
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
            <div><h2>Leia com o celular do número de teste</h2>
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
            <h2>Conectar um número de teste</h2>
            <p>A ligação é pelo QR Code, como no WhatsApp Web, e não custa nada. Não é a forma oficial da Meta: o WhatsApp pode bloquear o número. Por isso, comece com um chip que não faça falta.</p>
            <label className="check"><input type="checkbox" name="teste" value="sim" required /> É um número de teste, não é o do escritório</label>
            <div className="acoes" style={{ marginTop: 14 }}><button type="submit">Gerar QR Code</button></div>
          </form>
        )}
      </div>
      {fora.length > 0 && <div className="card"><h2>Números ignorados</h2>
        {fora.map((x) => <form key={x.id} action={voltarIgnoradoAcao} className="wa-fora"><input type="hidden" name="id" value={x.id} /><span>{x.nome ?? telefoneTela(x.telefone)}{x.nome && <small className="muted"> {telefoneTela(x.telefone)}</small>}</span><button type="submit" className="mini sec">Voltar para as conversas</button></form>)}</div>}
    </>
  );
}
