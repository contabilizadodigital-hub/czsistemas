<?php
// ══════════════════════════════════════════════════════════════════
//  central.php — ligação do site com a Central do Escritório
//
//  1) Financeiro para a Central (somente leitura, com token):
//     ?sistema=portal&recurso=clientes|assinaturas|faturas|despesas|visitas
//        clientes do escritório, honorários (mensalidades) e despesas do escritório
//     ?sistema=minhas-financas&recurso=clientes|assinaturas|faturas
//        assinantes e cobranças do Minhas Finanças
//        (NUNCA lê fin_dados: os números pessoais continuam criptografados e fora daqui)
//
//  2) Login unificado no Painel administrativo:
//     ?acao=sso&token=...&next=/admin     entra no admin já logado (passe da Central)
//     ?acao=sso-logout  (POST)             a Central encerra o admin dessa pessoa
//     ?acao=sair        (POST)             usado pelo botão Sair do admin (saída única)
//     ?acao=config                         diz ao admin.html se o login pela Central está ligado
//
//  Configuração em central-config.php (baixe pronto na Central: Integrações → Portal).
//  Não altera nenhuma tabela existente; cria só central_sso_nonces e central_sso_saidas.
// ══════════════════════════════════════════════════════════════════
ini_set('display_errors', 0);
require_once __DIR__ . '/config.php';
if (is_file(__DIR__ . '/central-config.php')) require_once __DIR__ . '/central-config.php';
date_default_timezone_set('America/Sao_Paulo');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

$db = getDB();
$MY = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

function cc_const($n) { return defined($n) ? (string)constant($n) : ''; }
function cc_json($dados, $status = 200) {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($dados, JSON_UNESCAPED_UNICODE);
    exit;
}
function cc_tabelas($db, $MY) {
    $cs = $MY ? ' DEFAULT CHARSET=utf8mb4' : '';
    $db->exec("CREATE TABLE IF NOT EXISTS central_sso_nonces (nonce VARCHAR(64) NOT NULL PRIMARY KEY, expira INT NOT NULL)$cs");
    $db->exec("CREATE TABLE IF NOT EXISTS central_sso_saidas (email VARCHAR(160) NOT NULL PRIMARY KEY, em INT NOT NULL)$cs");
}

