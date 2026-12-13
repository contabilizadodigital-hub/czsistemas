import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Download, ExternalLink, RefreshCw } from 'lucide-react';

/**
 * API oficial da Meta: botão do Cadastro incorporado (coexistência), status real, fila do webhook no site
 * e escolha do modelo (template) por tipo de envio da Central. Nada aqui envia mensagem.
 */

type Status = { estado: string; texto: string; numero?: string | null; nome?: string | null; coexistencia?: boolean; em?: string } | null;
type Painel = {
  status: Status;
  linkCadastro: string | null;
  faltaParaCadastro: string[];
  cadastro: { em: string; coexistencia: boolean; sincronizacao?: Record<string, string>; historico?: { progresso?: number; recusado?: boolean; motivo?: string } | null } | null;
  eventoConta: { evento: string; motivo: string | null; em: string } | null;
  fila: { configurada: boolean; ultimaBusca: string | null; erro: string | null; recebidos: number };
  webhookUrl: string | null;
};
type ModeloMeta = { nome: string; idioma: string; status: string; categoria: string; variaveis: number; documento: boolean; texto: string };
type Escolha = { nome: string; idioma: string; variaveis: string[]; documento: boolean };
type Modelos = {
  tipos: { id: string; rotulo: string; documento?: boolean }[];
  variaveis: { id: string; rotulo: string }[];
  escolhidos: Record<string, Escolha>;
  sugestoes: { tipo: string; nome: string; texto: string }[];
  daMeta: { ok: boolean; modelos?: ModeloMeta[]; erro?: string };
};

const NOMES_FALTA: Record<string, string> = { appId: 'App ID', configId: 'Configuration ID', appSecret: 'App Secret', cadastroUrl: 'Página de cadastro no site' };
const COR: Record<string, string> = { conectado: 'ok', sem_configuracao: '', verificando: '' };

