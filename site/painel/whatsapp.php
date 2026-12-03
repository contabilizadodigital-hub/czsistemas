<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
exigir_login();
$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
$base = ($https ? 'https' : 'http') . '://' . ($_SERVER['HTTP_HOST'] ?? 'seusite') . rtrim(dirname($_SERVER['SCRIPT_NAME']), '/\\') . '/wa.php';
$sugest = ['instagram-bio' => 'Link da bio do Instagram', 'instagram-stories' => 'Link nos stories', 'instagram-direct' => 'Resposta automática no direct',
    'site-botao' => 'Botão flutuante do site', 'site-contato' => 'Página de contato', 'tiktok-bio' => 'Bio do TikTok',
    'google-meu-negocio' => 'Perfil do Google', 'anuncio-meta' => 'Anúncio Face/Insta', 'email' => 'Assinatura de e-mail'];
$stats = q('SELECT origem, COUNT(*) n, MAX(quando) ult FROM pc_wa_cliques WHERE quando >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY origem ORDER BY n DESC')->fetchAll();
$recent = q('SELECT * FROM pc_wa_cliques ORDER BY id DESC LIMIT 15')->fetchAll();
cabecalho('Links WhatsApp');
?>
<main>
  <h1>Links rastreados do WhatsApp</h1>
  <p class="mut">Troque o link do WhatsApp em cada lugar pelo link correspondente abaixo. A pessoa cai direto no seu WhatsApp, e o painel conta de onde ela veio.</p>
  <div class="dupla">
    <section class="card"><h2>Seus links</h2><div class="rol"><table>
      <?php foreach ($sugest as $o => $n): ?><tr><td><?= h($n) ?><br><code><?= h($base . '?o=' . $o) ?></code></td>
        <td class="n"><button class="mini sec" type="button" onclick="navigator.clipboard.writeText('<?= h($base . '?o=' . $o) ?>');this.textContent='copiado'">copiar</button></td></tr><?php endforeach ?>
    </table></div>
    <p class="peq mut">Precisa de outro? Use <code>?o=nome-da-origem</code> (letras, números e hífen). Para campanha, acrescente <code>&amp;c=black-friday</code>.</p></section>

    <section class="card"><h2>Site: rastrear todos os botões de uma vez</h2>
      <p class="peq">Cole este código antes do <code>&lt;/body&gt;</code> do site (ou no plugin de "scripts no rodapé" do WordPress). Ele converte sozinho todos os links do WhatsApp do site para o link rastreado, e registra de qual página veio.</p>
<pre>&lt;script&gt;
document.querySelectorAll('a[href*="wa.me"],a[href*="api.whatsapp.com"]').forEach(function(a){
  try{var u=new URL(a.href),t=u.searchParams.get('text')||'';
  var pg=(location.pathname.replace(/\W+/g,'-').replace(/^-|-$/g,'')||'home').slice(0,40);
  a.href='<?= h($base) ?>?o=site-'+pg+(t?'&amp;m='+encodeURIComponent(t):'');}catch(e){}
});
&lt;/script&gt;</pre>
    </section>
  </div>
  <div class="dupla" style="margin-top:12px">
    <section class="card"><h2>Últimos 30 dias por origem</h2>
      <?php if (!$stats): ?><div class="vazio">Nenhum clique ainda.</div><?php else: ?><table><tr><th>Origem</th><th class="n">Cliques</th><th class="n">Último</th></tr>
      <?php foreach ($stats as $s): ?><tr><td><?= h($s['origem']) ?></td><td class="n"><?= n0($s['n']) ?></td><td class="n"><?= date('d/m H:i', strtotime($s['ult'])) ?></td></tr><?php endforeach ?></table><?php endif ?></section>
    <section class="card"><h2>Cliques recentes</h2>
      <?php if (!$recent): ?><div class="vazio">—</div><?php else: ?><table><tr><th>Quando</th><th>Origem</th><th>Campanha</th></tr>
      <?php foreach ($recent as $r): ?><tr><td><?= date('d/m H:i', strtotime($r['quando'])) ?></td><td><?= h($r['origem']) ?></td><td><?= h($r['campanha']) ?></td></tr><?php endforeach ?></table><?php endif ?></section>
  </div>
</main>
<?php rodape();