// ══════════════ 1. FINANCEIRO PARA A CENTRAL ══════════════
if (isset($_GET['recurso'])) {
    $esperado = trim(cc_const('CENTRAL_TOKEN'));
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($h === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
    }
    $recebido = stripos($h, 'Bearer ') === 0 ? trim(substr($h, 7)) : '';
    if ($esperado === '' || !hash_equals($esperado, $recebido)) cc_json(['error' => 'Não autorizado'], 401);

    $sistema = $_GET['sistema'] ?? 'portal';
    $recurso = $_GET['recurso'];
    $dia = function ($v) { return $v ? substr((string)$v, 0, 10) : null; };
    $centavos = function ($v) { return (int)round(((float)$v) * 100); };
    // Status do site → status da Central. Nome que não estiver aqui vai como "sem_informacao" (nunca vira "paga").
    $statusFat = function ($v) {
        $m = ['pago' => 'paga', 'paga' => 'paga', 'pendente' => 'pendente', 'atrasado' => 'pendente', 'atrasada' => 'pendente',
              'cancelado' => 'cancelada', 'cancelada' => 'cancelada', 'estornado' => 'estornada', 'estornada' => 'estornada',
              'dispensado' => 'dispensada', 'dispensada' => 'dispensada'];
        return $m[strtolower(trim((string)$v))] ?? 'sem_informacao';
    };

    if ($sistema === 'portal') {
        if ($recurso === 'clientes') {
            // regime: ficha tributária (tributacao.regime) ou a coluna regime (sn/mei/lp/lr), se existirem
            $temRegime = true; try { $db->query("SELECT regime FROM usuarios LIMIT 1"); } catch (Exception $e) { $temRegime = false; }
            $temTrib = true; try { $db->query("SELECT tributacao FROM usuarios LIMIT 1"); } catch (Exception $e) { $temTrib = false; }
            $cols = "id, nome, empresa, cnpj, email, telefone, status" . ($temRegime ? ", regime" : "") . ($temTrib ? ", tributacao" : "");
            $out = [];
            foreach ($db->query("SELECT $cols FROM usuarios")->fetchAll() as $u) {
                $tj = $temTrib ? json_decode((string)$u['tributacao'], true) : null;
                $reg = strtolower((string)((is_array($tj) && !empty($tj['regime'])) ? $tj['regime'] : ($u['regime'] ?? '')));
                $out[] = ['id' => (string)$u['id'], 'nome' => $u['empresa'] ?: $u['nome'], 'documento' => $u['cnpj'] ?: null,
                          'email' => $u['email'] ?: null, 'telefone' => $u['telefone'] ?: null, 'ativo' => $u['status'] === 'ativo',
                          'regime' => in_array($reg, ['mei', 'sn', 'lp', 'lr'], true) ? $reg : null];
            }
            cc_json(['data' => $out]);
        }
        if ($recurso === 'assinaturas') {
            // O site não tem um "plano": o honorário é a mensalidade. Cada cliente com mensalidade vira uma
            // assinatura mensal com o valor e o dia de vencimento da mensalidade mais recente.
            $us = [];
            foreach ($db->query("SELECT id, status FROM usuarios")->fetchAll() as $u) $us[(int)$u['id']] = $u['status'];
            $ult = []; $prim = [];
            foreach ($db->query("SELECT usuario_id, competencia, valor, vencimento FROM mensalidades ORDER BY competencia")->fetchAll() as $m) {
                $uid = (int)$m['usuario_id'];
                if (!isset($prim[$uid])) $prim[$uid] = $m['competencia'];
                $ult[$uid] = $m;
            }
            $out = [];
            foreach ($ult as $uid => $m) {
                $st = $us[$uid] ?? 'bloqueado';
                $out[] = ['id' => 'h' . $uid, 'cliente_id' => (string)$uid, 'plano' => 'Honorários contábeis',
                          'valor_centavos' => $centavos($m['valor']), 'ciclo' => 'mensal',
                          'dia_vencimento' => $m['vencimento'] ? (int)substr($m['vencimento'], 8, 2) : 10,
                          'inicio' => substr($prim[$uid], 0, 7) . '-01',
                          'status' => $st === 'ativo' ? 'ativa' : ($st === 'bloqueado' ? 'cancelada' : 'suspensa')];
            }
            cc_json(['data' => $out]);
        }
        if ($recurso === 'faturas') {
            $pagoEm = [];   // data do pagamento registrada pelo cobrancas.php (quando houver)
            try { foreach ($db->query("SELECT mensalidade_id, MAX(criado_em) AS em FROM cobranca_eventos WHERE tipo = 'pago' GROUP BY mensalidade_id")->fetchAll() as $e)
                    $pagoEm[(int)$e['mensalidade_id']] = $e['em']; } catch (Exception $e) {}
            $out = [];
            foreach ($db->query("SELECT * FROM mensalidades")->fetchAll() as $m) {
                $comp = substr($m['competencia'], 0, 7);
                $venc = $m['vencimento'] ?: $comp . '-10';
                $st = $statusFat($m['status'] ?? null);
                // data real: coluna pago_em (se existir) ou a baixa do cobrancas.php. Sem registro, vai sem data (não inventa).
                $quando = !empty($m['pago_em']) ? $m['pago_em'] : ($pagoEm[(int)$m['id']] ?? null);
                $out[] = ['id' => 'm' . $m['id'], 'cliente_id' => (string)$m['usuario_id'], 'assinatura_id' => 'h' . $m['usuario_id'],
                          'descricao' => 'Honorários ' . substr($comp, 5, 2) . '/' . substr($comp, 0, 4), 'competencia' => $comp,
                          'valor_centavos' => $centavos($m['valor']), 'vencimento' => $dia($venc),
                          'status' => $st, 'pago_em' => $st === 'paga' ? $dia($quando) : null];
            }
            cc_json(['data' => $out]);
        }
        if ($recurso === 'despesas') {
            $cat = ['software' => 'Licenças e software', 'infraestrutura' => 'Infraestrutura', 'pessoal' => 'Pessoal',
                    'marketing' => 'Marketing', 'impostos' => 'Impostos', 'outros' => 'Outros'];
            $out = [];
            foreach ($db->query("SELECT * FROM despesas_escritorio")->fetchAll() as $d) {
                $comp = substr($d['competencia'], 0, 7);
                // Mês passado não quer dizer paga. Só vai "paga" com registro de pagamento (coluna pago_em ou status, se existir);
                // sem registro vai "sem_informacao" e quem decide é a Central (até o mês atual: paga, sem data).
                $st = !empty($d['pago_em']) ? 'paga' : (isset($d['status']) ? $statusFat($d['status']) : 'sem_informacao');
                if ($st === 'pendente') $st = 'a_pagar';
                $out[] = ['id' => 'd' . $d['id'], 'descricao' => $d['nome'], 'categoria' => $cat[$d['categoria']] ?? 'Outros',
                          'fornecedor' => null, 'competencia' => $comp, 'valor_centavos' => $centavos($d['valor']),
                          'vencimento' => !empty($d['vencimento']) ? $dia($d['vencimento']) : $comp . '-01',
                          // baixa_registrada: diz à Central que o pagamento veio de um registro do site, não de suposição
                          'status' => $st, 'pago_em' => $st === 'paga' && !empty($d['pago_em']) ? $dia($d['pago_em']) : null,
                          'baixa_registrada' => $st === 'paga'];
            }
            cc_json(['data' => $out]);
        }
        if ($recurso === 'visitas') {
            // Contador do proprio site (tabela site_visitas, gravada pelo site.php). So totais: nada que identifique o visitante.
            // Mesmas contas da tela de visitas do admin: views = paginas vistas; entradas = chegadas de fora do site.
            $okDia = function ($v) { return is_string($v) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $p) && checkdate((int)$p[2], (int)$p[3], (int)$p[1]); };
            $de = $_GET['de'] ?? date('Y-m-d', strtotime('-29 days'));
            $ate = $_GET['ate'] ?? date('Y-m-d');
            if (!$okDia($de) || !$okDia($ate) || $de > $ate) cc_json(['error' => 'Período inválido: use de e ate em AAAA-MM-DD'], 400);
            if ((strtotime($ate) - strtotime($de)) / 86400 > 400) cc_json(['error' => 'Período máximo de 400 dias'], 400);
            try { $desde = $db->query("SELECT MIN(dia) FROM site_visitas")->fetchColumn(); }
            catch (Exception $e) { cc_json(['error' => 'Contador de visitas não encontrado no site'], 404); }
            $soma = function ($ev, $nome) { return "SUM(CASE WHEN evento='$ev' THEN 1 ELSE 0 END) AS $nome"; };
            $cols = $soma('view', 'views') . ", SUM(CASE WHEN evento='view' AND origem<>'interno' THEN 1 ELSE 0 END) AS entradas, "
                  . $soma('whatsapp', 'whatsapp') . ', ' . $soma('telefone', 'telefone') . ', ' . $soma('contratar', 'contratar') . ', ' . $soma('calculadora', 'calculadora');
            $lista = function ($sql, $textos) use ($db, $de, $ate) {
                $s = $db->prepare($sql); $s->execute([$de, $ate]); $out = [];
                foreach ($s->fetchAll(PDO::FETCH_ASSOC) as $r) {
                    foreach ($r as $k => $v) $r[$k] = in_array($k, $textos, true) ? (string)$v : (int)$v;
                    $out[] = $r;
                }
                return $out;
            };
            cc_json(['data' => [
                'de' => $de, 'ate' => $ate, 'desde' => $dia($desde),
                'por_dia' => $lista("SELECT dia, $cols FROM site_visitas WHERE dia BETWEEN ? AND ? GROUP BY dia ORDER BY dia", ['dia']),
                'paginas' => $lista("SELECT path AS pagina, $cols FROM site_visitas WHERE dia BETWEEN ? AND ? GROUP BY path ORDER BY views DESC, path LIMIT 20", ['pagina']),
                'origens' => $lista("SELECT origem, COUNT(*) AS n FROM site_visitas WHERE dia BETWEEN ? AND ? AND evento='view' AND origem<>'interno' GROUP BY origem ORDER BY n DESC, origem LIMIT 20", ['origem']),
                'botoes' => $lista("SELECT alvo AS botao, path AS pagina, COUNT(*) AS n FROM site_visitas WHERE dia BETWEEN ? AND ? AND evento='whatsapp' GROUP BY alvo, path ORDER BY n DESC, alvo LIMIT 20", ['botao', 'pagina']),
            ]]);
        }
    }

    if ($sistema === 'minhas-financas') {
        // Só cadastro e cobrança. fin_dados (finanças pessoais criptografadas) nunca é lido aqui.
        $nomesCli = []; $docsCli = [];
        try { foreach ($db->query("SELECT id, nome, empresa, cnpj FROM usuarios")->fetchAll() as $c) {
            $nomesCli[(int)$c['id']] = $c['empresa'] ?: $c['nome']; $docsCli[(int)$c['id']] = $c['cnpj'] ?: null; } } catch (Exception $e) {}
        $usuarios = $db->query("SELECT id, email, nome, origem, cliente_id, status, plano, criado FROM fin_usuarios")->fetchAll();
        if ($recurso === 'clientes') {
            $out = [];
            foreach ($usuarios as $u) {
                $cli = $u['origem'] === 'cliente' ? (int)$u['cliente_id'] : 0;
                $out[] = ['id' => (string)$u['id'], 'nome' => ($u['nome'] ?: ($nomesCli[$cli] ?? '')) ?: ($u['email'] ?: 'Usuário #' . $u['id']),
                          'email' => $u['email'] ?: null, 'documento' => $cli ? ($docsCli[$cli] ?? null) : null, 'ativo' => $u['status'] === 'ativo'];
            }
            cc_json(['data' => $out]);
        }
        if ($recurso === 'assinaturas') {
            $ult = [];
            foreach ($db->query("SELECT usuario_id, valor, vencimento FROM fin_cobrancas ORDER BY competencia")->fetchAll() as $c) $ult[(int)$c['usuario_id']] = $c;
            $valorPadrao = defined('FIN_VALOR') ? (float)FIN_VALOR : 100;
            $out = [];
            foreach ($usuarios as $u) {
                if ($u['plano'] !== 'mensal') continue;   // cortesia e clientes do escritório não pagam
                $c = $ult[(int)$u['id']] ?? null;
                $out[] = ['id' => 'a' . $u['id'], 'cliente_id' => (string)$u['id'], 'plano' => 'Minhas Finanças mensal',
                          'valor_centavos' => $centavos($c ? $c['valor'] : $valorPadrao), 'ciclo' => 'mensal',
                          'dia_vencimento' => $c ? (int)substr($c['vencimento'], 8, 2) : 10, 'inicio' => substr($u['criado'], 0, 10),
                          'status' => $u['status'] === 'ativo' ? 'ativa' : ($u['status'] === 'bloqueado' ? 'cancelada' : 'suspensa')];
            }
            cc_json(['data' => $out]);
        }
        if ($recurso === 'faturas') {
            $mensal = [];
            foreach ($usuarios as $u) if ($u['plano'] === 'mensal') $mensal[(int)$u['id']] = true;
            $out = [];
            foreach ($db->query("SELECT id, usuario_id, competencia, valor, vencimento, status, pago_em FROM fin_cobrancas")->fetchAll() as $c)
                $out[] = ['id' => 'c' . $c['id'], 'cliente_id' => (string)$c['usuario_id'],
                          'assinatura_id' => isset($mensal[(int)$c['usuario_id']]) ? 'a' . $c['usuario_id'] : null,
                          'descricao' => 'Minhas Finanças ' . substr($c['competencia'], 5, 2) . '/' . substr($c['competencia'], 0, 4),
                          'competencia' => substr($c['competencia'], 0, 7), 'valor_centavos' => $centavos($c['valor']),
                          'vencimento' => $dia($c['vencimento']), 'status' => $statusFat($c['status']),
                          'pago_em' => $statusFat($c['status']) === 'paga' ? $dia($c['pago_em']) : null];
            cc_json(['data' => $out]);
        }
    }
    cc_json(['error' => 'Recurso não disponível'], 404);
}

