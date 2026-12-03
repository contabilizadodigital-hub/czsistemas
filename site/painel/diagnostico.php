<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/metricas.php';
require __DIR__ . '/lib/projecao.php';
require __DIR__ . '/lib/tendencias.php';
require __DIR__ . '/lib/diagnostico.php';
exigir_login();

$diag = diagnostico();
$rotSt = ['bom' => 'bom', 'atencao' => 'atenção', 'ruim' => 'ruim', 'info' => 'info'];
$todos = array_merge(...array_values($diag ?: [[]]));
$prior = array_values(array_filter(array_merge(...array_map(fn($a, $it) => array_map(fn($i) => $i + ['area' => $a], $it), array_keys($diag), $diag ?: [])), fn($i) => $i['st'] === 'ruim'));

cabecalho('Diagnóstico');
?>
<main>
  <div class="cab"><div><h1>Diagnóstico</h1><div class="mut peq">Leitura automática dos últimos 28 dias / 3 meses, feita por regras, sem gastar token. Verde = bom · amarelo = atenção · vermelho = agir.</div></div></div>

  <div class="kpis">
  <?php foreach ($diag as $area => $itens): $nota = nota_area($itens); ?>
    <a class="kpi" href="#a-<?= md5($area) ?>" style="text-decoration:none;color:inherit"><div class="r"><?= h($area) ?></div>
      <div class="nota" style="color:var(<?= $nota === null ? '--mut' : ($nota >= 70 ? '--bom' : ($nota >= 40 ? '--ink' : '--ruim')) ?>)"><?= $nota === null ? '—' : $nota ?></div>
      <div class="d"><?= count(array_filter($itens, fn($i) => $i['st'] === 'ruim')) ?> a corrigir · <?= count(array_filter($itens, fn($i) => $i['st'] === 'bom')) ?> ok</div></a>
  <?php endforeach ?>
  </div>

  <?php if ($prior): ?>
  <section class="card" style="margin-top:12px"><h2>Prioridades (o que está vermelho)</h2><ol style="margin:0;padding-left:20px">
    <?php foreach ($prior as $i): ?><li style="margin:4px 0"><b><?= h($i['area']) ?> · <?= h($i['nome']) ?>:</b> <?= h($i['acao']) ?></li><?php endforeach ?></ol></section>
  <?php endif ?>

  <div class="grade">
  <?php foreach ($diag as $area => $itens): ?>
    <section class="card" id="a-<?= md5($area) ?>"><h2><?= h($area) ?></h2><div class="diag">
    <?php foreach ($itens as $i): ?>
      <div class="item"><div class="st <?= $i['st'] ?>"></div>
        <div class="t"><?= h($i['nome']) ?> <span><?= h($i['valor']) ?> <span class="selo <?= $i['st'] ?>"><?= $rotSt[$i['st']] ?></span></span></div>
        <div class="mut peq"><?= h($i['porque']) ?></div>
        <div class="a"><b>→</b> <?= h($i['acao']) ?></div></div>
    <?php endforeach ?></div></section>
  <?php endforeach ?>
  </div>

  <section class="card" style="margin-top:12px"><h2>Quer ir mais fundo com o Claude?</h2>
    <p class="peq mut">Copie este resumo e cole numa conversa. É curto de propósito: o Claude recebe só o essencial e gasta poucos tokens para te devolver ações e ideias de post.</p>
    <textarea class="ia" readonly id="ia"><?= h(resumo_para_ia($diag)) ?></textarea>
    <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('ia').value);this.textContent='Copiado!'">Copiar resumo</button>
  </section>
</main>
<?php rodape();
