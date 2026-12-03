<?php
// =====================================================================
//  PONTE COM A CENTRAL DO ESCRITÓRIO (somente leitura)
//  A Central lê daqui os números de crescimento (redes, site, Google,
//  WhatsApp, anúncios), o diagnóstico e as tendências:
//     GET /painel/central.php?p=30d      (7d | 30d | 90d | mes | mes_ant)
//     Authorization: Bearer <CENTRAL_TOKEN>   (o mesmo do api/central-config.php)
//  O financeiro do painel (pc_lancamentos) NÃO vai: a Central tem o dela.
//  Não grava nada e nunca devolve a chave do Windsor ou senhas.
// =====================================================================
declare(strict_types=1);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function pc_json($d, int $st = 200): void
{
    http_response_code($st);
    echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
    exit;
}

// ---- autenticação: o mesmo token que a Central usa no api/central.php ----
$cfgCentral = __DIR__ . '/../api/central-config.php';
if (is_file($cfgCentral)) require_once $cfgCentral;
$esperado = defined('CENTRAL_TOKEN') ? (string)CENTRAL_TOKEN : '';
$h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
if ($h === '' && function_exists('getallheaders')) foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
$recebido = stripos($h, 'Bearer ') === 0 ? trim(substr($h, 7)) : '';
if (strlen($esperado) < 16 || !hash_equals($esperado, $recebido)) pc_json(['error' => 'Não autorizado'], 401);

if (!is_file(__DIR__ . '/config.php')) pc_json(['error' => 'O painel ainda não foi configurado (falta painel/config.php).'], 503);

require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/metricas.php';
require __DIR__ . '/lib/projecao.php';
require __DIR__ . '/lib/tendencias.php';
require __DIR__ . '/lib/diagnostico.php';

