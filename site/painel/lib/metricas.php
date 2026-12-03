<?php
declare(strict_types=1);

function periodo(string $p): array
{
    $hoje = date('Y-m-d');
    switch ($p) {
        case '7d':  $de = date('Y-m-d', strtotime('-6 days')); $ate = $hoje; $nome = 'Últimos 7 dias'; break;
        case '90d': $de = date('Y-m-d', strtotime('-89 days')); $ate = $hoje; $nome = 'Últimos 90 dias'; break;
        case 'mes': $de = date('Y-m-01'); $ate = $hoje; $nome = 'Este mês'; break;
        case 'mes_ant':
            $de = date('Y-m-01', strtotime('first day of last month')); $ate = date('Y-m-t', strtotime($de));
            $nome = 'Mês passado'; break;
        default: $p = '30d'; $de = date('Y-m-d', strtotime('-29 days')); $ate = $hoje; $nome = 'Últimos 30 dias';
    }
    $dias = (int)round((strtotime($ate) - strtotime($de)) / 86400) + 1;
    if (in_array($p, ['mes', 'mes_ant'], true)) {
        // compara com o mesmo trecho do mes anterior
        $deA = date('Y-m-01', strtotime("$de -1 month"));
        $ateA = date('Y-m-d', min(strtotime("$deA +" . ($dias - 1) . ' days'), strtotime(date('Y-m-t', strtotime($deA)))));
    } else {
        $ateA = date('Y-m-d', strtotime("$de -1 day"));
        $deA = date('Y-m-d', strtotime("$ateA -" . ($dias - 1) . ' days'));
    }
    return ['p' => $p, 'de' => $de, 'ate' => $ate, 'de_ant' => $deA, 'ate_ant' => $ateA, 'nome' => $nome, 'dias' => $dias];
}

function soma(string $fonte, string $metrica, string $de, string $ate): float
{
    return (float)q('SELECT COALESCE(SUM(valor),0) FROM pc_metricas WHERE fonte=? AND metrica=? AND data BETWEEN ? AND ?',
        [$fonte, $metrica, $de, $ate])->fetchColumn();
}

function ultimo(string $fonte, string $metrica, string $ate): ?float
{
    $v = q('SELECT valor FROM pc_metricas WHERE fonte=? AND metrica=? AND data<=? AND valor>0 ORDER BY data DESC LIMIT 1',
        [$fonte, $metrica, $ate])->fetchColumn();
    return $v === false ? null : (float)$v;
}

function serie(string $fonte, string $metrica, string $de, string $ate): array
{
    $r = [];
    for ($t = strtotime($de); $t <= strtotime($ate); $t += 86400) $r[date('Y-m-d', $t)] = 0;
    foreach (q('SELECT data, SUM(valor) v FROM pc_metricas WHERE fonte=? AND metrica=? AND data BETWEEN ? AND ? GROUP BY data',
        [$fonte, $metrica, $de, $ate]) as $l) $r[$l['data']] = (float)$l['v'];
    return $r;
}