// ══════════════ 2. LOGIN UNIFICADO ══════════════
$acao = preg_replace('/[^a-z\-]/', '', (string)($_GET['acao'] ?? ''));

/** Confere o passe da Central: assinatura HMAC, destino "portal", validade e uso único. */
function cc_passe($db, $token, $acaoEsperada) {
    $segredo = cc_const('CENTRAL_SSO_SECRET');
    if ($segredo === '') throw new Exception('Login unificado não configurado');
    $p = explode('.', (string)$token);
    if (count($p) !== 2) throw new Exception('Passe malformado');
    [$corpo, $sig] = $p;
    $esperada = rtrim(strtr(base64_encode(hash_hmac('sha256', $corpo, $segredo, true)), '+/', '-_'), '=');
    if (!hash_equals($esperada, $sig)) throw new Exception('Assinatura inválida');
    $d = json_decode(base64_decode(strtr($corpo, '-_', '+/')), true);
    if (!is_array($d)) throw new Exception('Passe ilegível');
    $agora = time();
    if (($d['aud'] ?? '') !== 'portal') throw new Exception('Passe não é para este sistema');
    if (($d['acao'] ?? 'entrar') !== $acaoEsperada) throw new Exception('Passe com ação errada');
    if (!is_numeric($d['exp'] ?? null) || $d['exp'] < $agora || $d['exp'] > $agora + 300) throw new Exception('Passe expirado');
    if (empty($d['nonce']) || empty($d['email'])) throw new Exception('Passe incompleto');
    $db->prepare("DELETE FROM central_sso_nonces WHERE expira < ?")->execute([$agora]);
    try { $db->prepare("INSERT INTO central_sso_nonces (nonce, expira) VALUES (?, ?)")->execute([substr((string)$d['nonce'], 0, 64), (int)$d['exp'] + 60]); }
    catch (Exception $e) { throw new Exception('Passe já utilizado'); }
    return $d;
}
function cc_audit($db, $quem, $acao, $desc) {
    try { $db->prepare("INSERT INTO audit_log (admin_user, acao, descricao, ip) VALUES (?,?,?,?)")
             ->execute([mb_substr($quem, 0, 100), $acao, mb_substr($desc, 0, 500), substr($_SERVER['REMOTE_ADDR'] ?? '', 0, 45)]); } catch (Exception $e) {}
}
function cc_central_url() { return rtrim(cc_const('CENTRAL_URL'), '/'); }

