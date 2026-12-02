/**
 * Login unificado com a Central do Escritório.
 *
 * A Central gera um passe assinado (HMAC-SHA256 com SSO_SECRET), válido por 60s e de uso único:
 *   <base64url(JSON {aud, email, nome, exp, nonce, acao})>.<base64url(hmac)>
 *
 *   GET  /api/auth/sso?token=...&next=/      entra no ZapFlow (cria a conta na 1ª vez) e redireciona
 *   POST /api/auth/sso-logout  {token}        Central encerra as sessões do usuário (saída única)
 *
 * Variáveis: SSO_SECRET (igual ao da Central) e CENTRAL_URL (ex.: http://127.0.0.1:3000).
 * Sem SSO_SECRET, nada disso fica ativo e o ZapFlow funciona como antes.
 */
import crypto from 'node:crypto';
import { db, getSetting, setSetting, uid } from './db.mjs';

const AUD = 'zapflow';

db.exec(`
  CREATE TABLE IF NOT EXISTS auth_sso_nonces (
    nonce TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
`);

export function ssoAtivo() {
  return Boolean(process.env.SSO_SECRET);
}

/** Endereço da Central que gera o passe para o ZapFlow (usado pela tela de login). */
export function ssoUrlEntrada() {
  const base = String(process.env.CENTRAL_URL || '').replace(/\/+$/, '');
  return ssoAtivo() && base ? `${base}/sso/${AUD}` : null;
}

export function ssoUrlSaida() {
  const base = String(process.env.CENTRAL_URL || '').replace(/\/+$/, '');
  return ssoAtivo() && base ? `${base}/sair` : null;
}

/** Valida o passe. Retorna o conteúdo ou lança erro. Marca o nonce como usado. */
export function verificarPasse(token, acaoEsperada) {
  const segredo = String(process.env.SSO_SECRET || '');
  if (!segredo) throw new Error('Login unificado desativado');
  const [corpo, assinatura] = String(token || '').split('.');
  if (!corpo || !assinatura) throw new Error('Passe malformado');
  const esperada = crypto.createHmac('sha256', segredo).update(corpo).digest('base64url');
  const a = Buffer.from(assinatura);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('Assinatura inválida');
  let dados;
  try {
    dados = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Passe ilegível');
  }
  const agora = Math.floor(Date.now() / 1000);
  if (dados.aud !== AUD) throw new Error('Passe não é para este sistema');
  if ((dados.acao || 'entrar') !== acaoEsperada) throw new Error('Passe com ação errada');
  if (!Number.isFinite(dados.exp) || dados.exp < agora || dados.exp > agora + 300) throw new Error('Passe expirado');
  if (!dados.nonce || !dados.email) throw new Error('Passe incompleto');
  db.prepare('DELETE FROM auth_sso_nonces WHERE expires_at < ?').run(agora);
  try {
    db.prepare('INSERT INTO auth_sso_nonces (nonce, expires_at) VALUES (?, ?)').run(String(dados.nonce), dados.exp + 60);
  } catch {
    throw new Error('Passe já utilizado');
  }
  return dados;
}

function destinoSeguro(next) {
  const n = String(next || '/');
  return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '/';
}

export function registerCentralSsoRoutes(app, { createSession, setSessionCookie, logAudit, hashPassword, rateLimiter }) {
  app.get('/api/auth/sso', rateLimiter, (req, res) => {
    let dados;
    try {
      dados = verificarPasse(req.query.token, 'entrar');
    } catch (e) {
      logAudit('sso_fail', req, null, e.message);
      const volta = ssoUrlEntrada();
      res.status(401).type('html').send(
        `<!doctype html><meta charset="utf-8"><title>Login unificado</title>
         <body style="font-family:system-ui;padding:40px;max-width:520px;margin:auto">
         <h2>Não foi possível entrar pela Central</h2><p>${String(e.message).replace(/[<>&]/g, '')}.</p>
         ${volta ? `<p><a href="${volta}">Tentar de novo pela Central</a></p>` : ''}
         <p><a href="/?local=1">Entrar com a senha do ZapFlow</a></p></body>`
      );
      return;
    }
    const email = String(dados.email).trim().toLowerCase().slice(0, 160);
    const nome = String(dados.nome || 'Administrador').trim().slice(0, 120);
    const role = dados.papel === 'admin' ? 'admin' : 'operador';
    let user = db.prepare('SELECT * FROM auth_users WHERE email = ?').get(email);
    if (user && (user.name !== nome || user.role !== role)) {
      // a Central é a fonte da verdade de nome e papel
      db.prepare('UPDATE auth_users SET name = ?, role = ?, updated_at = ? WHERE id = ?').run(nome, role, new Date().toISOString(), user.id);
    }
    if (!user) {
      const now = new Date().toISOString();
      const id = uid('usr');
      // senha aleatória: esta conta entra pela Central (pode definir senha depois em Configurações)
      db.prepare(
        'INSERT INTO auth_users (id, name, email, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, nome, email, role, hashPassword(crypto.randomBytes(24).toString('hex')), now, now);
      const sysCfg = getSetting('system_config', {}) || {};
      if (!sysCfg.operatorName) setSetting('system_config', { ...sysCfg, operatorName: nome, operatorEmail: email });
      user = db.prepare('SELECT * FROM auth_users WHERE id = ?').get(id);
      logAudit('sso_user_created', req, email, 'Conta criada pelo login unificado da Central');
    }
    setSessionCookie(req, res, createSession(user.id, req));
    logAudit('sso_login_ok', req, email, 'Login pela Central do Escritório');
    res.redirect(302, destinoSeguro(req.query.next));
  });

  app.post('/api/auth/sso-logout', rateLimiter, (req, res) => {
    try {
      const dados = verificarPasse(req.body?.token, 'sair');
      const user = db.prepare('SELECT id FROM auth_users WHERE email = ?').get(String(dados.email).toLowerCase());
      if (user) db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
      logAudit('sso_logout', req, dados.email, 'Saída pela Central do Escritório');
      res.json({ ok: true });
    } catch (e) {
      logAudit('sso_logout_fail', req, null, e.message);
      res.status(401).json({ error: e.message });
    }
  });
}
