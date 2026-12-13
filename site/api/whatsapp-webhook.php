<?php
// ══════════════════════════════════════════════════════════════════
//  whatsapp-webhook.php — webhook da API oficial do WhatsApp (Meta) para o ZapFlow
//  Arquivo NOVO e independente: não substitui nem usa central.php, central-guard.php ou admin.html.
//
//  Para a Meta (endereço a cadastrar no app: https://SEUSITE/api/whatsapp-webhook.php):
//     GET  ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...   verificação do webhook
//     POST corpo JSON + X-Hub-Signature-256                             só guarda (corpo cru + assinatura)
//  Para o ZapFlow (Authorization: Bearer ZAPFLOW_FILA_TOKEN):
//     GET  ?acao=ping        confere arquivo e token
//     GET  ?acao=fila        até 50 webhooks guardados
//     POST ?acao=confirmar   {"ids":[...]} apaga os que o ZapFlow já tratou
//
//  O site NÃO tem o App Secret nem o token da Meta: quem confere a assinatura é o ZapFlow.
//  Cria só a tabela zapflow_webhook. Configuração: api/zapflow-config.php (baixado no ZapFlow).
// ══════════════════════════════════════════════════════════════════
ini_set('display_errors', 0);
require_once __DIR__ . '/config.php';
if (is_file(__DIR__ . '/zapflow-config.php')) require_once __DIR__ . '/zapflow-config.php';
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

const ZW_MAX_CORPO = 3145728;  // 3 MB por webhook
const ZW_MAX_FILA = 5000;      // evita encher o banco se o ZapFlow ficar dias desligado

function zw_json($dados, $status = 200) {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($dados, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function zw_db() {
    $db = getDB();
    $MY = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    $id = $MY ? 'INT NOT NULL AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    $txt = $MY ? 'LONGTEXT' : 'TEXT';
    $cs = $MY ? ' DEFAULT CHARSET=utf8mb4' : '';
    $db->exec("CREATE TABLE IF NOT EXISTS zapflow_webhook (id $id, corpo $txt NOT NULL, assinatura VARCHAR(100) NOT NULL, criado INT NOT NULL)$cs");
    return $db;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$acao = (string)($_GET['acao'] ?? '');

// ── Meta ──────────────────────────────────────────────────────────
if ($acao === '') {
    if ($method === 'GET') {
        // o PHP troca o ponto por sublinhado: hub.mode → hub_mode
        $verify = defined('ZAPFLOW_VERIFY_TOKEN') ? trim((string)ZAPFLOW_VERIFY_TOKEN) : '';
        $mode = (string)($_GET['hub_mode'] ?? '');
        $tok = (string)($_GET['hub_verify_token'] ?? '');
        if ($mode === 'subscribe' && $verify !== '' && hash_equals($verify, $tok)) {
            header('Content-Type: text/plain; charset=utf-8');
            echo (string)($_GET['hub_challenge'] ?? '');
            exit;
        }
        zw_json(['error' => 'Verificação recusada'], 403);
    }
    if ($method !== 'POST') zw_json(['error' => 'Use POST'], 405);
    $sig = (string)($_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '');
    if (!preg_match('/^sha256=[a-f0-9]{64}$/', $sig)) zw_json(['error' => 'Sem assinatura'], 401);
    $corpo = file_get_contents('php://input', false, null, 0, ZW_MAX_CORPO + 1);
    if ($corpo === false || $corpo === '') zw_json(['error' => 'Vazio'], 400);
    if (strlen($corpo) > ZW_MAX_CORPO) zw_json(['error' => 'Grande demais'], 413);
    $db = zw_db();
    if ((int)$db->query("SELECT COUNT(*) FROM zapflow_webhook")->fetchColumn() >= ZW_MAX_FILA) zw_json(['error' => 'Fila cheia'], 503);
    $db->prepare("INSERT INTO zapflow_webhook (corpo, assinatura, criado) VALUES (?, ?, ?)")->execute([$corpo, $sig, time()]);
    zw_json(['ok' => true]);
}

// ── ZapFlow ───────────────────────────────────────────────────────
$esperado = defined('ZAPFLOW_FILA_TOKEN') ? trim((string)ZAPFLOW_FILA_TOKEN) : '';
$h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
if ($h === '' && function_exists('getallheaders')) {
    foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
}
$recebido = stripos($h, 'Bearer ') === 0 ? trim(substr($h, 7)) : '';
if ($esperado === '') zw_json(['error' => 'zapflow-config.php ausente ou sem ZAPFLOW_FILA_TOKEN'], 503);
if (!hash_equals($esperado, $recebido)) zw_json(['error' => 'Não autorizado'], 401);

if ($acao === 'ping') zw_json(['ok' => true, 'versao' => 1]);
$db = zw_db();
if ($acao === 'fila' && $method === 'GET') {
    $out = [];
    foreach ($db->query("SELECT id, corpo, assinatura, criado FROM zapflow_webhook ORDER BY id LIMIT 50")->fetchAll() as $r) {
        $out[] = ['id' => (int)$r['id'], 'corpo' => (string)$r['corpo'], 'assinatura' => (string)$r['assinatura'], 'criado' => gmdate('Y-m-d\TH:i:s\Z', (int)$r['criado'])];
    }
    zw_json(['data' => $out]);
}
if ($acao === 'confirmar' && $method === 'POST') {
    $in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
    $st = $db->prepare("DELETE FROM zapflow_webhook WHERE id = ?");
    foreach (array_slice((array)($in['ids'] ?? []), 0, 200) as $id) $st->execute([(int)$id]);
    zw_json(['ok' => true]);
}
zw_json(['error' => 'Ação inválida'], 400);
