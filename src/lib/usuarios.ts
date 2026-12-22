import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * Usuários da Central do Escritório e o que cada papel pode fazer.
 * Sem dependência do Next: usado pelas telas, server actions, scripts e testes.
 */

type DB = DatabaseSync;

export type Papel = "admin" | "financeiro" | "atendimento" | "leitura";
export type Permissao =
  | "financeiro.ver" | "financeiro.editar"
  | "cadastros.ver" | "cadastros.editar"
  | "obrigacoes.ver" | "obrigacoes.editar"
  | "sistemas" | "integracoes" | "usuarios";

export const PAPEIS: Record<Papel, { nome: string; descricao: string; permissoes: Permissao[] }> = {
  admin: {
    nome: "Administrador", descricao: "Tudo, inclusive usuários, sistemas e integrações.",
    permissoes: ["financeiro.ver", "financeiro.editar", "cadastros.ver", "cadastros.editar", "obrigacoes.ver", "obrigacoes.editar", "sistemas", "integracoes", "usuarios"],
  },
  financeiro: {
    nome: "Financeiro", descricao: "Faturamento, despesas, projeção, clientes e obrigações (ver e editar).",
    permissoes: ["financeiro.ver", "financeiro.editar", "cadastros.ver", "cadastros.editar", "obrigacoes.ver", "obrigacoes.editar"],
  },
  atendimento: {
    nome: "Atendimento", descricao: "Abre os sistemas liberados (ex.: ZapFlow), consulta clientes e cuida das obrigações. Não vê o financeiro.",
    permissoes: ["cadastros.ver", "obrigacoes.ver", "obrigacoes.editar"],
  },
  leitura: {
    nome: "Somente leitura", descricao: "Vê financeiro, clientes e obrigações, sem alterar nada.",
    permissoes: ["financeiro.ver", "cadastros.ver", "obrigacoes.ver"],
  },
};

export type Usuario = {
  id: number; nome: string; email: string; papel: Papel; sistemas: string | null;
  ativo: number; sessao_versao: number; trocar_senha: number; ultimo_acesso: string | null; criado_em: string;
};

export function pode(u: Pick<Usuario, "papel"> | null | undefined, p: Permissao): boolean {
  return Boolean(u && PAPEIS[u.papel]?.permissoes.includes(p));
}

/** null = todos os sistemas; senão a lista de slugs liberados. Administrador sempre abre todos. */
export function sistemasLiberados(u: Pick<Usuario, "papel" | "sistemas">): string[] | null {
  if (u.papel === "admin" || !u.sistemas) return null;
  try {
    const l = JSON.parse(u.sistemas);
    return Array.isArray(l) ? l.map(String) : null;
  } catch {
    return null;
  }
}

export function podeAbrir(u: Pick<Usuario, "papel" | "sistemas">, slug: string): boolean {
  const l = sistemasLiberados(u);
  return l === null || l.includes(slug);
}

/* ------------------------------ Senhas ------------------------------ */

