<?php
declare(strict_types=1);
// =====================================================================
//  DIAGNOSTICO AUTOMATICO (regras, sem IA)
//  As faixas de referencia sao praticas de mercado para negocios de
//  servico pequenos. Ajuste os numeros em REF se quiser.
// =====================================================================
const REF = [
    'margem' => [30, 15],             // % lucro/receita: >=30 bom, >=15 atencao, abaixo ruim
    'inadimplencia' => [5, 15],       // % vencido: <=5 bom, <=15 atencao
    'concentracao' => [20, 35],       // % da receita no maior cliente
    'outras' => [10, 25],             // % das despesas sem categoria clara
    'posts_semana' => [3, 1],         // posts por semana (por rede)
    'eng_ig' => [4, 1.5],             // % interacoes / alcance por post
    'eng_tt' => [6, 3],               // % (curtidas+coment+compart) / views
    'seg_por_mil' => [5, 1],          // seguidores ganhos por 1.000 views (TikTok)
    'conv_wa' => [3, 1],              // % visitas do site -> clique WhatsApp
    'ctr_ads' => [1.5, 0.8],          // % CTR anuncio
];

function faixa(float $v, array $ref, bool $maiorMelhor = true): string
{
    [$bom, $ok] = $ref;
    return $maiorMelhor ? ($v >= $bom ? 'bom' : ($v >= $ok ? 'atencao' : 'ruim'))
                        : ($v <= $bom ? 'bom' : ($v <= $ok ? 'atencao' : 'ruim'));
}

function pct($v): string { return number_format((float)$v, 1, ',', '.') . '%'; }

