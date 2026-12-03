<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/metricas.php';
exigir_login();

$per = periodo((string)($_GET['p'] ?? '30d'));
$a = numeros($per['de'], $per['ate']);
$b = numeros($per['de_ant'], $per['ate_ant']);
$ins = insights($a, $b, $per);
$pend = a_receber();

function kpi(string $rot, string $valor, ?float $atual = null, ?float $ant = null, bool $bomSubir = true, string $obs = ''): string
{
    $d = '';
    if ($atual !== null) {
        $v = variacao($atual, (float)$ant);
        if ($v === null) $d = '<span class="up">novo</span> vs. período anterior';
        elseif (abs($v) < 0.5) $d = 'igual ao período anterior';
        else {
            $cls = ($v > 0) === $bomSubir ? 'up' : 'dn';
            $d = '<span class="' . $cls . '">' . ($v > 0 ? '▲ ' : '▼ ') . n0(abs($v)) . '%</span> vs. período anterior';
        }
    }
    if ($obs) $d = $obs;
    return '<div class="kpi"><div class="r">' . h($rot) . '</div><div class="v">' . $valor . '</div><div class="d">' . $d . '</div></div>';
}

// series diarias
$dias = array_keys(serie('site', 'sessoes', $per['de'], $per['ate']));
$rot = array_map(fn($d) => date('d/m', strtotime($d)), $dias);
$wa = array_fill_keys($dias, 0);
foreach (q('SELECT DATE(quando) d, COUNT(*) n FROM pc_wa_cliques WHERE quando BETWEEN ? AND ? GROUP BY d',
    [$per['de'] . ' 00:00:00', $per['ate'] . ' 23:59:59']) as $l) $wa[$l['d']] = (int)$l['n'];
