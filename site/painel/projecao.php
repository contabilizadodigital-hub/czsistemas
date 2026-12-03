<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/metricas.php';
require __DIR__ . '/lib/projecao.php';
exigir_login();

$prev = previsao_mes();
$proj = projecao(6);
$prem = premissas();
$meses = ['01'=>'jan','02'=>'fev','03'=>'mar','04'=>'abr','05'=>'mai','06'=>'jun','07'=>'jul','08'=>'ago','09'=>'set','10'=>'out','11'=>'nov','12'=>'dez'];
$rot = fn($m) => $meses[substr($m, 5)] . '/' . substr($m, 2, 2);

$hist = array_slice($proj['hist'], -7, null, true);
array_pop($hist); // mes atual entra como previsao
$labels = array_merge(array_map($rot, array_keys($hist)), [$rot(date('Y-m')) . '*'], array_map($rot, array_keys($proj['meses'])));
$nh = count($hist);
$real = array_merge(array_column($hist, 'receita'), array_fill(0, 7, null));
$contr = array_merge(array_fill(0, $nh, null), [$prev['receita_prev']], array_column($proj['meses'], 'contratado'));
$tend = $proj['base_meses'] >= 3 ? array_merge(array_fill(0, $nh, null), [$prev['receita_prev']], array_column($proj['meses'], 'tendencia')) : null;
$graf = ['tipo' => 'line', 'dinheiro' => true, 'rotulos' => $labels, 'series' => array_values(array_filter([
    ['nome' => 'Receita realizada', 'dados' => $real],
    ['nome' => $tend ? 'Projeção pela tendência' : 'Projeção (carteira atual)', 'dados' => $tend ?? $contr],
]))];

cabecalho('Projeção');
?>
<main>
  <div class="cab"><div><h1>Projeção e simulador</h1><div class="mut peq">Previsão automática a partir do seu histórico. O simulador embaixo é só para fazer contas: nada do que você digita lá é salvo.</div></div></div>

  <div class="grupo">Fechamento previsto deste mês (dia <?= $prev['dia'] ?> de <?= $prev['dias'] ?>)</div>
  <div class="kpis">
    <div class="kpi"><div class="r">Receita prevista</div><div class="v"><?= brl($prev['receita_prev']) ?></div><div class="d">já recebido <?= brl($prev['recebido']) ?> + a receber <?= brl($prev['a_receber']) ?></div></div>
    <div class="kpi"><div class="r">Despesa prevista</div><div class="v"><?= brl($prev['despesa_prev']) ?></div><div class="d">já pago <?= brl($prev['pago']) ?></div></div>
    <div class="kpi"><div class="r">Lucro previsto</div><div class="v"><?= brl($prev['lucro_prev']) ?></div><div class="d"><?= $prev['base'] ? 'base: média de ' . min(3, $prev['base']) . ' mês(es)' : 'sem histórico: só o que já entrou' ?></div></div>
    <div class="kpi"><div class="r">Inadimplência considerada</div><div class="v"><?= n1($proj['inad']) ?>%</div><div class="d">desconta dos honorários a receber</div></div>
  </div>

  <div class="grade">
    <section class="card"><h2>Receita: realizado e próximos 6 meses</h2><div class="graf"><canvas data-g="proj" aria-label="Receita realizada e projetada"></canvas></div>
      <p class="peq mut">* mês atual = previsão de fechamento. <?= $proj['base_meses'] >= 3
          ? 'A tendência é uma reta ajustada aos últimos ' . $proj['base_meses'] . ' meses (' . ($proj['inclinacao'] >= 0 ? '+' : '') . brl($proj['inclinacao']) . ' por mês).'
          : 'Com menos de 3 meses de histórico, a projeção usa só a carteira atual. Importe extratos antigos para liberar a tendência.' ?></p></section>
    <section class="card"><h2>Próximos meses</h2><div class="rol"><table><tr><th>Mês</th><th class="n">Carteira atual</th><th class="n">Tendência</th><th class="n">Despesa</th></tr>
      <?php foreach ($proj['meses'] as $m => $v): ?><tr><td><?= $rot($m) ?></td><td class="n"><?= brl($v['contratado']) ?></td>
        <td class="n"><?= $v['tendencia'] !== null ? brl($v['tendencia']) : '—' ?></td><td class="n"><?= brl($v['despesa']) ?></td></tr><?php endforeach ?></table></div>
      <p class="peq mut"><b>Carteira atual</b>: honorários ativos menos a inadimplência, mais a média de serviços avulsos. É o piso se nada mudar.<br><b>Tendência</b>: segue o ritmo de crescimento (ou queda) recente.</p></section>
  </div>

  <section class="card" style="margin-top:12px" id="sim">
    <div class="cab" style="margin-bottom:8px"><h2 style="margin:0">Simulador: e se…?</h2><button class="sec mini" type="button" id="restaurar">voltar aos valores reais</button></div>
    <form class="simgrid" onsubmit="return false">
      <label>Clientes hoje<input type="number" step="1" min="0" name="clientes"></label>
      <label>Honorário médio (R$)<input type="number" step="10" min="0" name="ticket"></label>
      <label>Clientes novos por mês<input type="number" step="0.5" min="0" name="novos"></label>
      <label>Cancelamentos (% ao mês)<input type="number" step="0.5" min="0" name="churn"></label>
      <label>Serviços avulsos/mês (R$)<input type="number" step="100" min="0" name="avulsos"></label>
      <label>Despesas fixas/mês (R$)<input type="number" step="100" min="0" name="fixas"></label>
      <label>Marketing/mês (R$)<input type="number" step="50" min="0" name="marketing"></label>
      <label>Imposto (% do faturamento)<input type="number" step="0.5" min="0" name="imposto"></label>
      <label>Reajuste do honorário (%)<input type="number" step="1" name="reajuste"></label>
      <label>Meta de lucro/mês (R$)<input type="number" step="500" min="0" name="meta"></label>
      <label>Meses<select name="meses"><option>6</option><option selected>12</option><option>24</option></select></label>
    </form>
    <div class="kpis" id="simk" style="margin-top:12px"></div>
    <div class="graf" style="margin-top:12px"><canvas id="simg" aria-label="Simulação de receita e lucro"></canvas></div>
    <details style="margin-top:10px"><summary class="peq">Ver mês a mês</summary><div class="rol"><table id="simt"></table></div></details>
    <p class="peq mut">Fórmulas: clientes do mês = anterior × (1 − cancelamento) + novos · receita = clientes × honorário × (1 + reajuste) + avulsos ·
      lucro = receita − imposto − fixas − marketing · CAC = marketing ÷ novos · LTV = honorário líquido ÷ cancelamento.</p>
  </section>
</main>
<script>window.PAINEL = <?= json_encode(['proj' => $graf], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) ?>; window.PREMISSAS = <?= json_encode($prem) ?>;</script>
<script src="assets/chart.umd.js"></script>
<script src="assets/app.js?v=2"></script>
<script src="assets/simulador.js?v=1"></script>
<?php rodape();