function dias_semana(): array { return ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']; }

/** Analise de posts de uma rede nos ultimos 56 dias. */
function analise_posts(string $fonte): array
{
    $p = q('SELECT * FROM pc_posts WHERE fonte=? AND data >= DATE_SUB(NOW(), INTERVAL 56 DAY)', [$fonte])->fetchAll();
    $rec = array_filter($p, fn($x) => strtotime($x['data']) >= strtotime('-28 days'));
    $ant = array_filter($p, fn($x) => strtotime($x['data']) < strtotime('-28 days'));
    $eng = fn($x) => $x['curtidas'] + $x['comentarios'] + $x['compartilhamentos'] + $x['salvos'];
    $base = fn($x) => $fonte === 'instagram' ? max(1, (int)$x['alcance']) : max(1, (int)$x['views']);
    $taxa = fn($l) => $l ? array_sum(array_map($eng, $l)) / max(1, array_sum(array_map($base, $l))) * 100 : 0;
    $med = fn($l, $c) => $l ? array_sum(array_column($l, $c)) / count($l) : 0;
    $dias = [];
    foreach ($p as $x) { $d = (int)date('w', strtotime($x['data'])); $dias[$d][] = $eng($x) / $base($x); }
    $melhorDia = null; $melhorV = -1;
    foreach ($dias as $d => $vs) if (count($vs) >= 2 && ($m = array_sum($vs) / count($vs)) > $melhorV) { $melhorV = $m; $melhorDia = $d; }
    $tipos = [];
    foreach ($p as $x) if ($x['tipo']) $tipos[$x['tipo']][] = $eng($x) / $base($x) * 100;
    $tipos = array_map(fn($v) => ['n' => count($v), 'eng' => array_sum($v) / count($v)], array_filter($tipos, fn($v) => count($v) >= 2));
    uasort($tipos, fn($a, $b) => $b['eng'] <=> $a['eng']);
    $horas = [];
    foreach ($p as $x) { $h = (int)date('G', strtotime($x['data'])); $horas[$h][] = $eng($x) / $base($x); }
    $melhorHora = null; $mh = -1;
    foreach ($horas as $h => $vs) if (count($vs) >= 2 && ($m = array_sum($vs) / count($vs)) > $mh) { $mh = $m; $melhorHora = $h; }
    return ['n' => count($rec), 'n_ant' => count($ant), 'por_semana' => count($rec) / 4, 'eng' => $taxa($rec), 'eng_ant' => $taxa($ant),
        'views_med' => $med($rec, 'views'), 'views_med_ant' => $med($ant, 'views'), 'alcance_med' => $med($rec, 'alcance'),
        'melhor_dia' => $melhorDia, 'melhor_hora' => $melhorHora, 'tipos' => $tipos];
}

function diagnostico(): array
{
    $d = [];
    $add = function (string $area, string $nome, string $st, string $valor, string $porque, string $acao) use (&$d) {
        $d[$area][] = compact('nome', 'st', 'valor', 'porque', 'acao');
    };
    $h28 = date('Y-m-d', strtotime('-27 days')); $hoje = date('Y-m-d');
    $a28 = date('Y-m-d', strtotime('-55 days')); $b28 = date('Y-m-d', strtotime('-28 days'));

    // ---------------- FINANCEIRO ----------------
    $hist = historico_mensal(6);
    $fech = meses_fechados($hist);
    $nf = count($fech);
    if ($nf === 0) {
        $add('Financeiro', 'Dados', 'info', 'sem histórico', 'Ainda não há meses fechados com lançamentos.', 'Importe os extratos dos últimos 3 a 6 meses na aba Extrato para liberar o diagnóstico e as projeções.');
    } else {
        $r3 = media_ultimos($fech, 'receita'); $d3 = media_ultimos($fech, 'despesa');
        $mg = $r3 > 0 ? ($r3 - $d3) / $r3 * 100 : -100;
        $add('Financeiro', 'Margem de lucro', faixa($mg, REF['margem']), pct($mg), "Média dos últimos " . min(3, $nf) . " meses: receita " . brl($r3) . ", despesa " . brl($d3) . '.',
            $mg >= 30 ? 'Saudável. Use a sobra para reserva (3 meses de despesas) e para investir em aquisição.' :
            'Revise as 3 maiores categorias de despesa e considere reajustar os honorários abaixo do ticket médio.');
        if ($nf >= 6) {
            $r3a = array_sum(array_slice(array_column($fech, 'receita'), -6, 3)) / 3;
            $d3a = array_sum(array_slice(array_column($fech, 'despesa'), -6, 3)) / 3;
            $gr = variacao($r3, $r3a) ?? 0; $gd = variacao($d3, $d3a) ?? 0;
            $add('Financeiro', 'Crescimento (trimestre x anterior)', $gr >= 5 ? 'bom' : ($gr >= -5 ? 'atencao' : 'ruim'),
                'receita ' . ($gr >= 0 ? '+' : '') . pct($gr) . ' · despesa ' . ($gd >= 0 ? '+' : '') . pct($gd),
                'Compara a média dos últimos 3 meses com os 3 anteriores.',
                $gd > $gr + 5 ? 'As despesas estão crescendo mais rápido que a receita. Corte antes que a margem caia.' : ($gr < 0 ? 'A receita caiu: veja os cancelamentos e reforce a aquisição.' : 'Ritmo bom, mantenha.'));
        }
        $inad = taxa_inadimplencia();
        $add('Financeiro', 'Inadimplência', faixa($inad, REF['inadimplencia'], false), pct($inad),
            'Parte dos honorários dos últimos 3 meses vencida há mais de 5 dias e ainda sem baixa.',
            $inad > 5 ? 'Cobre os atrasados (aba Clientes). Considere boleto ou PIX automático com lembrete 2 dias antes do vencimento.' : 'Ok. Importe o extrato toda semana para as baixas não atrasarem.');
        $tot = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='receita' AND status='pago' AND data >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)")->fetchColumn();
        $top = q("SELECT c.nome, SUM(l.valor) v FROM pc_lancamentos l JOIN pc_clientes c ON c.id=l.cliente_id WHERE l.tipo='receita' AND l.status='pago'
                  AND l.data >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH) GROUP BY c.id ORDER BY v DESC LIMIT 1")->fetch();
        if ($top && $tot > 0) {
            $c = $top['v'] / $tot * 100;
            $add('Financeiro', 'Dependência do maior cliente', faixa($c, REF['concentracao'], false), pct($c), $top['nome'] . ' responde por essa fatia da receita dos últimos 3 meses.',
                $c > 20 ? 'Risco alto se esse cliente sair. Priorize trazer clientes novos para diluir.' : 'Receita bem distribuída.');
        }
        $desp = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='despesa' AND data >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)")->fetchColumn();
        $outr = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos WHERE tipo='despesa' AND categoria IN ('Outras despesas','Sem categoria') AND data >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)")->fetchColumn();
        if ($desp > 0) $add('Financeiro', 'Despesas sem categoria', faixa($outr / $desp * 100, REF['outras'], false), pct($outr / $desp * 100),
            'Despesas em "Outras": sem categoria clara, não dá para saber para onde vai o dinheiro.', 'No Financeiro, ajuste a categoria e use "lembrar" para ensinar o sistema.');
        $cli = clientes_ativos(); $tk = $cli ? mrr() / $cli : 0;
        $imp = (float)(cfg('aliquota_imposto') ?? 6) / 100;
        if ($tk > 0) {
            $pe = (int)ceil($d3 / ($tk * (1 - $imp)));
            $add('Financeiro', 'Ponto de equilíbrio', $cli >= $pe * 1.3 ? 'bom' : ($cli >= $pe ? 'atencao' : 'ruim'), "$pe clientes (você tem $cli)",
                'Clientes no ticket médio de ' . brl($tk) . ' necessários para pagar a despesa média mensal.',
                $cli < $pe ? 'Abaixo do equilíbrio: a operação depende de serviços avulsos. Foque em fechar recorrentes.' : 'Acima do equilíbrio. Cada cliente novo vira quase todo lucro.');
            $meta = (float)(cfg('meta_lucro_mensal') ?? 0);
            if ($meta > 0) {
                $pm = (int)ceil(($d3 + $meta) / ($tk * (1 - $imp)));
                $add('Financeiro', 'Clientes para a meta de lucro', $cli >= $pm ? 'bom' : 'info', "$pm clientes",
                    'Para lucrar ' . brl($meta) . '/mês com o ticket e as despesas atuais.', $cli >= $pm ? 'Meta batida!' : 'Faltam ' . ($pm - $cli) . ' clientes. Simule caminhos na aba Projeção.');
            }
        }
    }

    // ---------------- INSTAGRAM / TIKTOK ----------------
    foreach (['instagram' => 'Instagram', 'tiktok' => 'TikTok'] as $f => $nome) {
        if (!fonte_tem_dados($f)) { $add($nome, 'Conexão', 'info', 'sem dados', 'Nenhum dado recebido ainda.', $f === 'instagram' ? 'Conecte o Instagram no Windsor (aba Status).' : 'Confira a aba Status.'); continue; }
        $p = analise_posts($f);
        $add($nome, 'Frequência de posts', faixa($p['por_semana'], REF['posts_semana']), n1($p['por_semana']) . ' por semana',
            "{$p['n']} posts nos últimos 28 dias ({$p['n_ant']} nos 28 anteriores).",
            $p['por_semana'] >= 3 ? 'Boa constância.' : 'O algoritmo premia constância: 3 ou mais posts por semana. Grave em lote, por exemplo 6 vídeos num dia.');
        if ($p['n'] > 0) {
            $ref = $f === 'instagram' ? REF['eng_ig'] : REF['eng_tt'];
            $add($nome, 'Taxa de engajamento', faixa($p['eng'], $ref), pct($p['eng']) . ($p['n_ant'] ? ' (antes ' . pct($p['eng_ant']) . ')' : ''),
                $f === 'instagram' ? 'Interações por pessoa alcançada, média dos posts.' : 'Curtidas, comentários e compartilhamentos por visualização.',
                $p['eng'] >= $ref[0] ? 'O conteúdo conecta. Agora aumente o alcance (collabs, reels de tendência).' :
                'Abra os vídeos com uma pergunta ou dor nos 2 primeiros segundos e termine com uma chamada ("comenta MEI que eu te mando").');
        }
        if ($p['melhor_dia'] !== null) $add($nome, 'Melhor dia/horário', 'info', dias_semana()[$p['melhor_dia']] . ($p['melhor_hora'] !== null ? ', ~' . $p['melhor_hora'] . 'h' : ''),
            'Onde seus posts tiveram mais engajamento proporcional nos últimos 56 dias.', 'Concentre os posts mais importantes nesse dia e horário.');
        if ($p['tipos'] && count($p['tipos']) > 1) {
            $k = array_key_first($p['tipos']);
            $add($nome, 'Formato que mais funciona', 'info', $k . ' (' . pct($p['tipos'][$k]['eng']) . ')',
                implode(' · ', array_map(fn($t, $v) => "$t " . pct($v['eng']), array_keys($p['tipos']), $p['tipos'])), "Produza mais no formato $k.");
        }
        $seg = soma($f, 'seguidores_novos', $h28, $hoje);
        $tot = ultimo($f, 'seguidores_total', $hoje) ?: 0;
        if ($tot > 0) $add($nome, 'Crescimento de seguidores (28d)', faixa($seg / $tot * 100, [5, 1]), '+' . n0($seg) . ' (' . pct($seg / $tot * 100) . ')',
            "Total atual: " . n0($tot) . '.', $seg / $tot * 100 >= 5 ? 'Crescendo bem.' : 'Para crescer: conteúdo "salvável" (checklists, prazos) e respostas a dúvidas reais nos comentários.');
        if ($f === 'tiktok') {
            $v = soma('tiktok', 'views', $h28, $hoje);
            if ($v > 0) $add($nome, 'Seguidores por 1.000 views', faixa($seg / $v * 1000, REF['seg_por_mil']), n1($seg / $v * 1000),
                'Quantas pessoas viram seguidores a cada mil visualizações.', 'Se estiver baixo, falta motivo para seguir: crie séries ("parte 1, 2, 3") e diga no vídeo o que a pessoa ganha seguindo.');
        }
        $vp = soma($f, 'visitas_perfil', $h28, $hoje); $cb = soma($f, 'cliques_bio', $h28, $hoje);
        if ($vp >= 20) $add($nome, 'Perfil → clique no link', faixa($cb / $vp * 100, [5, 2]), pct($cb / $vp * 100),
            n0($cb) . ' cliques no link para ' . n0($vp) . ' visitas ao perfil.', 'A bio precisa de UMA oferta clara ("Abra seu MEI grátis, fale no WhatsApp ↓") e o link rastreado.');
    }

    // ---------------- GOOGLE ----------------
    if (fonte_tem_dados('busca')) {
        $c = soma('busca', 'cliques', $h28, $hoje); $ca = soma('busca', 'cliques', $a28, $b28);
        $i = soma('busca', 'impressoes', $h28, $hoje);
        $v = variacao($c, $ca) ?? 0;
        $add('Google', 'Cliques da busca (28d)', $v >= 5 ? 'bom' : ($v >= -10 ? 'atencao' : 'ruim'), n0($c) . ' (' . ($v >= 0 ? '+' : '') . pct($v) . ')',
            'Visitas que vieram da busca orgânica comparadas aos 28 dias anteriores.', $v < 0 ? 'Veja na aba Tendências os termos "quase na 1ª página" e reforce essas páginas.' : 'Crescendo. Siga publicando no blog o que aparece nas Tendências.');
        if ($i > 0) {
            $pos = soma('busca', 'posicao_pond', $h28, $hoje) / $i;
            $add('Google', 'Posição média', $pos <= 10 ? 'bom' : ($pos <= 20 ? 'atencao' : 'ruim'), n1($pos),
                'Média ponderada pelas aparições. 1 a 10 é a primeira página.', $pos > 10 ? 'Grande parte das aparições está fora da 1ª página. Melhore o conteúdo e os links internos das páginas principais.' : 'Boa.');
            $ctr = $c / $i * 100;
            $add('Google', 'Taxa de clique (CTR)', faixa($ctr, [3, 1.5]), pct($ctr), 'De cada 100 vezes que você aparece, quantas pessoas clicam.',
                $ctr < 3 ? 'Reescreva os títulos e as descrições das páginas com mais aparições: número, benefício e ano ("Abrir MEI em 2026: grátis e em 10 min").' : 'Títulos atraentes.');
        }
        $op = oportunidades_busca();
        $add('Google', 'Oportunidades rápidas', count($op['quase']) + count($op['ctr']) > 0 ? 'atencao' : 'bom',
            count($op['quase']) . ' quase na 1ª página · ' . count($op['ctr']) . ' com CTR baixo',
            'Termos em que pouco esforço gera muito clique.', 'Abra a aba Tendências: lá está a lista com o que fazer em cada termo.');
    } else $add('Google', 'Search Console', 'info', 'sem dados', 'Nenhum dado ainda.', 'Confira a aba Status.');
    if (fonte_tem_dados('gmb')) {
        $gi = soma('gmb', 'impressoes', $h28, $hoje);
        $ga = soma('gmb', 'ligacoes', $h28, $hoje) + soma('gmb', 'cliques_site', $h28, $hoje) + soma('gmb', 'rotas', $h28, $hoje);
        $gia = soma('gmb', 'impressoes', $a28, $b28);
        $add('Google', 'Google Meu Negócio', $gi >= 300 ? 'bom' : ($gi >= 60 ? 'atencao' : 'ruim'), n0($gi) . ' aparições · ' . n0($ga) . ' ações',
            '28 dias (anterior: ' . n0($gia) . ' aparições).', $gi < 300 ? 'Perfil pouco visto: poste semanalmente no perfil, peça avaliações a todo cliente novo e complete a lista de serviços.' : 'Bom volume. Responda todas as avaliações.');
    }

    // ---------------- SITE & WHATSAPP ----------------
    if (fonte_tem_dados('site')) {
        $s = soma('site', 'sessoes', $h28, $hoje); $sa = soma('site', 'sessoes', $a28, $b28);
        $v = variacao($s, $sa) ?? 0;
        $add('Site e WhatsApp', 'Visitas no site (28d)', $v >= 5 ? 'bom' : ($v >= -10 ? 'atencao' : 'ruim'), n0($s) . ' (' . ($v >= 0 ? '+' : '') . pct($v) . ')', 'Comparado aos 28 dias anteriores.', 'O tráfego cresce com conteúdo novo (blog) e com o link do site nas redes.');
        $org = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_metricas WHERE fonte='site' AND metrica='sessoes_origem' AND dimensao LIKE '%organic%' AND data BETWEEN ? AND ?", [$h28, $hoje])->fetchColumn();
        $tot = (float)q("SELECT COALESCE(SUM(valor),0) FROM pc_metricas WHERE fonte='site' AND metrica='sessoes_origem' AND data BETWEEN ? AND ?", [$h28, $hoje])->fetchColumn();
        if ($tot > 0) $add('Site e WhatsApp', 'Visitas vindas da busca', faixa($org / $tot * 100, [40, 20]), pct($org / $tot * 100), 'Parte das visitas que veio de busca orgânica, ou seja, tráfego "de graça".', $org / $tot < .4 ? 'Pouca busca orgânica: invista em artigos que respondam às dúvidas da aba Tendências.' : 'Ótimo.');
        $wsite = (int)q("SELECT COUNT(*) FROM pc_wa_cliques WHERE origem LIKE 'site%' AND quando >= ?", [$h28])->fetchColumn();
        if ($s > 0) $add('Site e WhatsApp', 'Visita → WhatsApp', $wsite ? faixa($wsite / $s * 100, REF['conv_wa']) : 'ruim', $wsite ? pct($wsite / $s * 100) : 'sem rastreio',
            $wsite ? n0($wsite) . ' cliques no WhatsApp vindos do site.' : 'Nenhum clique de WhatsApp do site registrado.',
            $wsite ? ($wsite / $s * 100 < 3 ? 'Botão flutuante visível, chamada em cada página ("Fale com um contador agora") e prova social perto do botão.' : 'Boa conversão.') : 'Cole o script da aba Links WhatsApp no site.');
    }
    $wa = (int)q('SELECT COUNT(*) FROM pc_wa_cliques WHERE quando >= ?', [$h28])->fetchColumn();
    $waA = (int)q('SELECT COUNT(*) FROM pc_wa_cliques WHERE quando BETWEEN ? AND ?', [$a28, $b28 . ' 23:59:59'])->fetchColumn();
    $add('Site e WhatsApp', 'Cliques no WhatsApp (28d)', $wa > $waA ? 'bom' : ($wa ? 'atencao' : 'ruim'), n0($wa) . " (antes $waA)", 'Total de todas as origens rastreadas.',
        $wa ? 'Cruze com os clientes fechados no mês: se 10 cliques viram 1 cliente, você sabe quanto tráfego precisa para a meta.' : 'Troque os links da bio e do site pelos rastreados.');

    // ---------------- ANUNCIOS ----------------
    $g = soma('meta_ads', 'gasto', $h28, $hoje);
    if ($g > 0) {
        $l = soma('meta_ads', 'leads', $h28, $hoje) + soma('meta_ads', 'conversas', $h28, $hoje);
        $la = soma('meta_ads', 'leads', $a28, $b28) + soma('meta_ads', 'conversas', $a28, $b28); $ga = soma('meta_ads', 'gasto', $a28, $b28);
        $cpl = $l ? $g / $l : 0; $cpla = $la ? $ga / $la : 0;
        $add('Anúncios', 'Custo por lead/conversa', !$l ? 'ruim' : ($cpla && $cpl > $cpla * 1.2 ? 'atencao' : 'bom'), $l ? brl($cpl) . ($cpla ? ' (antes ' . brl($cpla) . ')' : '') : 'sem leads',
            brl($g) . ' investidos em 28 dias, ' . n0($l) . ' leads/conversas.', !$l ? 'Gasto sem resultado: pause e revise o público e o criativo.' : 'Desligue os anúncios com CPL 50% acima da média e duplique os melhores.');
        $imp = soma('meta_ads', 'impressoes', $h28, $hoje); $cl = soma('meta_ads', 'cliques', $h28, $hoje);
        if ($imp > 0) $add('Anúncios', 'CTR dos anúncios', faixa($cl / $imp * 100, REF['ctr_ads']), pct($cl / $imp * 100), 'Cliques por impressão.', $cl / $imp * 100 < 1.5 ? 'Teste criativos novos: vídeo com rosto, legenda grande e dor específica ("MEI: seu DAS atrasou?").' : 'Criativo funcionando.');
        $cli = (int)q("SELECT COUNT(*) FROM pc_clientes WHERE COALESCE(inicio, DATE(criado_em)) >= ?", [$h28])->fetchColumn();
        if ($cli) $add('Anúncios', 'Custo por cliente (CAC aprox.)', 'info', brl($g / $cli), "Gasto em anúncio ÷ $cli cliente(s) novo(s) no período (aproximação: considera todo cliente novo).", 'Compare com o honorário: o ideal é recuperar o CAC em até 3 meses.');
    }

    // ---------------- SAUDE DOS DADOS ----------------
    foreach (q("SELECT fonte, MAX(CASE WHEN ok=1 THEN quando END) ok FROM pc_sync_log GROUP BY fonte")->fetchAll() as $s)
        if ((!$s['ok'] && $s['fonte'] !== 'instagram') || ($s['ok'] && strtotime($s['ok']) < strtotime('-2 days')))
            $add('Dados', 'Fonte ' . $s['fonte'], 'ruim', $s['ok'] ? 'parada desde ' . date('d/m', strtotime($s['ok'])) : 'nunca sincronizou', 'Os números dessa fonte estão desatualizados.', 'Abra a aba Status e veja o erro.');

    return $d;
}