try {
    $per = periodo((string)($_GET['p'] ?? '30d'));
    $deH = $per['de'] . ' 00:00:00'; $ateH = $per['ate'] . ' 23:59:59';

    // números do período (sem as chaves do financeiro do painel)
    $tirar = ['receita', 'despesa', 'lucro', 'margem'];
    $a = numeros($per['de'], $per['ate']);
    $b = numeros($per['de_ant'], $per['ate_ant']);
    $limpo = fn(array $x) => array_diff_key($x, array_flip($tirar));

    // alertas por regra, sem os do financeiro do painel
    $insights = [];
    foreach (insights($a, $b, $per) as [$tipo, $txt]) {
        if (preg_match('/^(Receita|Despesas):|honorário|As despesas passaram/u', $txt)) continue;
        $insights[] = ['tipo' => $tipo, 'texto' => $txt];
    }

    // séries diárias
    $sess = serie('site', 'sessoes', $per['de'], $per['ate']);
    $wa = array_fill_keys(array_keys($sess), 0);
    foreach (q('SELECT DATE(quando) d, COUNT(*) n FROM pc_wa_cliques WHERE quando BETWEEN ? AND ? GROUP BY d', [$deH, $ateH]) as $l)
        if (isset($wa[$l['d']])) $wa[$l['d']] = (int)$l['n'];
    $series = ['dias' => array_keys($sess), 'sessoes' => array_values($sess), 'wa' => array_values($wa),
        'seg_ig' => array_values(serie('instagram', 'seguidores_novos', $per['de'], $per['ate'])),
        'seg_tt' => array_values(serie('tiktok', 'seguidores_novos', $per['de'], $per['ate']))];

    $posts = array_map(fn($p) => [
        'fonte' => $p['fonte'], 'data' => $p['data'], 'tipo' => $p['tipo'],
        'legenda' => mb_strimwidth(trim((string)$p['legenda']), 0, 160, '…'), 'link' => $p['link'],
        'views' => (int)$p['views'], 'alcance' => (int)$p['alcance'], 'curtidas' => (int)$p['curtidas'],
        'comentarios' => (int)$p['comentarios'], 'compartilhamentos' => (int)$p['compartilhamentos'], 'salvos' => (int)$p['salvos'],
    ], q('SELECT *, (curtidas+comentarios+compartilhamentos+salvos) eng FROM pc_posts WHERE data BETWEEN ? AND ?
          ORDER BY eng DESC, views DESC LIMIT 8', [$deH, $ateH])->fetchAll());

    $waOrig = array_map(fn($x) => ['origem' => $x['origem'], 'cliques' => (int)$x['n']],
        q('SELECT origem, COUNT(*) n FROM pc_wa_cliques WHERE quando BETWEEN ? AND ? GROUP BY origem ORDER BY n DESC LIMIT 10', [$deH, $ateH])->fetchAll());
    $siteOrig = array_map(fn($x) => ['origem' => $x['dimensao'], 'visitas' => (float)$x['v']], top_dimensao('site', 'sessoes_origem', $per['de'], $per['ate']));
    $termos = array_map(fn($x) => ['termo' => $x['dimensao'], 'cliques' => (float)$x['c'], 'impressoes' => (float)$x['i']],
        q("SELECT dimensao, SUM(CASE WHEN metrica='cliques_termo' THEN valor END) c, SUM(CASE WHEN metrica='impressoes_termo' THEN valor END) i
           FROM pc_metricas WHERE fonte='busca' AND metrica IN ('cliques_termo','impressoes_termo') AND data BETWEEN ? AND ?
           AND dimensao<>'' GROUP BY dimensao ORDER BY c DESC, i DESC LIMIT 10", [$per['de'], $per['ate']])->fetchAll());

    // diagnóstico por área (o Financeiro quem faz é a Central, com os dados dela)
    $diag = [];
    foreach (diagnostico() as $area => $itens) {
        if ($area === 'Financeiro') continue;
        $diag[] = ['area' => $area, 'nota' => nota_area($itens), 'itens' => array_map(fn($i) => [
            'nome' => $i['nome'], 'status' => $i['st'], 'valor' => strip_tags((string)$i['valor']),
            'porque' => $i['porque'], 'acao' => $i['acao']], $itens)];
    }

    $br = q("SELECT termo, extra FROM pc_tendencias WHERE tipo='brasil' ORDER BY coletado_em DESC, id LIMIT 40")->fetchAll();
    $br = array_map(fn($x) => ['termo' => $x['termo']] + array_intersect_key(json_decode((string)$x['extra'], true) ?: [], array_flip(['trafego', 'noticia', 'url', 'nicho'])), $br);
    usort($br, fn($x, $y) => ($y['nicho'] ?? false) <=> ($x['nicho'] ?? false));

    $fontesCfg = require __DIR__ . '/lib/fontes.php';
    $fontes = [];
    foreach ($fontesCfg as $k => $f) {
        $ult = q('SELECT quando, ok, mensagem FROM pc_sync_log WHERE fonte=? ORDER BY id DESC LIMIT 1', [$k])->fetch() ?: null;
        $ok = q('SELECT MAX(quando) FROM pc_sync_log WHERE fonte=? AND ok=1', [$k])->fetchColumn() ?: null;
        $k2 = (string)cfg('windsor_api_key');
        $fontes[] = ['fonte' => $k, 'nome' => $f['nome'], 'tem_dados' => fonte_tem_dados($k), 'ultimo_ok' => $ok,
            'erro' => $ult && !(int)$ult['ok'] ? mb_substr($k2 !== '' ? str_replace($k2, '•••', (string)$ult['mensagem']) : (string)$ult['mensagem'], 0, 300) : null];
    }

    $ads90 = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_metricas WHERE fonte='meta_ads' AND metrica='gasto' AND data >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)")->fetchColumn();
    $leads90 = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_metricas WHERE fonte='meta_ads' AND metrica IN ('leads','conversas') AND data >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)")->fetchColumn();
    $wa90 = (int)q('SELECT COUNT(*) FROM pc_wa_cliques WHERE quando >= DATE_SUB(NOW(), INTERVAL 90 DAY)')->fetchColumn();

    pc_json([
        'versao' => 1, 'gerado_em' => date('c'), 'periodo' => $per,
        'atual' => $limpo($a), 'anterior' => $limpo($b), 'insights' => $insights, 'series' => $series,
        'posts' => $posts, 'wa_origens' => $waOrig, 'site_origens' => $siteOrig, 'termos' => $termos,
        'diagnostico' => $diag,
        'oportunidades' => oportunidades_busca(), 'pautas' => array_map(fn($t) => ['termo' => $t['termo'], 'semente' => $t['semente'], 'novo' => (bool)$t['novo']], pautas_sem_conteudo(15)),
        'calendario' => array_map(fn($c) => ['data' => date('Y-m-d', $c[0]), 'titulo' => $c[1], 'pauta' => $c[2]], calendario_fiscal(60)),
        'trends_brasil' => array_slice($br, 0, 12),
        'fontes' => $fontes,
        'marketing_mes' => ['ads_gasto' => round($ads90 / 3, 2), 'leads' => round($leads90 / 3, 1), 'wa_cliques' => round($wa90 / 3, 1)],
    ]);
} catch (Throwable $e) {
    $k = (string)(function_exists('cfg') ? (cfg('windsor_api_key') ?? '') : '');
    $m = $e->getMessage();
    pc_json(['error' => 'Falha no painel: ' . mb_substr($k !== '' ? str_replace($k, '•••', $m) : $m, 0, 300)], 500);
}
