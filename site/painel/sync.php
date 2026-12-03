<?php
// =====================================================================
//  SINCRONIZACAO AUTOMATICA - rode pelo Cron do cPanel 1x por dia:
//    php /home/SEUUSUARIO/public_html/painel/sync.php
//  ou por URL:  https://seusite/painel/sync.php?token=SEU_CRON_TOKEN
// =====================================================================
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/windsor.php';
require __DIR__ . '/lib/financeiro.php';
require __DIR__ . '/lib/metricas.php';
require __DIR__ . '/lib/resumo.php';
require __DIR__ . '/lib/tendencias.php';
require __DIR__ . '/lib/projecao.php';
require __DIR__ . '/lib/diagnostico.php';

$cli = PHP_SAPI === 'cli';
if (!$cli) {
    $tok = (string)cfg('cron_token');
    $manual = false;
    iniciar_sessao();
    if (!empty($_SESSION['ok']) && $_SERVER['REQUEST_METHOD'] === 'POST') { csrf_ok(); $manual = true; }
    if (!$manual && (strlen($tok) < 16 || !hash_equals($tok, (string)($_GET['token'] ?? '')))) { http_response_code(403); exit('token inválido'); }
    header('Content-Type: text/plain; charset=utf-8');
}
@set_time_limit(900);
$so = $cli ? ($argv[1] ?? null) : ($_GET['fonte'] ?? null);

$fontes = require __DIR__ . '/lib/fontes.php';
foreach ($fontes as $chave => $f) {
    if ($so && $so !== $chave) continue;
    $t = microtime(true);
    try {
        $n = sincronizar_fonte($chave, $f);
        q('INSERT INTO pc_sync_log (quando, fonte, ok, linhas, mensagem) VALUES (NOW(),?,1,?,?)',
            [$chave, $n, sprintf('%.1fs', microtime(true) - $t)]);
        echo "[ok]   $chave: $n valores\n";
    } catch (Throwable $e) {
        if (db()->inTransaction()) db()->rollBack();
        q('INSERT INTO pc_sync_log (quando, fonte, ok, linhas, mensagem) VALUES (NOW(),?,0,0,?)', [$chave, mb_substr($e->getMessage(), 0, 1000)]);
        echo "[erro] $chave: " . $e->getMessage() . "\n";
    }
}

try { echo '[ok]   tendências: ' . sincronizar_tendencias() . "\n"; } catch (Throwable $e) { echo '[erro] tendências: ' . $e->getMessage() . "\n"; }

$n = gerar_recorrencias();
if ((int)date('d') >= 20) $n += gerar_recorrencias(date('Y-m', strtotime('first day of next month')));
echo "[ok]   honorários recorrentes criados: $n\n";

q('DELETE FROM pc_sync_log WHERE quando < DATE_SUB(NOW(), INTERVAL 60 DAY)');

// resumo semanal (segunda-feira, uma vez)
if (cfg('email_resumo') && date('N') === '1' && kv_get('ultimo_resumo') !== date('Y-m-d')) {
    $ok = enviar_resumo();
    kv_set('ultimo_resumo', date('Y-m-d'));
    echo $ok ? "[ok]   resumo semanal enviado\n" : "[erro] falha ao enviar resumo\n";
}

if (!$cli && !empty($manual)) { flash('Sincronização concluída.'); header('Location: status.php'); }
