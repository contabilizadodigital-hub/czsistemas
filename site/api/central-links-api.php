<?php
// ══════════════════════════════════════════════════════════════════
//  central-links-api.php — API dos links públicos para a Central do Escritório
//  Arquivo NOVO e independente: não substitui nem depende do central.php do site.
//  Usa o mesmo token (CENTRAL_TOKEN do central-config.php) que a sincronização.
//
//     ?acao=links-publicar  (POST)  a Central publica o que o cliente pode ver (PDF do contrato; no Portal, os arquivos da página)
//     ?acao=links-remover   (POST)  tira links do ar
//     ?acao=links-respostas (GET)   a Central busca aceites, recusas, contratos assinados e notas
//     ?acao=links-confirmar (POST)  a Central confirma o que já gravou (as respostas saem daqui)
//     ?acao=ping            (GET)   a Central confere se o arquivo e o token estão certos
//
//  O cliente abre /api/link.php?t=TOKEN. Cria só as tabelas central_links e central_respostas.
// ══════════════════════════════════════════════════════════════════
ini_set('display_errors', 0);
require_once __DIR__ . '/config.php';
if (is_file(__DIR__ . '/central-config.php')) require_once __DIR__ . '/central-config.php';
require_once __DIR__ . '/central-links.php';
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function cla_json($dados, $status = 200) {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($dados, JSON_UNESCAPED_UNICODE);
    exit;
}

// Token: trim() dos dois lados (espaço ou quebra de linha no central-config.php não derruba)
$esperado = defined('CENTRAL_TOKEN') ? trim((string)CENTRAL_TOKEN) : '';
$h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
if ($h === '' && function_exists('getallheaders')) {
    foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
}
$recebido = stripos($h, 'Bearer ') === 0 ? trim(substr($h, 7)) : '';
if ($esperado === '') cla_json(['error' => 'central-config.php ausente ou sem CENTRAL_TOKEN'], 503);
if (!hash_equals($esperado, $recebido)) cla_json(['error' => 'Não autorizado'], 401);

$acao = (string)($_GET['acao'] ?? '');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($acao === 'ping') cla_json(['ok' => true, 'versao' => 2]);

$db = getDB();
$MY = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
cl_tabelas($db, $MY);

if ($acao === 'links-respostas' && $method === 'GET') {
    $out = [];
    foreach ($db->query("SELECT id, token, tipo, dados, arquivo, ip, criado FROM central_respostas ORDER BY id LIMIT 50")->fetchAll() as $r) {
        $out[] = ['id' => (int)$r['id'], 'token' => $r['token'], 'tipo' => $r['tipo'], 'dados' => json_decode((string)$r['dados'], true) ?: new stdClass(),
                  'arquivo' => $r['arquivo'] ?: null, 'ip' => $r['ip'], 'criado' => gmdate('Y-m-d\TH:i:s\Z', (int)$r['criado'])];
    }
    cla_json(['data' => $out]);
}
if (!in_array($acao, ['links-publicar', 'links-remover', 'links-confirmar'], true)) cla_json(['error' => 'Ação inválida'], 400);
if ($method !== 'POST') cla_json(['error' => 'Use POST'], 405);
$in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];

if ($acao === 'links-publicar') {
    $n = 0;
    foreach ((array)($in['itens'] ?? []) as $it) {
        $t = (string)($it['token'] ?? '');
        if (!cl_token_ok($t) || !in_array($it['tipo'] ?? '', ['proposta', 'nps', 'portal'], true)) continue;
        cl_gravar_link($db, $t, $it['tipo'], json_encode($it['dados'] ?? new stdClass(), JSON_UNESCAPED_UNICODE),
            array_key_exists('pdf', $it) ? ($it['pdf'] === null ? '' : (string)$it['pdf']) : null);
        if (isset($it['arquivos']) && is_array($it['arquivos'])) cl_gravar_arquivos($db, $t, $it['arquivos']);
        $n++;
    }
    cla_json(['ok' => true, 'publicados' => $n]);
}
if ($acao === 'links-remover') {
    $st = $db->prepare("DELETE FROM central_links WHERE token = ?");
    $sa = $db->prepare("DELETE FROM central_arquivos WHERE token = ?");
    foreach ((array)($in['tokens'] ?? []) as $t) if (cl_token_ok((string)$t)) { $st->execute([(string)$t]); $sa->execute([(string)$t]); }
    cla_json(['ok' => true]);
}
$st = $db->prepare("DELETE FROM central_respostas WHERE id = ?");
foreach ((array)($in['ids'] ?? []) as $id) $st->execute([(int)$id]);
cla_json(['ok' => true]);
