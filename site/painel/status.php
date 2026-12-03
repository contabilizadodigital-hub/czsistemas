<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
exigir_login();
$fontes = require __DIR__ . '/lib/fontes.php';
$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
$url = ($https ? 'https' : 'http') . '://' . ($_SERVER['HTTP_HOST'] ?? 'seusite') . rtrim(dirname($_SERVER['SCRIPT_NAME']), '/\\') . '/sync.php';
$chaveOk = cfg('windsor_api_key') && !str_contains((string)cfg('windsor_api_key'), 'COLE_');
$tokOk = strlen((string)cfg('cron_token')) >= 16 && !str_contains((string)cfg('cron_token'), 'TROQUE');
cabecalho('Status');
?>
<main>
  <?= flash() ?>
  <div class="cab"><div><h1>Status das integrações</h1><div class="mut peq">A sincronização roda sozinha 1x por dia pelo cron do cPanel. Puxa os últimos 35 dias e corrige números que as redes atualizam depois.</div></div>
    <form method="post" action="sync.php"><?= csrf_campo() ?><button onclick="this.textContent='Sincronizando… (até 2 min)'">Sincronizar agora</button></form></div>

  <section class="card"><h2>Fontes</h2><div class="rol"><table><tr><th>Fonte</th><th>Última tentativa</th><th>Situação</th><th>Último sucesso</th></tr>
  <?php foreach ($fontes as $k => $f):
      $u = q('SELECT * FROM pc_sync_log WHERE fonte=? ORDER BY id DESC LIMIT 1', [$k])->fetch();
      $ok = q('SELECT MAX(quando) FROM pc_sync_log WHERE fonte=? AND ok=1', [$k])->fetchColumn(); ?>
    <tr><td><b><?= h($f['nome']) ?></b><br><span class="mut peq"><?= h($f['connector']) ?></span></td>
      <td><?= $u ? date('d/m H:i', strtotime($u['quando'])) : '—' ?></td>
      <td><?php if (!$u): ?><span class="tag">nunca rodou</span><?php elseif ($u['ok']): ?><span class="tag ok">ok · <?= n0($u['linhas']) ?> valores</span>
          <?php else: ?><span class="tag pend">erro</span><br><span class="peq"><?= h(mb_strimwidth($u['mensagem'], 0, 220, '…')) ?></span>
          <?php if (stripos($u['mensagem'], 'account') !== false || stripos($u['mensagem'], 'configured') !== false): ?><br><a class="peq" href="https://onboard.windsor.ai?datasource=<?= h($f['connector']) ?>" target="_blank" rel="noopener">conectar no Windsor →</a><?php endif ?>
          <?php endif ?></td>
      <td><?= $ok ? date('d/m H:i', strtotime($ok)) : '—' ?></td></tr>
  <?php endforeach ?></table></div></section>

  <div class="dupla" style="margin-top:12px">
    <section class="card"><h2>Checklist</h2><ul>
      <li><?= $chaveOk ? '✅' : '❌' ?> Chave da API do Windsor no <code>config.php</code></li>
      <li><?= $tokOk ? '✅' : '❌' ?> <code>cron_token</code> definido (16+ caracteres)</li>
      <li><?= preg_match('/^55\d{10,11}$/', (string)cfg('whatsapp_numero')) ? '✅' : '❌' ?> Número do WhatsApp</li>
      <li><?= cfg('email_resumo') ? '✅' : '➖' ?> Resumo semanal por e-mail <?= cfg('email_resumo') ? '(' . h(cfg('email_resumo')) . ')' : '(desligado)' ?></li>
    </ul></section>
    <section class="card"><h2>Cron do cPanel (1x por dia)</h2>
      <p class="peq">cPanel → <b>Trabalhos Cron</b> → "Uma vez por dia" → comando:</p>
      <pre>php <?= h(__DIR__) ?>/sync.php &gt;/dev/null 2&gt;&amp;1</pre>
      <p class="peq">Se a hospedagem não aceitar <code>php</code> no cron, use:</p>
      <pre>wget -q -O /dev/null "<?= h($url) ?>?token=SEU_CRON_TOKEN"</pre>
    </section>
  </div>
</main>
<?php rodape();
