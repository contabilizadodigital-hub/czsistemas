<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/tendencias.php';
exigir_login();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_ok();
    @set_time_limit(300);
    flash('Atualizado: ' . sincronizar_tendencias(true));
    header('Location: tendencias.php');
    exit;
}
$op = oportunidades_busca();
$pautas = pautas_sem_conteudo(20);
$cal = calendario_fiscal(60);
$br = q("SELECT termo, extra FROM pc_tendencias WHERE tipo='brasil' ORDER BY coletado_em DESC, id LIMIT 40")->fetchAll();
$br = array_map(fn($x) => $x + (json_decode((string)$x['extra'], true) ?: []), $br);
usort($br, fn($a, $b) => ($b['nicho'] ?? false) <=> ($a['nicho'] ?? false));
$ultB = kv_get('tend_buscas');
$porSem = [];
foreach (q("SELECT semente, termo FROM pc_tendencias WHERE tipo='busca' ORDER BY semente, id")->fetchAll() as $t) $porSem[$t['semente']][] = $t['termo'];
$gq = fn($t) => 'https://www.google.com/search?q=' . urlencode($t);

cabecalho('Tendências');
?>
<main>
  <?= flash() ?>
  <div class="cab"><div><h1>Tendências e pautas</h1><div class="mut peq">O que está chamando atenção no Google e o que o seu público procura. Atualiza sozinho (Trends: todo dia · buscas do público: toda semana<?= $ultB ? ', última ' . date('d/m', strtotime($ultB)) : '' ?>).</div></div>
    <form method="post"><?= csrf_campo() ?><button class="sec" onclick="this.textContent='Buscando… (~30s)'">Atualizar agora</button></form></div>

  <div class="grade">
    <section class="card"><h2>📅 Assuntos da vez (calendário fiscal)</h2>
      <?php if (!$cal): ?><div class="vazio">Nada nos próximos 60 dias.</div><?php else: ?><table>
      <?php foreach ($cal as [$ts, $t, $p]): ?><tr><td class="n" style="text-align:left"><b><?= date('d/m', $ts) ?></b></td><td><b><?= h($t) ?></b><br><span class="peq mut">Pauta: <?= h($p) ?></span></td></tr><?php endforeach ?>
      </table><p class="peq mut">Datas típicas. Confira o calendário oficial do ano, porque prazos podem ser prorrogados.</p><?php endif ?></section>

    <section class="card"><h2>🔥 Em alta no Brasil agora</h2>
      <?php if (!$br): ?><div class="vazio">Clique em "Atualizar agora".</div><?php else: ?><div class="rol" style="max-height:420px;overflow-y:auto"><table>
      <?php foreach ($br as $t): ?><tr><td><?= !empty($t['nicho']) ? '<span class="selo bom">seu nicho</span> ' : '' ?><a href="<?= h($gq($t['termo'])) ?>" target="_blank" rel="noopener"><?= h($t['termo']) ?></a>
        <?php if (!empty($t['noticia'])): ?><br><span class="peq mut"><?= h(mb_strimwidth($t['noticia'], 0, 110, '…')) ?></span><?php endif ?></td><td class="n peq"><?= h($t['trafego'] ?? '') ?></td></tr><?php endforeach ?>
      </table></div><p class="peq mut">Os marcados como "seu nicho" falam de imposto, MEI, empresa, INSS etc. São bons para um post rápido de "o que muda pra você".</p><?php endif ?></section>
  </div>

  <div class="grade">
    <section class="card"><h2>💡 Pautas: o público busca e você ainda não aparece</h2>
      <?php if (!$pautas): ?><div class="vazio">Clique em "Atualizar agora" para coletar.</div><?php else: ?><table><tr><th>Busca</th><th>Assunto</th></tr>
      <?php foreach ($pautas as $p): ?><tr><td><a href="<?= h($gq($p['termo'])) ?>" target="_blank" rel="noopener"><?= h($p['termo']) ?></a> <?= $p['novo'] ? '<span class="selo atencao">nova</span>' : '' ?></td><td class="peq mut"><?= h($p['semente']) ?></td></tr><?php endforeach ?>
      </table><p class="peq mut">Vindas do autocompletar do Google: são as frases que as pessoas mais digitam. "Nova" = apareceu nas últimas 2 semanas. Cada uma vale um post e um artigo no blog.</p><?php endif ?></section>

    <section class="card"><h2>🎯 Quase na 1ª página do Google</h2>
      <?php if (!$op['quase']): ?><div class="vazio">Nenhum termo entre as posições 8 e 20 com volume relevante.</div><?php else: ?><div class="rol"><table><tr><th>Termo</th><th class="n">Posição</th><th class="n">Aparições</th></tr>
      <?php foreach ($op['quase'] as $x): ?><tr><td><?= h($x['termo']) ?></td><td class="n"><?= n1($x['pos']) ?></td><td class="n"><?= n0($x['impr']) ?></td></tr><?php endforeach ?></table></div>
      <p class="peq"><b>→</b> Atualize a página que aparece para esse termo: use o termo no título e no 1º parágrafo, inclua um FAQ e coloque links para ela a partir de outras páginas.</p><?php endif ?></section>
  </div>

  <div class="grade">
    <section class="card"><h2>📈 Termos crescendo no seu Google</h2>
      <?php if (!$op['alta']): ?><div class="vazio">Nenhum termo com alta forte nas últimas 2 semanas.</div><?php else: ?><table><tr><th>Termo</th><th class="n">Crescimento</th><th class="n">Posição</th></tr>
      <?php foreach ($op['alta'] as $x): ?><tr><td><?= h($x['termo']) ?></td><td class="n"><?= $x['cresc'] === null ? 'novo' : '+' . n0($x['cresc']) . '%' ?></td><td class="n"><?= n1($x['pos']) ?></td></tr><?php endforeach ?></table>
      <p class="peq"><b>→</b> A demanda está subindo: faça um post e um story sobre esse assunto esta semana.</p><?php endif ?></section>

    <section class="card"><h2>✏️ Aparece bem mas ninguém clica</h2>
      <?php if (!$op['ctr']): ?><div class="vazio">Nenhum caso relevante. Seus títulos estão funcionando.</div><?php else: ?><table><tr><th>Termo</th><th class="n">Posição</th><th class="n">CTR</th><th class="n">Esperado</th></tr>
      <?php foreach ($op['ctr'] as $x): ?><tr><td><?= h($x['termo']) ?></td><td class="n"><?= n1($x['pos']) ?></td><td class="n"><?= n1($x['ctr']) ?>%</td><td class="n">~<?= $x['esperado'] ?>%</td></tr><?php endforeach ?></table>
      <p class="peq"><b>→</b> Reescreva o título e a meta descrição dessa página: benefício, número e ano.</p><?php endif ?></section>
  </div>

  <?php if ($porSem): ?>
  <section class="card" style="margin-top:12px"><h2>Tudo que o público digita, por assunto</h2><div class="dupla">
    <?php foreach ($porSem as $s => $ts): ?><div><b><?= h($s) ?></b><div class="peq mut"><?= h(implode(' · ', array_slice(array_unique($ts), 0, 25))) ?></div></div><?php endforeach ?>
  </div><p class="peq mut">Monitore outros assuntos em <code>palavras_chave</code> no config.php.</p></section>
  <?php endif ?>
</main>
<?php rodape();