function top_dimensao(string $fonte, string $metrica, string $de, string $ate, int $lim = 8): array
{
    return q("SELECT dimensao, SUM(valor) v FROM pc_metricas WHERE fonte=? AND metrica=? AND data BETWEEN ? AND ?
              AND dimensao<>'' GROUP BY dimensao HAVING v>0 ORDER BY v DESC LIMIT $lim", [$fonte, $metrica, $de, $ate])->fetchAll();
}

function fonte_tem_dados(string $fonte): bool
{
    return (bool)q('SELECT 1 FROM pc_metricas WHERE fonte=? LIMIT 1', [$fonte])->fetchColumn();
}

function wa_cliques(string $de, string $ate): int
{
    return (int)q('SELECT COUNT(*) FROM pc_wa_cliques WHERE quando BETWEEN ? AND ?', [$de . ' 00:00:00', $ate . ' 23:59:59'])->fetchColumn();
}

function fin(string $de, string $ate): array
{
    $r = q("SELECT
        COALESCE(SUM(CASE WHEN tipo='receita' AND status='pago' THEN valor END),0) receita,
        COALESCE(SUM(CASE WHEN tipo='despesa' AND status='pago' THEN valor END),0) despesa
        FROM pc_lancamentos WHERE data BETWEEN ? AND ?", [$de, $ate])->fetch();
    $r['lucro'] = $r['receita'] - $r['despesa'];
    $r['margem'] = $r['receita'] > 0 ? $r['lucro'] / $r['receita'] * 100 : 0;
    return array_map('floatval', $r);
}

/** Todos os numeros principais de um intervalo. */
function numeros(string $de, string $ate): array
{
    $f = fin($de, $ate);
    $impr = soma('busca', 'impressoes', $de, $ate);
    $gasto = soma('meta_ads', 'gasto', $de, $ate);
    $leads = soma('meta_ads', 'leads', $de, $ate) + soma('meta_ads', 'conversas', $de, $ate);
    return [
        'receita' => $f['receita'], 'despesa' => $f['despesa'], 'lucro' => $f['lucro'], 'margem' => $f['margem'],
        'seg_ig' => soma('instagram', 'seguidores_novos', $de, $ate),
        'seg_tt' => soma('tiktok', 'seguidores_novos', $de, $ate),
        'alcance_ig' => soma('instagram', 'alcance', $de, $ate),
        'views_tt' => soma('tiktok', 'views', $de, $ate),
        'interacoes' => soma('instagram', 'interacoes', $de, $ate) + soma('tiktok', 'curtidas', $de, $ate)
            + soma('tiktok', 'comentarios', $de, $ate) + soma('tiktok', 'compartilhamentos', $de, $ate),
        'visitas_perfil' => soma('instagram', 'visitas_perfil', $de, $ate) + soma('tiktok', 'visitas_perfil', $de, $ate),
        'cliques_bio' => soma('instagram', 'cliques_bio', $de, $ate) + soma('tiktok', 'cliques_bio', $de, $ate),
        'wa' => wa_cliques($de, $ate),
        'sessoes' => soma('site', 'sessoes', $de, $ate),
        'usuarios_novos' => soma('site', 'usuarios_novos', $de, $ate),
        'busca_cliques' => soma('busca', 'cliques', $de, $ate),
        'busca_impr' => $impr,
        'busca_pos' => $impr > 0 ? soma('busca', 'posicao_pond', $de, $ate) / $impr : 0,
        'gmb_impr' => soma('gmb', 'impressoes', $de, $ate),
        'gmb_acoes' => soma('gmb', 'ligacoes', $de, $ate) + soma('gmb', 'cliques_site', $de, $ate) + soma('gmb', 'rotas', $de, $ate),
        'ads_gasto' => $gasto, 'ads_leads' => $leads, 'ads_cliques' => soma('meta_ads', 'cliques', $de, $ate),
        'ads_cpl' => $leads > 0 ? $gasto / $leads : 0,
        'novos_posts' => (int)q('SELECT COUNT(*) FROM pc_posts WHERE data BETWEEN ? AND ?', [$de . ' 00:00:00', $ate . ' 23:59:59'])->fetchColumn(),
    ];
}

function variacao(float $a, float $b): ?float
{
    if ($b == 0.0) return $a == 0.0 ? 0.0 : null;
    return ($a - $b) / abs($b) * 100;
}

function a_receber(): array
{
    return q("SELECT l.*, c.nome cliente FROM pc_lancamentos l LEFT JOIN pc_clientes c ON c.id=l.cliente_id
              WHERE l.status='pendente' AND l.tipo='receita' AND l.data<=CURDATE() ORDER BY l.data")->fetchAll();
}

/** Alertas e leituras automaticas, por regras (nao usa IA). */
function insights(array $a, array $b, array $per): array
{
    $out = [];
    $add = function (string $tipo, string $txt) use (&$out) { $out[] = [$tipo, $txt]; };
    $comp = [
        'receita' => ['Receita', 'brl', true], 'despesa' => ['Despesas', 'brl', false],
        'sessoes' => ['Visitas no site', 'n0', true], 'wa' => ['Cliques para o WhatsApp', 'n0', true],
        'busca_cliques' => ['Cliques vindos do Google', 'n0', true], 'alcance_ig' => ['Alcance do Instagram', 'n0', true],
        'views_tt' => ['Visualizações no TikTok', 'n0', true], 'gmb_acoes' => ['Ações no Google Meu Negócio', 'n0', true],
        'ads_cpl' => ['Custo por lead (Meta)', 'brl', false],
    ];
    foreach ($comp as $k => [$nome, $fmt, $bomSubir]) {
        $v = variacao($a[$k], $b[$k]);
        if ($v === null || abs($v) < 15 || max($a[$k], $b[$k]) < 5) continue;
        $sub = $v > 0;
        $add($sub === $bomSubir ? 'bom' : 'ruim', sprintf('%s: %s de %s%% (%s → %s).', $nome, $sub ? 'alta' : 'queda',
            n0(abs($v)), $fmt($b[$k]), $fmt($a[$k])));
    }
    $pend = a_receber();
    if ($pend) {
        $tot = array_sum(array_column($pend, 'valor'));
        $add('ruim', sprintf('%d honorário(s) vencido(s) sem baixa, total de %s. Veja em Financeiro.', count($pend), brl($tot)));
    }
    if ($a['receita'] > 0 && $a['lucro'] < 0) $add('ruim', 'As despesas passaram a receita no período: prejuízo de ' . brl(-$a['lucro']) . '.');
    $seg = $a['seg_ig'] + $a['seg_tt'];
    if ($seg > 0) $add('bom', sprintf('%s seguidores novos no período (Instagram %s, TikTok %s).', n0($seg), n0($a['seg_ig']), n0($a['seg_tt'])));
    if ($a['novos_posts'] === 0 && (fonte_tem_dados('instagram') || fonte_tem_dados('tiktok')))
        $add('ruim', 'Nenhum post novo no período. Constância é o que mais move o alcance.');
    $top = q('SELECT fonte, legenda, (curtidas+comentarios*3+compartilhamentos*4+salvos*4) eng FROM pc_posts
              WHERE data BETWEEN ? AND ? ORDER BY eng DESC LIMIT 1', [$per['de'] . ' 00:00:00', $per['ate'] . ' 23:59:59'])->fetch();
    if ($top && $top['eng'] > 0) $add('info', sprintf('Melhor post do período (%s): "%s". Vale repetir o formato.',
        $top['fonte'] === 'tiktok' ? 'TikTok' : 'Instagram', mb_strimwidth(trim((string)$top['legenda']) ?: 'sem legenda', 0, 70, '…')));
    $o = q('SELECT origem, COUNT(*) n FROM pc_wa_cliques WHERE quando BETWEEN ? AND ? GROUP BY origem ORDER BY n DESC LIMIT 1',
        [$per['de'] . ' 00:00:00', $per['ate'] . ' 23:59:59'])->fetch();
    if ($o) $add('info', sprintf('Quem mais manda gente pro WhatsApp: %s (%d cliques).', $o['origem'], $o['n']));
    if ($a['sessoes'] > 20 && $a['wa'] > 0) $add('info', sprintf('%s%% das visitas do site viram clique no WhatsApp.', n1($a['wa'] / $a['sessoes'] * 100)));
    if ($a['busca_pos'] > 0) $add('info', sprintf('Posição média no Google: %s (quanto menor, melhor).', n1($a['busca_pos'])));
    $ult = q('SELECT MAX(quando) FROM pc_sync_log WHERE ok=1')->fetchColumn();
    if (!$ult || strtotime($ult) < time() - 36 * 3600)
        $add('ruim', 'Os dados das redes não são atualizados há mais de 36h. Confira o cron em Status.');
    return $out;
}

function serie_mensal_fin(int $meses = 12): array
{
    $r = [];
    for ($i = $meses - 1; $i >= 0; $i--) $r[date('Y-m', strtotime("first day of -$i month"))] = ['receita' => 0, 'despesa' => 0];
    $de = array_key_first($r) . '-01';
    foreach (q("SELECT DATE_FORMAT(data,'%Y-%m') m, tipo, SUM(valor) v FROM pc_lancamentos
                WHERE status='pago' AND data>=? GROUP BY m, tipo", [$de]) as $l)
        if (isset($r[$l['m']])) $r[$l['m']][$l['tipo']] = (float)$l['v'];
    return $r;
}