export function hashSenha(senha: string): string {
  const sal = crypto.randomBytes(16).toString("hex");
  const h = crypto.scryptSync(senha, sal, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${sal}$${h}`;
}

export function conferirSenha(senha: string, guardado: string): boolean {
  const [alg, sal, h] = guardado.split("$");
  if (alg !== "scrypt" || !sal || !h) return false;
  const esperado = Buffer.from(h, "hex");
  const calc = crypto.scryptSync(senha, sal, esperado.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(calc, esperado);
}

export function validarSenha(senha: string): string | null {
  if (senha.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
  if (!/[A-Za-z]/.test(senha) || !/\d/.test(senha)) return "Use letras e números na senha.";
  return null;
}

export function senhaTemporaria(): string {
  return crypto.randomBytes(9).toString("base64url").replace(/[-_]/g, "x") + "7a";
}

/* ----------------------------- Cadastro ----------------------------- */

export function normalizarEmail(e: string) {
  return e.trim().toLowerCase();
}

export function contarUsuarios(db: DB): number {
  return Number((db.prepare(`SELECT COUNT(*) q FROM usuarios`).get() as { q: number }).q);
}

export function buscarPorEmail(db: DB, email: string): (Usuario & { senha_hash: string }) | undefined {
  return db.prepare(`SELECT * FROM usuarios WHERE email = ?`).get(normalizarEmail(email)) as never;
}

export function buscarPorId(db: DB, id: number): Usuario | undefined {
  return db.prepare(`SELECT id, nome, email, papel, sistemas, ativo, sessao_versao, trocar_senha, ultimo_acesso, criado_em
                     FROM usuarios WHERE id = ?`).get(id) as never;
}

export function criarUsuario(
  db: DB,
  d: { nome: string; email: string; senha: string; papel: Papel; sistemas?: string[] | null; trocarSenha?: boolean }
): number {
  const nome = d.nome.trim();
  const email = normalizarEmail(d.email);
  if (nome.length < 2) throw new Error("Informe o nome.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("E-mail inválido.");
  if (!(d.papel in PAPEIS)) throw new Error("Papel inválido.");
  const erro = validarSenha(d.senha);
  if (erro) throw new Error(erro);
  if (buscarPorEmail(db, email)) throw new Error("Já existe um usuário com esse e-mail.");
  const r = db.prepare(`INSERT INTO usuarios (nome, email, senha_hash, papel, sistemas, trocar_senha) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(nome, email, hashSenha(d.senha), d.papel, d.sistemas ? JSON.stringify(d.sistemas) : null, d.trocarSenha ? 1 : 0);
  return Number(r.lastInsertRowid);
}

/** Impede ficar sem nenhum administrador ativo. */
export function garantirOutroAdmin(db: DB, idAlterado: number) {
  const r = db.prepare(`SELECT COUNT(*) q FROM usuarios WHERE papel = 'admin' AND ativo = 1 AND id != ?`).get(idAlterado) as { q: number };
  if (Number(r.q) === 0) throw new Error("É preciso manter pelo menos um administrador ativo.");
}

/**
 * Compatibilidade com a 1ª versão (senha única em ADMIN_PASSWORD): se ainda não há usuários
 * e ADMIN_PASSWORD está definida, cria o administrador com CENTRAL_ADMIN_NOME/EMAIL.
 */
export function semearAdmin(db: DB) {
  const senha = process.env.ADMIN_PASSWORD;
  if (!senha || contarUsuarios(db) > 0) return;
  db.prepare(`INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, 'admin')`).run(
    process.env.CENTRAL_ADMIN_NOME || "Administrador",
    normalizarEmail(process.env.CENTRAL_ADMIN_EMAIL || "admin@escritorio.local"),
    hashSenha(senha)
  );
}

export function auditar(
  db: DB, evento: string,
  d: { usuarioId?: number | null; email?: string | null; detalhe?: string | null; ip?: string | null } = {}
) {
  db.prepare(`INSERT INTO auditoria (usuario_id, email, evento, detalhe, ip) VALUES (?, ?, ?, ?, ?)`)
    .run(d.usuarioId ?? null, d.email ?? null, evento, d.detalhe?.slice(0, 300) ?? null, d.ip?.slice(0, 80) ?? null);
}

/* ------------------------ Limite de tentativas ----------------------- */

const tentativas = new Map<string, number[]>();
const JANELA = 15 * 60_000;
const MAX = 8;

/** Minutos restantes de bloqueio para essa chave (0 = liberado). */
export function bloqueado(chave: string, max = MAX): number {
  const agora = Date.now();
  const l = (tentativas.get(chave) ?? []).filter((t) => agora - t < JANELA);
  tentativas.set(chave, l);
  return l.length >= max ? Math.ceil((JANELA - (agora - l[0])) / 60_000) : 0;
}

export function registrarFalha(chave: string) {
  const agora = Date.now();
  // com muitos IPs diferentes (cabeçalho trocado), o mapa não cresce sem fim: tira o que já saiu da janela
  if (tentativas.size > 5000) for (const [k, l] of tentativas) if (!l.length || agora - l[l.length - 1] >= JANELA) tentativas.delete(k);
  tentativas.set(chave, [...(tentativas.get(chave) ?? []), agora]);
}

export function limparFalhas(chave: string) {
  tentativas.set(chave, []);
}

const ROTULOS: Record<string, string> = {
  login: "Entrou", login_falhou: "Tentativa de login falhou", logout: "Saiu", primeira_conta: "Criou a conta inicial",
  senha_trocada: "Trocou a senha", senha_redefinida: "Gerou nova senha para", sessoes_encerradas: "Encerrou outras sessões",
  usuario_criado: "Criou usuário", usuario_alterado: "Alterou usuário",
  sso_abrir: "Abriu sistema", sso_negado: "Acesso negado ao sistema",
  login_senha_ok: "Senha conferida (falta o código)", login_2etapa_falhou: "Código da segunda etapa incorreto",
  codigos_gerados: "Gerou códigos de recuperação", senha_recuperada: "Trocou a senha com código de recuperação",
  recuperacao_falhou: "Tentativa de recuperação falhou", duas_etapas_ativada: "Ativou a verificação em duas etapas",
  abrir_mes: "Abriu o mês", vencimento: "Vencimentos", fechamento_etapa: "Fechamento do mês",
  arquivos_buscados: "Buscou arquivos dos clientes", arquivos_confirmados: "Guardou arquivos", arquivos_descartados: "Descartou arquivos",
  guias_enviadas: "Enviou guias para conferir", guias_confirmadas: "Confirmou guias", guias_descartadas: "Descartou guias",
  guias_publicadas: "Publicou guias no Portal", guia_envio: "Enviou guia ao cliente", avisos_guias: "Avisou clientes das guias",
  certidoes_enviadas: "Enviou certidões para conferir", certidoes_salvas: "Guardou certidões", certidoes_descartadas: "Descartou certidões",
  governo_mensagem: "Mensagem do governo", governo_mensagem_excluida: "Excluiu mensagem do governo",
  nfse_emitir: "Emitiu nota", nfse_cancelar: "Cancelou nota", nfe_buscadas: "Buscou NF-e dos clientes",
  baixa_inter: "Deu baixa pelo Inter", inter_cancelada: "Cancelou boleto no Inter", saldo_inter: "Consultou o saldo no Inter",
  desconto_indicacao: "Desconto por indicação", lancamento_anual: "Lançamento anual da projeção", indices_bcb: "Atualizou índices do Banco Central",
  mensagem_zapflow: "Mensagem pelo ZapFlow", pedido_whatsapp_respondido: "Respondeu pedido do WhatsApp", pedido_whatsapp_descartado: "Descartou pedido do WhatsApp",
  nps: "Pesquisa de satisfação", orcamento: "Orçamento", proposta: "Proposta", servico_avulso: "Tabela de preços", contrato_assinatura: "Contrato",
  portal_publicado: "Publicou no Portal", portal_tirado: "Tirou do Portal", portal_link_trocado: "Trocou o link do Portal",
  config_alterada: "Alterou configurações", assinatura_config: "Configurou a assinatura eletrônica", config_site_baixada: "Baixou a configuração do site",
  segredo_webhook_baixado: "Baixou o segredo do webhook", atualizacao: "Atualização da Central",
  backup_config: "Configurou o backup", backup_feito: "Fez backup", backup_baixado: "Baixou backup", backup_testado: "Testou backup", backup_restauracao: "Restauração de backup",
  duas_etapas_desativada: "Desligou a verificação em duas etapas", senha_redefinida_local: "Senha redefinida no computador da Central",
};
export function rotuloEvento(e: string): string {
  return ROTULOS[e] ?? e;
}

/** Mais de um usuário ativo? Com uma pessoa só, as telas escondem responsável e "quem fez" (tudo é dela). */
export function temEquipe(db: import("node:sqlite").DatabaseSync): boolean {
  return (db.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE ativo = 1`).get() as { n: number }).n > 1;
}