$segIg = serie('instagram', 'seguidores_novos', $per['de'], $per['ate']);
$segTt = serie('tiktok', 'seguidores_novos', $per['de'], $per['ate']);
$fin12 = serie_mensal_fin(12);
$meses = ['01'=>'jan','02'=>'fev','03'=>'mar','04'=>'abr','05'=>'mai','06'=>'jun','07'=>'jul','08'=>'ago','09'=>'set','10'=>'out','11'=>'nov','12'=>'dez'];
$cat = q("SELECT categoria, SUM(valor) v FROM pc_lancamentos WHERE tipo='despesa' AND status='pago' AND data BETWEEN ? AND ?
          GROUP BY categoria ORDER BY v DESC LIMIT 8", [$per['de'], $per['ate']])->fetchAll();

$graf = [
    'trafego' => ['tipo' => 'line', 'rotulos' => $rot, 'series' => [
        ['nome' => 'Visitas no site', 'dados' => array_values(serie('site', 'sessoes', $per['de'], $per['ate']))],
        ['nome' => 'Cliques WhatsApp', 'dados' => array_values($wa)]]],
    'seguidores' => ['tipo' => 'bar', 'rotulos' => $rot, 'series' => array_values(array_filter([
        fonte_tem_dados('instagram') ? ['nome' => 'Instagram', 'dados' => array_values($segIg)] : null,
        ['nome' => 'TikTok', 'dados' => array_values($segTt)]]))],
    'fin' => ['tipo' => 'bar', 'dinheiro' => true, 'rotulos' => array_map(fn($m) => $meses[substr($m, 5)] . '/' . substr($m, 2, 2), array_keys($fin12)),
        'series' => [['nome' => 'Receita', 'dados' => array_column($fin12, 'receita')], ['nome' => 'Despesa', 'dados' => array_column($fin12, 'despesa')]]],
    'cat' => ['tipo' => 'bar', 'horizontal' => true, 'dinheiro' => true, 'rotulos' => array_column($cat, 'categoria'),
        'series' => [['nome' => 'Despesa', 'dados' => array_map('floatval', array_column($cat, 'v'))]]],
];

$deH = $per['de'] . ' 00:00:00'; $ateH = $per['ate'] . ' 23:59:59';
$posts = q('SELECT *, (curtidas+comentarios+compartilhamentos+salvos) eng FROM pc_posts WHERE data BETWEEN ? AND ? ORDER BY eng DESC, views DESC LIMIT 10', [$deH, $ateH])->fetchAll();
$waOrig = q('SELECT origem, COUNT(*) n FROM pc_wa_cliques WHERE quando BETWEEN ? AND ? GROUP BY origem ORDER BY n DESC LIMIT 10', [$deH, $ateH])->fetchAll();
$siteOrig = top_dimensao('site', 'sessoes_origem', $per['de'], $per['ate']);
$termos = q("SELECT dimensao, SUM(CASE WHEN metrica='cliques_termo' THEN valor END) c, SUM(CASE WHEN metrica='impressoes_termo' THEN valor END) i
             FROM pc_metricas WHERE fonte='busca' AND metrica IN ('cliques_termo','impressoes_termo') AND data BETWEEN ? AND ?
             GROUP BY dimensao ORDER BY c DESC, i DESC LIMIT 10", [$per['de'], $per['ate']])->fetchAll();
$camp = top_dimensao('meta_ads', 'gasto', $per['de'], $per['ate'], 6);
$ult = q('SELECT MAX(quando) FROM pc_sync_log WHERE ok=1')->fetchColumn();
$segTotIg = ultimo('instagram', 'seguidores_total', $per['ate']);
$segTotTt = ultimo('tiktok', 'seguidores_total', $per['ate']);

cabecalho('Visão geral');
?>
<main>
  <div class="cab">
    <div><h1>Visão geral</h1>
      <div class="mut peq"><?= h($per['nome']) ?> · <?= date('d/m', strtotime($per['de'])) ?> a <?= date('d/m/Y', strtotime($per['ate'])) ?>
        · comparado com <?= date('d/m', strtotime($per['de_ant'])) ?>–<?= date('d/m', strtotime($per['ate_ant'])) ?>
        · dados das redes de <?= $ult ? date('d/m H:i', strtotime($ult)) : 'nunca (rode a sincronização)' ?></div></div>
    <nav class="pills">
      <?php foreach (['7d' => '7 dias', '30d' => '30 dias', 'mes' => 'Este mês', 'mes_ant' => 'Mês passado', '90d' => '90 dias'] as $k => $n): ?>
        <a href="?p=<?= $k ?>"<?= $per['p'] === $k ? ' class="on"' : '' ?>><?= $n ?></a>
      <?php endforeach ?>
    </nav>
  </div>

  <section class="card"><h2>O que mudou</h2>
    <?php if ($ins): ?><ul class="ins"><?php foreach ($ins as [$t, $txt]): ?><li class="<?= $t ?>"><?= h($txt) ?></li><?php endforeach ?></ul>
    <?php else: ?><div class="vazio">Sem mudanças relevantes neste período.</div><?php endif ?>
  </section>

  <div class="grupo">Financeiro</div>
  <div class="kpis">
    <?= kpi('Receita recebida', brl($a['receita']), $a['receita'], $b['receita']) ?>
    <?= kpi('Despesas pagas', brl($a['despesa']), $a['despesa'], $b['despesa'], false) ?>
    <?= kpi('Lucro', brl($a['lucro']), $a['lucro'], $b['lucro'], true) ?>
    <?= kpi('Margem', n1($a['margem']) . '%', null, null, true, 'lucro ÷ receita') ?>
    <?= kpi('Honorários vencidos', brl(array_sum(array_column($pend, 'valor'))), null, null, true, count($pend) . ' cobrança(s) em aberto') ?>
  </div>

  <div class="grupo">Redes sociais</div>
  <div class="kpis">
    <?= kpi('Seguidores novos', n0($a['seg_ig'] + $a['seg_tt']), $a['seg_ig'] + $a['seg_tt'], $b['seg_ig'] + $b['seg_tt']) ?>
    <?= kpi('Seguidores hoje', ($segTotIg !== null ? 'IG ' . n0($segTotIg) . ' · ' : '') . 'TT ' . n0($segTotTt ?? 0), null, null, true, 'total atual por rede') ?>
    <?= fonte_tem_dados('instagram') ? kpi('Alcance Instagram', n0($a['alcance_ig']), $a['alcance_ig'], $b['alcance_ig'])
        : kpi('Instagram', '—', null, null, true, '<a href="status.php">conectar no Windsor</a>') ?>
    <?= kpi('Views TikTok', n0($a['views_tt']), $a['views_tt'], $b['views_tt']) ?>
    <?= kpi('Interações', n0($a['interacoes']), $a['interacoes'], $b['interacoes']) ?>
    <?= kpi('Posts novos', n0($a['novos_posts']), $a['novos_posts'], $b['novos_posts']) ?>
  </div>

  <div class="grupo">Site, Google e contatos</div>
  <div class="kpis">
    <?= kpi('Cliques no WhatsApp', n0($a['wa']), $a['wa'], $b['wa']) ?>
    <?= kpi('Visitas no site', n0($a['sessoes']), $a['sessoes'], $b['sessoes']) ?>
    <?= kpi('Visitantes novos', n0($a['usuarios_novos']), $a['usuarios_novos'], $b['usuarios_novos']) ?>
    <?= kpi('Cliques do Google', n0($a['busca_cliques']), $a['busca_cliques'], $b['busca_cliques']) ?>
    <?= kpi('Aparições no Google', n0($a['busca_impr']), $a['busca_impr'], $b['busca_impr']) ?>
    <?= kpi('Google Meu Negócio', n0($a['gmb_acoes']) . ' ações', $a['gmb_acoes'], $b['gmb_acoes'], true) ?>
    <?= kpi('Gasto em anúncios', brl($a['ads_gasto']), $a['ads_gasto'], $b['ads_gasto'], false) ?>
    <?= kpi('Custo por lead/conversa', $a['ads_leads'] > 0 ? brl($a['ads_cpl']) : '—', $a['ads_leads'] > 0 ? $a['ads_cpl'] : null, $b['ads_cpl'], false) ?>
  </div>

  <div class="grade">
    <section class="card"><h2>Visitas no site × cliques no WhatsApp, por dia</h2><div class="graf"><canvas data-g="trafego" aria-label="Visitas e cliques no WhatsApp por dia"></canvas></div></section>
    <section class="card"><h2>Seguidores novos por dia</h2><div class="graf"><canvas data-g="seguidores" aria-label="Seguidores novos por dia"></canvas></div></section>
    <section class="card"><h2>Receita × despesa (12 meses)</h2><div class="graf"><canvas data-g="fin" aria-label="Receita e despesa por mês"></canvas></div></section>
    <section class="card"><h2>Despesas por categoria</h2>
      <?php if ($cat): ?><div class="graf"><canvas data-g="cat" aria-label="Despesas por categoria"></canvas></div>
      <?php else: ?><div class="vazio">Nenhuma despesa no período. <a href="importar.php">Importe o extrato</a>.</div><?php endif ?></section>
  </div>

  <div class="grade">
    <section class="card"><h2>Melhores posts do período</h2>
      <?php if ($posts): ?><div class="rol"><table><tr><th></th><th>Post</th><th class="n">Views</th><th class="n">Curt.</th><th class="n">Coment.</th><th class="n">Compart.</th></tr>
      <?php foreach ($posts as $p): ?><tr>
        <td><?= $p['thumb'] ? '<img class="thumb" loading="lazy" referrerpolicy="no-referrer" src="' . h($p['thumb']) . '" alt="">' : '' ?></td>
        <td><span class="tag"><?= $p['fonte'] === 'tiktok' ? 'TikTok' : 'Instagram' ?></span> <?= date('d/m', strtotime($p['data'])) ?><br>
          <?= $p['link'] ? '<a href="' . h($p['link']) . '" target="_blank" rel="noopener">' : '' ?><?= h(mb_strimwidth(trim((string)$p['legenda']) ?: 'sem legenda', 0, 70, '…')) ?><?= $p['link'] ? '</a>' : '' ?></td>
        <td class="n"><?= n0($p['views']) ?></td><td class="n"><?= n0($p['curtidas']) ?></td><td class="n"><?= n0($p['comentarios']) ?></td><td class="n"><?= n0($p['compartilhamentos']) ?></td></tr>
      <?php endforeach ?></table></div>
      <?php else: ?><div class="vazio">Nenhum post publicado neste período.</div><?php endif ?></section>

    <section class="card"><h2>De onde vêm os cliques no WhatsApp</h2>
      <?php if ($waOrig): ?><table><tr><th>Origem</th><th class="n">Cliques</th></tr>
      <?php foreach ($waOrig as $o): ?><tr><td><?= h($o['origem']) ?></td><td class="n"><?= n0($o['n']) ?></td></tr><?php endforeach ?></table>
      <?php else: ?><div class="vazio">Ainda sem cliques registrados. Troque os botões do WhatsApp pelos <a href="whatsapp.php">links rastreados</a>.</div><?php endif ?></section>
  </div>

  <div class="grade">
    <section class="card"><h2>De onde vêm as visitas do site</h2>
      <?php if ($siteOrig): ?><table><tr><th>Origem / meio</th><th class="n">Visitas</th></tr>
      <?php foreach ($siteOrig as $o): ?><tr><td><?= h($o['dimensao']) ?></td><td class="n"><?= n0($o['v']) ?></td></tr><?php endforeach ?></table>
      <?php else: ?><div class="vazio">Sem dados do GA4 ainda.</div><?php endif ?></section>
    <section class="card"><h2>O que as pessoas buscam no Google</h2>
      <?php if ($termos): ?><div class="rol"><table><tr><th>Termo</th><th class="n">Cliques</th><th class="n">Aparições</th></tr>
      <?php foreach ($termos as $t): ?><tr><td><?= h($t['dimensao']) ?></td><td class="n"><?= n0($t['c']) ?></td><td class="n"><?= n0($t['i']) ?></td></tr><?php endforeach ?></table></div>
      <?php else: ?><div class="vazio">Sem dados do Search Console ainda.</div><?php endif ?></section>
  </div>

  <?php if ($camp): ?>
  <div class="grade"><section class="card"><h2>Campanhas de anúncio (Meta)</h2><div class="rol"><table><tr><th>Campanha</th><th class="n">Gasto</th></tr>
    <?php foreach ($camp as $c): ?><tr><td><?= h($c['dimensao']) ?></td><td class="n"><?= brl($c['v']) ?></td></tr><?php endforeach ?></table></div></section></div>
  <?php endif ?>
</main>
<script>window.PAINEL = <?= json_encode($graf, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) ?>;</script>
<script src="assets/chart.umd.js"></script>
<script src="assets/app.js?v=1"></script>
<?php rodape();