if ($acao === 'config') {
    $u = cc_central_url();
    cc_json(['ok' => true, 'entrar' => ($u && cc_const('CENTRAL_SSO_SECRET')) ? $u . '/sso/portal?next=%2Fadmin' : null]);
}

if ($acao === 'sso' && $method === 'GET') {
    cc_tabelas($db, $MY);
    try { $d = cc_passe($db, $_GET['token'] ?? '', 'entrar'); }
    catch (Exception $e) {
        cc_audit($db, 'central', 'sso-falhou', $e->getMessage());
        http_response_code(401); header('Content-Type: text/html; charset=utf-8');
        $u = cc_central_url();
        exit('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;padding:32px;max-width:520px;margin:auto">'
            . '<h2>Não foi possível entrar pela Central</h2><p>' . htmlspecialchars($e->getMessage()) . '.</p>'
            . ($u ? '<p><a href="' . htmlspecialchars($u) . '/sso/portal?next=%2Fadmin">Tentar de novo pela Central</a></p>' : '')
            . '<p><a href="/admin">Entrar com usuário e senha do painel</a></p></body>');
    }
    if (function_exists('startSession')) startSession(); elseif (session_status() !== PHP_SESSION_ACTIVE) @session_start();   // mesma sessão (mesmo nome) do admin
    session_regenerate_id(true);
    $nome = mb_substr(trim((string)($d['nome'] ?? 'Central')), 0, 60);
    $_SESSION['is_admin'] = true;
    $_SESSION['admin'] = true;
    $_SESSION['admin_user'] = $nome;
    $_SESSION['admin_desde'] = time();
    $_SESSION['central_sso'] = true;
    $_SESSION['central_email'] = strtolower((string)$d['email']);
    cc_audit($db, $nome, 'sso-central', 'Entrou pela Central do Escritório (' . $_SESSION['central_email'] . ', ' . ($d['papel'] ?? '') . ')');
    $next = (string)($_GET['next'] ?? '/admin');
    if ($next === '/' || $next[0] !== '/' || str_starts_with($next, '//') || str_starts_with($next, '/\\')) $next = '/admin';
    header('Location: ' . $next, true, 302);
    exit;
}