export function MetaOficialPanel({ onToast, copyText }: { onToast: (m: string) => void; copyText: (t: string, rotulo: string) => void }) {
  const [p, setP] = useState<Painel | null>(null);
  const [mods, setMods] = useState<Modelos | null>(null);
  const [ocupado, setOcupado] = useState('');
  const [aviso, setAviso] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pin, setPin] = useState('');
  const [precisaPin, setPrecisaPin] = useState<null | Record<string, string>>(null);
  const janela = useRef<Window | null>(null);

  const carregar = useCallback(async () => {
    const r = await fetch('/api/whatsapp/meta/painel').then((x) => x.json()).catch(() => null);
    if (r?.ok) setP(r);
  }, []);
  const carregarModelos = useCallback(async () => {
    const r = await fetch('/api/whatsapp/meta/modelos').then((x) => x.json()).catch(() => null);
    if (r?.ok) setMods(r);
  }, []);

  useEffect(() => { carregar(); carregarModelos(); }, [carregar, carregarModelos]);

  const concluir = useCallback(async (dados: Record<string, string>, comPin = '') => {
    setOcupado('cadastro');
    setAviso({ ok: true, msg: 'Concluindo o cadastro na Meta (token, inscrição e sincronização)…' });
    const r = await fetch('/api/whatsapp/meta/cadastro', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...dados, pin: comPin || undefined }),
    }).then((x) => x.json()).catch(() => ({ ok: false, erro: 'O ZapFlow não respondeu.' }));
    setOcupado('');
    if (r.precisaPin) { setPrecisaPin(dados); setAviso({ ok: false, msg: r.erro }); return; }
    setPrecisaPin(null);
    setAviso(r.ok
      ? { ok: true, msg: r.coexistencia ? 'Conectado. O app WhatsApp Business continua no celular; deixe-o aberto enquanto sincroniza contatos e histórico.' : 'Número conectado à API oficial.' }
      : { ok: false, msg: r.erro || 'Não foi possível concluir.' });
    carregar(); carregarModelos();
  }, [carregar, carregarModelos]);

  useEffect(() => {
    const ouvir = (ev: MessageEvent) => {
      if (!p?.linkCadastro || ev.source !== janela.current) return;
      if (ev.origin !== new URL(p.linkCadastro).origin) return;
      const d = ev.data || {};
      if (d.tipo !== 'zapflow-meta-cadastro') return;
      concluir({ code: String(d.code || ''), waba_id: String(d.waba_id || ''), phone_number_id: String(d.phone_number_id || ''), evento: String(d.evento || '') });
    };
    window.addEventListener('message', ouvir);
    return () => window.removeEventListener('message', ouvir);
  }, [p?.linkCadastro, concluir]);

  const verificar = async () => {
    setOcupado('status');
    await fetch('/api/whatsapp/meta/status', { method: 'POST' }).catch(() => null);
    await carregar();
    setOcupado('');
  };
  const buscarFila = async () => {
    setOcupado('fila');
    const r = await fetch('/api/whatsapp/meta/fila/buscar', { method: 'POST' }).then((x) => x.json()).catch(() => ({ ok: false, erro: 'O ZapFlow não respondeu.' }));
    setOcupado('');
    onToast(r.ok ? `Fila do site: ${r.tratados ?? 0} item(ns) tratados.` : r.erro);
    carregar();
  };
  const escolher = async (tipo: string, e: Escolha | null) => {
    const r = await fetch(`/api/whatsapp/meta/modelos/${tipo}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e || {}),
    }).then((x) => x.json()).catch(() => ({ ok: false, error: 'O ZapFlow não respondeu.' }));
    if (!r.ok) return onToast(r.error);
    setMods((m) => (m ? { ...m, escolhidos: r.escolhidos } : m));
    onToast(e ? 'Modelo salvo.' : 'Modelo removido.');
  };

  if (!p) return <div className="sys-native-box"><p>Carregando a API oficial…</p></div>;
  const st = p.status;
  const aprovados = (mods?.daMeta.modelos || []).filter((m) => m.status === 'APPROVED');

  return (
    <div className="sys-native-box">
      <div className="sys-native-row">
        <div>
          <strong>WhatsApp oficial (Meta)</strong>
          <p className={COR[st?.estado || ''] === 'ok' ? '' : 'proposal-error'} style={{ margin: '4px 0 0' }}>
            {st ? st.texto : 'Ainda não verificado.'}
          </p>
          {p.eventoConta && <p className="proposal-error">Último aviso da Meta: {p.eventoConta.evento}{p.eventoConta.motivo ? ` (${p.eventoConta.motivo})` : ''}</p>}
        </div>
        <div className="sys-detail-actions">
          <button type="button" className="btn btn-acao" disabled={!p.linkCadastro || ocupado !== ''}
            title={p.linkCadastro ? 'Abre o Cadastro incorporado da Meta na página do site' : `Preencha e salve: ${p.faltaParaCadastro.map((k) => NOMES_FALTA[k] || k).join(', ')}`}
            onClick={() => { setAviso(null); janela.current = window.open(p.linkCadastro!, 'zapflow-meta-cadastro', 'width=720,height=820'); }}>
            <ExternalLink size={15} /> Conectar WhatsApp (oficial)
          </button>
          <button type="button" className="btn" disabled={ocupado !== ''} onClick={verificar}>
            <RefreshCw size={14} /> {ocupado === 'status' ? 'Verificando…' : 'Verificar agora'}
          </button>
        </div>
      </div>
      {!p.linkCadastro && p.faltaParaCadastro.length > 0 && (
        <p style={{ marginTop: 6 }}>Para o botão funcionar, preencha e salve acima: {p.faltaParaCadastro.map((k) => NOMES_FALTA[k] || k).join(', ')}.</p>
      )}
      {aviso && <div className={`sys-test-banner ${aviso.ok ? 'ok' : 'err'}`} role="status"><span>{aviso.msg}</span></div>}
      {precisaPin && (
        <div className="sys-native-row">
          <label>PIN de 6 dígitos (verificação em duas etapas do número novo)
            <input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button type="button" className="btn btn-acao" disabled={pin.length !== 6 || ocupado !== ''} onClick={() => concluir(precisaPin, pin)}>Registrar número</button>
        </div>
      )}
      {p.cadastro && (
        <p style={{ marginTop: 6 }}>
          <CheckCircle2 size={14} /> Cadastro em {new Date(p.cadastro.em).toLocaleString('pt-BR')}
          {p.cadastro.coexistencia ? ' · coexistência com o app' : ''}
          {p.cadastro.historico?.recusado ? ' · histórico não compartilhado pelo app' : p.cadastro.historico?.progresso != null ? ` · histórico ${p.cadastro.historico.progresso}%` : ''}
        </p>
      )}

      <div className="sys-native-row" style={{ marginTop: 12 }}>
        <div>
          <strong>Webhook pelo site</strong>
          <p>A Meta entrega no site do escritório e o ZapFlow busca a cada 15 s. Nenhuma rota do ZapFlow fica exposta.</p>
          {p.webhookUrl && <p className="mono" style={{ marginTop: 4 }}>{p.webhookUrl}</p>}
          <p>{p.fila.configurada
            ? `Última busca: ${p.fila.ultimaBusca ? new Date(p.fila.ultimaBusca).toLocaleTimeString('pt-BR') : '—'}${p.fila.erro ? ` · ${p.fila.erro}` : ''}`
            : 'Baixe o zapflow-config.php, envie para a pasta api/ do site e salve o "Webhook no site (fila)" acima.'}</p>
        </div>
        <div className="sys-detail-actions">
          {p.webhookUrl && <button type="button" className="btn" onClick={() => copyText(p.webhookUrl!, 'URL do webhook')}><Copy size={14} /> Copiar URL</button>}
          <a className="btn" href="/api/whatsapp/meta/site-config" download><Download size={14} /> Baixar zapflow-config.php</a>
          <button type="button" className="btn" disabled={!p.fila.configurada || ocupado !== ''} onClick={buscarFila}>{ocupado === 'fila' ? 'Buscando…' : 'Buscar agora'}</button>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <strong>Modelos da Meta por tipo de envio</strong>
        <p style={{ margin: '4px 0 8px' }}>Fora da janela de 24 h, a Central só consegue enviar por um modelo aprovado. Escolha um para cada tipo.</p>
        {mods && !mods.daMeta.ok && <p className="proposal-error">{mods.daMeta.erro}</p>}
        {mods && mods.tipos.map((t) => (
          <LinhaModelo key={t.id} tipo={t} escolha={mods.escolhidos[t.id] || null} aprovados={aprovados} variaveis={mods.variaveis} aoSalvar={(e) => escolher(t.id, e)} />
        ))}
        {mods && (
          <details style={{ marginTop: 8 }}>
            <summary>Textos sugeridos para criar no WhatsApp Manager (categoria Utilidade)</summary>
            <ul>
              {mods.sugestoes.map((s) => (
                <li key={s.nome}><span className="mono">{s.nome}</span> — {s.texto}{' '}
                  <button type="button" className="btn" onClick={() => copyText(s.texto, 'Texto do modelo')}><Copy size={12} /></button>
                </li>
              ))}
            </ul>
            <p>Boleto e nota: crie com cabeçalho do tipo Documento. Sem promoção no texto (senão a Meta classifica como Marketing, que custa mais).</p>
          </details>
        )}
      </div>
    </div>
  );
}

function LinhaModelo({ tipo, escolha, aprovados, variaveis, aoSalvar }: {
  tipo: { id: string; rotulo: string; documento?: boolean };
  escolha: Escolha | null;
  aprovados: ModeloMeta[];
  variaveis: { id: string; rotulo: string }[];
  aoSalvar: (e: Escolha | null) => void;
}) {
  const chave = (m: { nome: string; idioma: string }) => `${m.nome}|${m.idioma}`;
  const [sel, setSel] = useState(escolha ? chave(escolha) : '');
  const [vars, setVars] = useState<string[]>(escolha?.variaveis || []);
  const modelo = aprovados.find((m) => chave(m) === sel) || null;
  useEffect(() => {
    if (!modelo) return;
    setVars((v) => Array.from({ length: modelo.variaveis }, (_, i) => v[i] || ''));
  }, [modelo?.nome, modelo?.idioma, modelo?.variaveis]);
  const pronto = !!modelo && vars.length === modelo.variaveis && vars.every(Boolean);
  const avisoDoc = modelo && tipo.documento && !modelo.documento;
  return (
    <div className="sys-native-row" style={{ alignItems: 'flex-start', borderTop: '1px solid var(--line, #e5e7eb)', paddingTop: 8 }}>
      <div style={{ minWidth: 170 }}>
        <strong>{tipo.rotulo.charAt(0).toUpperCase() + tipo.rotulo.slice(1)}</strong>
        <p style={{ margin: 0 }}>{escolha ? `Em uso: ${escolha.nome}` : 'Sem modelo'}</p>
      </div>
      <div style={{ flex: 1 }}>
        <select value={sel} onChange={(e) => setSel(e.target.value)}>
          <option value="">— escolher modelo aprovado —</option>
          {aprovados.map((m) => <option key={chave(m)} value={chave(m)}>{m.nome} ({m.idioma}){m.documento ? ' · PDF' : ''}</option>)}
          {escolha && !aprovados.some((m) => chave(m) === chave(escolha)) && <option value={chave(escolha)}>{escolha.nome} ({escolha.idioma}) — não aprovado ou não encontrado</option>}
        </select>
        {modelo && <p className="mono" style={{ margin: '4px 0' }}>{modelo.texto}</p>}
        {avisoDoc && <p className="proposal-error">Este modelo não tem cabeçalho de documento: o PDF não iria junto fora da janela.</p>}
        {modelo && vars.map((v, i) => (
          <label key={i} style={{ display: 'block' }}>{`{{${i + 1}}}`}{' '}
            <select value={v} onChange={(e) => setVars((a) => a.map((x, j) => (j === i ? e.target.value : x)))}>
              <option value="">— dado da Central —</option>
              {variaveis.map((x) => <option key={x.id} value={x.id}>{x.rotulo}</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="sys-detail-actions">
        <button type="button" className="btn btn-acao" disabled={!pronto}
          onClick={() => modelo && aoSalvar({ nome: modelo.nome, idioma: modelo.idioma, variaveis: vars, documento: modelo.documento })}>Salvar</button>
        {escolha && <button type="button" className="btn" onClick={() => { setSel(''); setVars([]); aoSalvar(null); }}>Limpar</button>}
      </div>
    </div>
  );
}
