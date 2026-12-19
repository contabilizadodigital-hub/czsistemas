// Origem aceita com login no ZapFlow: rode com  ZAPFLOW_DATA_DIR=$(mktemp -d) node scripts/test-cors.mjs
import assert from 'node:assert/strict';
const { isAllowedOrigin } = await import('../server/auth-security.mjs');
const req = (host) => ({ headers: { host }, secure: false });
assert.equal(isAllowedOrigin('http://127.0.0.1:4180', req('127.0.0.1:4180')), true);   // mesma origem
assert.equal(isAllowedOrigin('http://localhost:4180', req('127.0.0.1:4180')), true);   // mesmo computador, mesma porta
assert.equal(isAllowedOrigin('http://localhost:5175', req('localhost:5175')), true);   // Vite (proxy mantém o host)
assert.equal(isAllowedOrigin('http://localhost:3999', req('127.0.0.1:4180')), false);  // outro programa
assert.equal(isAllowedOrigin('http://192.168.0.50', req('127.0.0.1:4180')), false);    // outro aparelho da rede
assert.equal(isAllowedOrigin('http://192.168.0.10:4180', req('192.168.0.10:4180')), true); // acesso pela rede ao próprio ZapFlow
assert.equal(isAllowedOrigin('https://evil.example', req('127.0.0.1:4180')), false);
process.env.APP_URL = 'https://zap.escritorio.com.br';
assert.equal(isAllowedOrigin('https://zap.escritorio.com.br', req('127.0.0.1:4180')), true);
console.log('ok: origens');