if ($acao === 'sso-logout' && $method === 'POST') {
    cc_tabelas($db, $MY);
    $in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
    try { $d = cc_passe($db, $in['token'] ?? '', 'sair'); }
    catch (Exception $e) { cc_json(['error' => $e->getMessage()], 401); }
    // Sessões do PHP ficam em arquivos: registra a saída e o central-guard.php derruba a sessão no próximo acesso
    $email = strtolower((string)$d['email']);
    $db->prepare("DELETE FROM central_sso_saidas WHERE email = ?")->execute([$email]);
    $db->prepare("INSERT INTO central_sso_saidas (email, em) VALUES (?, ?)")->execute([$email, time()]);
    cc_audit($db, (string)($d['nome'] ?? $email), 'sso-saida', 'Saiu pela Central do Escritório');
    cc_json(['ok' => true]);
}

if ($acao === 'sair' && $method === 'POST') {
    // Chamado pelo Sair do admin ANTES do logout normal: se a sessão veio da Central, devolve o endereço da saída única
    if (function_exists('startSession')) startSession(); elseif (session_status() !== PHP_SESSION_ACTIVE) @session_start();   // mesma sessão (mesmo nome) do admin
    $veioDaCentral = !empty($_SESSION['central_sso']);
    $u = cc_central_url();
    cc_json(['ok' => true, 'sair' => ($veioDaCentral && $u) ? $u . '/sair' : null]);
}

cc_json(['error' => 'Ação inválida'], 400);