function nota_area(array $itens): ?int
{
    $v = ['bom' => 100, 'atencao' => 50, 'ruim' => 0];
    $s = array_filter(array_map(fn($i) => $v[$i['st']] ?? null, $itens), fn($x) => $x !== null);
    return $s ? (int)round(array_sum($s) / count($s)) : null;
}

/** Texto compacto para colar no Claude quando quiser otimizar (economiza tokens). */
function resumo_para_ia(array $diag): string
{
    $per = periodo('30d');
    $a = numeros($per['de'], $per['ate']); $b = numeros($per['de_ant'], $per['ate_ant']);
    $t = "CONTEXTO: escritório de contabilidade digital (Contabilizado Digital). Dados dos últimos 30 dias vs 30 anteriores.\n";
    $t .= sprintf("NÚMEROS: receita %s (ant %s) | despesa %s | lucro %s | clientes ativos %d | MRR %s | seguidores novos IG %d TT %d | views TT %d | visitas site %d | cliques Google %d | cliques WhatsApp %d | gasto ads %s\n",
        brl($a['receita']), brl($b['receita']), brl($a['despesa']), brl($a['lucro']), clientes_ativos(), brl(mrr()), $a['seg_ig'], $a['seg_tt'], $a['views_tt'], $a['sessoes'], $a['busca_cliques'], $a['wa'], brl($a['ads_gasto']));
    $t .= "DIAGNÓSTICO (regras):\n";
    foreach ($diag as $area => $itens) foreach ($itens as $i)
        if ($i['st'] !== 'info' || $area !== 'Dados') $t .= "- [$area] {$i['nome']}: " . strip_tags($i['valor']) . " ({$i['st']})\n";
    $op = oportunidades_busca();
    if ($op['quase']) $t .= 'TERMOS QUASE NA 1ª PÁGINA: ' . implode('; ', array_map(fn($x) => $x['termo'] . ' (pos ' . n1($x['pos']) . ', ' . n0($x['impr']) . ' impr)', array_slice($op['quase'], 0, 6))) . "\n";
    $pautas = pautas_sem_conteudo(10);
    if ($pautas) $t .= 'BUSCAS DO PÚBLICO SEM CONTEÚDO MEU: ' . implode('; ', array_column($pautas, 'termo')) . "\n";
    $top = q("SELECT fonte, legenda, views, curtidas, comentarios, compartilhamentos FROM pc_posts WHERE data >= DATE_SUB(NOW(), INTERVAL 30 DAY) ORDER BY (curtidas+comentarios+compartilhamentos+salvos) DESC LIMIT 3")->fetchAll();
    foreach ($top as $p) $t .= "TOP POST {$p['fonte']}: \"" . mb_strimwidth(trim((string)$p['legenda']), 0, 80, '…') . "\" ({$p['views']} views, {$p['curtidas']} curt, {$p['comentarios']} coment)\n";
    return $t . "PEDIDO: com base nisso, me diga as 5 ações de maior impacto para esta semana e 5 ideias de post.";
}
