<?php
declare(strict_types=1);

const NICHO_REGEX = '/imposto|receita federal|\bmei\b|cnpj|\bpix\b|inss|fgts|sal[aá]rio|\bir\b|irpf|nota fiscal|cont[aá]bil|contador|empresa|tribut|simples|declara|restitui|13[ºo°]|d[eé]cimo|aposentad|benef[ií]cio|bolsa fam|serasa|cpf|tarifa|taxa|juros|selic|d[oó]lar|reforma tribut|ibs|cbs|imposto de renda|leão|leao/iu';

function http_get(string $url, int $timeout = 20): ?string
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (painel-contabilizado)', CURLOPT_HTTPHEADER => ['Accept-Language: pt-BR,pt;q=0.9']]);
    $b = curl_exec($ch);
    $ok = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE) === 200;
    curl_close($ch);
    return ($b !== false && $ok) ? (string)$b : null;
}

function palavras_chave(): array
{
    return cfg('palavras_chave') ?: ['abrir mei', 'abrir empresa', 'contador online', 'contabilidade digital', 'simples nacional',
        'imposto de renda', 'nota fiscal', 'das mei', 'pro labore', 'cnpj'];
}

/** Em alta no Brasil hoje (Google Trends RSS). */
function coletar_trends_brasil(): int
{
    $xml = http_get('https://trends.google.com/trending/rss?geo=BR');
    if (!$xml) throw new RuntimeException('Google Trends não respondeu.');
    $rss = @simplexml_load_string($xml);
    if (!$rss) throw new RuntimeException('Resposta inválida do Google Trends.');
    q("DELETE FROM pc_tendencias WHERE tipo='brasil' AND coletado_em < DATE_SUB(NOW(), INTERVAL 3 DAY)");
    $n = 0;
    foreach ($rss->channel->item as $it) {
        $ht = $it->children('https://trends.google.com/trending/rss');
        $news = $ht->news_item[0] ?? null;
        $extra = json_encode(['trafego' => (string)$ht->approx_traffic,
            'noticia' => $news ? (string)$news->news_item_title : '', 'url' => $news ? (string)$news->news_item_url : '',
            'nicho' => (bool)preg_match(NICHO_REGEX, (string)$it->title . ' ' . ($news ? (string)$news->news_item_title : ''))], JSON_UNESCAPED_UNICODE);
        q("INSERT INTO pc_tendencias (tipo, semente, termo, extra, coletado_em) VALUES ('brasil','',?,?,NOW())
           ON DUPLICATE KEY UPDATE extra=VALUES(extra), coletado_em=NOW()", [mb_substr((string)$it->title, 0, 200), $extra]);
        $n++;
    }
    return $n;
}

/** O que as pessoas digitam no Google sobre seus assuntos (autocompletar). Guarda quando cada termo apareceu pela 1a vez. */
function coletar_buscas(): int
{
    $n = 0;
    $ano = date('Y');
    foreach (palavras_chave() as $sem) {
        foreach ([$sem, "como $sem", "$sem quanto custa", "$sem $ano", "$sem pode"] as $consulta) {
            $b = http_get('https://suggestqueries.google.com/complete/search?client=firefox&hl=pt-BR&gl=br&q=' . rawurlencode($consulta), 10);
            usleep(350000);
            if (!$b) continue;
            if (!mb_check_encoding($b, 'UTF-8')) $b = mb_convert_encoding($b, 'UTF-8', 'ISO-8859-1');
            $j = json_decode($b, true);
            foreach (($j[1] ?? []) as $pos => $termo) {
                $termo = mb_strtolower(trim((string)$termo));
                if ($termo === '' || $termo === mb_strtolower($consulta)) continue;
                q("INSERT INTO pc_tendencias (tipo, semente, termo, extra, coletado_em) VALUES ('busca',?,?,?,NOW())
                   ON DUPLICATE KEY UPDATE coletado_em=NOW()",
                    [$sem, mb_substr($termo, 0, 200), json_encode(['primeira_vez' => date('Y-m-d'), 'pos' => $pos + 1])]);
                $n++;
            }
        }
    }
    // termos que sumiram das sugestoes ha mais de 60 dias saem da lista
    q("DELETE FROM pc_tendencias WHERE tipo='busca' AND coletado_em < DATE_SUB(NOW(), INTERVAL 60 DAY)");
    return $n;
}

/** Oportunidades a partir do Search Console (seus proprios dados). */
function oportunidades_busca(): array
{
    $hoje = date('Y-m-d');
    $de28 = date('Y-m-d', strtotime('-27 days'));
    $de14 = date('Y-m-d', strtotime('-13 days'));
    $deAnt = date('Y-m-d', strtotime('-27 days'));
    $ateAnt = date('Y-m-d', strtotime('-14 days'));
    $linhas = q("SELECT dimensao termo,
        SUM(CASE WHEN metrica='cliques_termo' THEN valor END) c,
        SUM(CASE WHEN metrica='impressoes_termo' THEN valor END) i,
        SUM(CASE WHEN metrica='posicao_pond_termo' THEN valor END) pp,
        SUM(CASE WHEN metrica='impressoes_termo' AND data>=? THEN valor END) i14,
        SUM(CASE WHEN metrica='impressoes_termo' AND data BETWEEN ? AND ? THEN valor END) iant
        FROM pc_metricas WHERE fonte='busca' AND metrica IN ('cliques_termo','impressoes_termo','posicao_pond_termo')
        AND data BETWEEN ? AND ? AND dimensao<>'' GROUP BY dimensao", [$de14, $deAnt, $ateAnt, $de28, $hoje])->fetchAll();
    $ctrEsperado = [1 => 28, 2 => 15, 3 => 10, 4 => 7, 5 => 5, 6 => 4, 7 => 3];
    $r = ['quase' => [], 'ctr' => [], 'alta' => []];
    foreach ($linhas as $l) {
        $i = (float)$l['i']; if ($i <= 0) continue;
        $pos = (float)$l['pp'] / $i;
        $ctr = (float)$l['c'] / $i * 100;
        $x = ['termo' => $l['termo'], 'cliques' => (float)$l['c'], 'impr' => $i, 'pos' => $pos, 'ctr' => $ctr];
        if ($pos >= 8 && $pos <= 20 && $i >= 20) $r['quase'][] = $x;
        $pr = (int)max(1, round($pos));
        if ($pos > 0 && $pr <= 7 && $i >= 30 && $ctr < $ctrEsperado[$pr] * 0.5) $r['ctr'][] = $x + ['esperado' => $ctrEsperado[$pr]];
        $a = (float)$l['i14']; $b = (float)$l['iant'];
        if ($a >= 15 && $a >= $b * 1.5) $r['alta'][] = $x + ['cresc' => $b > 0 ? ($a - $b) / $b * 100 : null];
    }
    usort($r['quase'], fn($a, $b) => $b['impr'] <=> $a['impr']);
    usort($r['ctr'], fn($a, $b) => $b['impr'] <=> $a['impr']);
    usort($r['alta'], fn($a, $b) => ($b['cresc'] ?? 9999) <=> ($a['cresc'] ?? 9999));
    return array_map(fn($v) => array_slice($v, 0, 10), $r);
}

/** Pautas que o publico busca e que voce ainda nao aparece no Google. */
function pautas_sem_conteudo(int $lim = 15): array
{
    $tem = array_flip(array_map('mb_strtolower', q("SELECT DISTINCT dimensao FROM pc_metricas WHERE fonte='busca' AND metrica='impressoes_termo'
        AND data >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)")->fetchAll(PDO::FETCH_COLUMN)));
    $out = [];
    $inicio = (string)kv_get('tend_inicio', date('Y-m-d'));
    foreach (q("SELECT semente, termo, extra, coletado_em FROM pc_tendencias WHERE tipo='busca' ORDER BY coletado_em DESC, id DESC")->fetchAll() as $t) {
        if (isset($tem[$t['termo']])) continue;
        $e = json_decode((string)$t['extra'], true) ?: [];
        $t['novo'] = isset($e['primeira_vez']) && $e['primeira_vez'] > $inicio && $e['primeira_vez'] >= date('Y-m-d', strtotime('-14 days'));
        $t['pos'] = $e['pos'] ?? 9;
        $out[] = $t;
    }
    usort($out, fn($a, $b) => [$b['novo'], -$a['pos']] <=> [$a['novo'], -$b['pos']]);
    return array_slice($out, 0, $lim);
}

/** Calendario fiscal tipico (confira as datas oficiais do ano). Devolve o que vem nos proximos $dias. */
function calendario_fiscal(int $dias = 45): array
{
    $ano = (int)date('Y');
    $mensais = [[20, 'Vencimento do DAS (Simples e MEI)', 'Lembrete: DAS vence dia 20. Como emitir, o que acontece se atrasar, como parcelar.'],
                [20, 'FGTS Digital / INSS da folha', 'Quem tem funcionário: prazos do FGTS Digital e eSocial, multas por atraso.']];
    $anuais = [
        ['01-31', 'Prazo para optar pelo Simples Nacional', 'Vale a pena entrar no Simples? Comparativo Simples x Presumido para o ano.'],
        ['01-15', 'Novo salário mínimo: muda o DAS do MEI', 'Quanto fica o DAS do MEI este ano e o novo valor do INSS.'],
        ['02-28', 'Informe de rendimentos', 'Empresa precisa entregar informe de rendimentos: quem, como e até quando.'],
        ['03-15', 'Começa a declaração do Imposto de Renda', 'IR: quem é obrigado a declarar, documentos necessários, MEI declara?'],
        ['03-31', 'Prazo da DEFIS (Simples Nacional)', 'DEFIS: o que é e quem precisa entregar.'],
        ['05-31', 'Prazo da DASN-SIMEI e fim do IRPF', 'Última chamada: declaração anual do MEI e IR. Multas por atraso.'],
        ['07-31', 'Prazo da ECF', 'ECF: o que é e como evitar multa.'],
        ['11-30', '1ª parcela do 13º salário', 'Como calcular o 13º dos funcionários e o pró-labore.'],
        ['12-20', '2ª parcela do 13º salário', 'Fechamento do ano: 13º, férias e planejamento tributário.'],
        ['12-01', 'Planejamento tributário do próximo ano', 'Hora de rever o regime: Simples, Presumido ou Real? Reforma tributária (IBS/CBS).'],
    ];
    $hoje = strtotime(date('Y-m-d'));
    $fim = strtotime("+$dias days", $hoje);
    $out = [];
    for ($m = 0; $m <= 2; $m++) {
        $base = strtotime(date('Y-m-01') . " +$m month");
        foreach ($mensais as [$d, $t, $p]) {
            $ts = strtotime(date('Y-m-', $base) . sprintf('%02d', $d));
            if ($ts >= $hoje && $ts <= $fim) $out[] = [$ts, $t, $p];
        }
    }
    foreach ([$ano, $ano + 1] as $a) foreach ($anuais as [$md, $t, $p]) {
        $ts = strtotime("$a-$md");
        if ($ts >= $hoje && $ts <= $fim) $out[] = [$ts, $t, $p];
    }
    usort($out, fn($a, $b) => $a[0] <=> $b[0]);
    return $out;
}

function sincronizar_tendencias(bool $forcar = false): string
{
    $msg = [];
    try { $msg[] = 'Trends Brasil: ' . coletar_trends_brasil(); } catch (Throwable $e) { $msg[] = 'Trends: ' . $e->getMessage(); }
    $ult = kv_get('tend_buscas');
    if ($forcar || !$ult || strtotime($ult) < strtotime('-6 days')) {
        if (!kv_get('tend_inicio')) kv_set('tend_inicio', date('Y-m-d')); // 1a coleta = linha de base (nada e "novo")
        $msg[] = 'Buscas: ' . coletar_buscas();
        kv_set('tend_buscas', date('Y-m-d H:i:s'));
    }
    return implode(' · ', $msg);
}
