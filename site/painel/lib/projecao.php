<?php
declare(strict_types=1);

/** Receita/despesa por mes (somente pago). $n meses fechados + o atual. */
function historico_mensal(int $n = 12): array
{
    $r = [];
    for ($i = $n; $i >= 0; $i--) $r[date('Y-m', strtotime("first day of -$i month"))] =
        ['receita' => 0.0, 'recorrente' => 0.0, 'avulsa' => 0.0, 'despesa' => 0.0, 'marketing' => 0.0, 'impostos' => 0.0];
    $de = array_key_first($r) . '-01';
    foreach (q("SELECT DATE_FORMAT(data,'%Y-%m') m, tipo, origem, categoria, SUM(valor) v FROM pc_lancamentos
                WHERE status='pago' AND data>=? GROUP BY m, tipo, origem, categoria", [$de]) as $l) {
        if (!isset($r[$l['m']])) continue;
        $v = (float)$l['v'];
        if ($l['tipo'] === 'receita') {
            $r[$l['m']]['receita'] += $v;
            $r[$l['m']][($l['origem'] === 'recorrente' || $l['categoria'] === 'Honorários') ? 'recorrente' : 'avulsa'] += $v;
        } else {
            $r[$l['m']]['despesa'] += $v;
            if (str_starts_with($l['categoria'], 'Marketing')) $r[$l['m']]['marketing'] += $v;
            if ($l['categoria'] === 'Impostos') $r[$l['m']]['impostos'] += $v;
        }
    }
    return $r;
}

/** Meses fechados com algum movimento (ignora o mes corrente). */
function meses_fechados(array $hist): array
{
    $h = $hist;
    array_pop($h);
    while ($h && ($f = reset($h)) && $f['receita'] == 0 && $f['despesa'] == 0) array_shift($h);
    return $h;
}

function media_ultimos(array $meses, string $campo, int $k = 3): float
{
    $s = array_slice(array_column($meses, $campo), -$k);
    return $s ? array_sum($s) / count($s) : 0.0;
}

/** Regressao linear simples: devolve [inclinacao, intercepto]. */
function regressao(array $y): array
{
    $n = count($y);
    if ($n < 2) return [0.0, $y ? (float)$y[0] : 0.0];
    $sx = $sy = $sxy = $sxx = 0.0;
    foreach (array_values($y) as $x => $v) { $sx += $x; $sy += $v; $sxy += $x * $v; $sxx += $x * $x; }
    $den = $n * $sxx - $sx * $sx;
    $a = $den ? ($n * $sxy - $sx * $sy) / $den : 0.0;
    return [$a, ($sy - $a * $sx) / $n];
}

function mrr(): float { return (float)q('SELECT COALESCE(SUM(honorario),0) FROM pc_clientes WHERE ativo=1')->fetchColumn(); }
function clientes_ativos(): int { return (int)q('SELECT COUNT(*) FROM pc_clientes WHERE ativo=1')->fetchColumn(); }

/** % das cobrancas recorrentes dos ultimos 3 meses que estao vencidas ha mais de 5 dias. */
function taxa_inadimplencia(): float
{
    $r = q("SELECT COALESCE(SUM(valor),0) tot, COALESCE(SUM(CASE WHEN status='pendente' AND data < DATE_SUB(CURDATE(), INTERVAL 5 DAY) THEN valor END),0) atr
            FROM pc_lancamentos WHERE origem='recorrente' AND data BETWEEN DATE_SUB(CURDATE(), INTERVAL 3 MONTH) AND CURDATE()")->fetch();
    return $r['tot'] > 0 ? $r['atr'] / $r['tot'] * 100 : 0.0;
}

/** Previsao de fechamento do mes atual. */
function previsao_mes(): array
{
    $hist = historico_mensal(3);
    $fech = meses_fechados($hist);
    $ini = date('Y-m-01'); $fim = date('Y-m-t');
    $diasMes = (int)date('t'); $hoje = (int)date('j');
    $rec = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='receita' AND status='pago' AND data BETWEEN ? AND ?", [$ini, $fim])->fetchColumn();
    $des = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='despesa' AND status='pago' AND data BETWEEN ? AND ?", [$ini, $fim])->fetchColumn();
    $pendRec = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='receita' AND status='pendente' AND data BETWEEN ? AND ?", [$ini, $fim])->fetchColumn();
    $pendDes = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='despesa' AND status='pendente' AND data BETWEEN ? AND ?", [$ini, $fim])->fetchColumn();
    $inad = taxa_inadimplencia() / 100;
    $avulsaDia = media_ultimos($fech, 'avulsa') / 30;
    $avulsaMes = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='receita' AND status='pago' AND origem<>'recorrente' AND categoria<>'Honorários' AND data BETWEEN ? AND ?", [$ini, $fim])->fetchColumn();
    $recPrev = $rec + $pendRec * (1 - $inad) + max(0, $avulsaDia * $diasMes - $avulsaMes);
    $desPrev = max($des + $pendDes, media_ultimos($fech, 'despesa'));
    return ['recebido' => $rec, 'pago' => $des, 'a_receber' => $pendRec, 'receita_prev' => $recPrev,
            'despesa_prev' => $desPrev, 'lucro_prev' => $recPrev - $desPrev, 'dia' => $hoje, 'dias' => $diasMes,
            'base' => count($fech)];
}

/** Projecao dos proximos $n meses em dois cenarios. */
function projecao(int $n = 6): array
{
    $hist = historico_mensal(12);
    $fech = meses_fechados($hist);
    $inad = taxa_inadimplencia() / 100;
    $contratado = mrr() * (1 - $inad) + media_ultimos($fech, 'avulsa');
    $despMedia = media_ultimos($fech, 'despesa');
    $ult = array_slice($fech, -6, null, true);
    [$aR, $bR] = regressao(array_column($ult, 'receita'));
    [$aD, $bD] = regressao(array_column($ult, 'despesa'));
    $k = count($ult);
    $out = [];
    for ($i = 1; $i <= $n; $i++) {
        $m = date('Y-m', strtotime("first day of +$i month"));
        $tend = $k >= 3 ? max(0, $aR * ($k - 1 + $i) + $bR) : null;
        $dTend = $k >= 3 ? max(0, $aD * ($k - 1 + $i) + $bD) : $despMedia;
        $out[$m] = ['contratado' => $contratado, 'tendencia' => $tend, 'despesa' => $dTend];
    }
    return ['meses' => $out, 'hist' => $hist, 'base_meses' => $k, 'inclinacao' => $aR, 'inad' => $inad * 100];
}

/** Premissas iniciais do simulador, tiradas dos dados reais. */
function premissas(): array
{
    $hist = historico_mensal(6);
    $fech = meses_fechados($hist);
    $cli = clientes_ativos();
    $mrr = mrr();
    $novos = (int)q("SELECT COUNT(*) FROM pc_clientes WHERE COALESCE(inicio, DATE(criado_em)) >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)")->fetchColumn();
    $mkt = media_ultimos($fech, 'marketing');
    $ads = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_metricas WHERE fonte='meta_ads' AND metrica='gasto' AND data >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)")->fetchColumn() / 3;
    $fixas = max(0, media_ultimos($fech, 'despesa') - media_ultimos($fech, 'marketing') - media_ultimos($fech, 'impostos'));
    return [
        'clientes' => $cli, 'ticket' => $cli ? round($mrr / $cli, 2) : 300.0,
        'novos' => $novos ? round($novos / 3, 1) : 2.0, 'churn' => 2.0,
        'avulsos' => round(media_ultimos($fech, 'avulsa'), 2), 'fixas' => round($fixas, 2),
        'imposto' => (float)(cfg('aliquota_imposto') ?? 6), 'marketing' => round(max($mkt, $ads), 2),
        'meta' => (float)(cfg('meta_lucro_mensal') ?? 10000), 'reajuste' => 0.0, 'meses' => 12,
    ];
}
