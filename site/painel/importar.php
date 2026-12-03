<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/financeiro.php';
exigir_login();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_ok();
    $acao = $_POST['acao'] ?? '';
    if ($acao === 'importar' && !empty($_FILES['arquivo']['tmp_name']) && is_uploaded_file($_FILES['arquivo']['tmp_name'])) {
        try {
            if ($_FILES['arquivo']['size'] > 5 * 1024 * 1024) throw new RuntimeException('Arquivo maior que 5 MB.');
            $txt = (string)file_get_contents($_FILES['arquivo']['tmp_name']);
            $ofx = stripos($txt, '<STMTTRN>') !== false;
            $linhas = $ofx ? ler_ofx($txt) : ler_csv($txt);
            if (!$linhas) throw new RuntimeException('Nenhuma movimentação encontrada no arquivo.');
            $r = importar_extrato($linhas, $ofx ? 'ofx' : 'csv');
            flash(sprintf('%d lançamento(s) novos, %d honorário(s) baixados automaticamente, %d já existiam (ignorados).', $r['novos'], $r['baixados'], $r['repetidos']));
        } catch (Throwable $e) { flash('Erro: ' . $e->getMessage()); }
    } elseif ($acao === 'regra') {
        $c = trim((string)$_POST['contem']); $cat = trim((string)$_POST['categoria']);
        if ($c !== '' && $cat !== '') q('INSERT INTO pc_regras (contem, categoria, tipo) VALUES (?,?,?)',
            [mb_substr($c, 0, 120), mb_substr($cat, 0, 80), in_array($_POST['tipo'], ['receita', 'despesa'], true) ? $_POST['tipo'] : '']);
        flash('Regra criada.');
    } elseif ($acao === 'apagar_regra') {
        q('DELETE FROM pc_regras WHERE id=?', [(int)$_POST['id']]);
        flash('Regra removida.');
    }
    header('Location: importar.php');
    exit;
}
$regras = q('SELECT * FROM pc_regras ORDER BY categoria, contem')->fetchAll();
$semCat = (int)q("SELECT COUNT(*) FROM pc_lancamentos WHERE categoria IN ('Sem categoria','Outras despesas','Outras receitas') AND origem IN ('ofx','csv')")->fetchColumn();
$cats = array_merge(CATEGORIAS_RECEITA, CATEGORIAS_DESPESA);

cabecalho('Extrato');
?>
<main>
  <?= flash() ?>
  <h1>Importar extrato do banco</h1>
  <p class="mut">No app/internet banking, exporte o extrato em <b>OFX</b> (melhor) ou <b>CSV</b>. Pode importar o mesmo período de novo sem medo: o sistema ignora o que já entrou.</p>
  <div class="dupla">
    <section class="card"><h2>Enviar arquivo</h2>
      <form method="post" enctype="multipart/form-data" class="linha"><?= csrf_campo() ?><input type="hidden" name="acao" value="importar">
        <input type="file" name="arquivo" accept=".ofx,.csv,.txt" required><button>Importar</button></form>
      <p class="peq mut">O que acontece: cada linha vira lançamento já categorizado pelas regras ao lado. PIX recebido com o mesmo valor de um honorário pendente dá baixa nele, sem duplicar.</p>
      <?php if ($semCat): ?><p class="peq">⚠ <?= $semCat ?> lançamento(s) importados ficaram em "Outras". Abra o <a href="financeiro.php">Financeiro</a>, ajuste a categoria e use "lembrar p/ texto" para ensinar o sistema.</p><?php endif ?>
    </section>
    <section class="card"><h2>Regras de categorização</h2>
      <form method="post" class="linha"><?= csrf_campo() ?><input type="hidden" name="acao" value="regra">
        <label>Se a descrição contém<input name="contem" required size="12" placeholder="UBER"></label>
        <label>Categoria<input name="categoria" list="cats" required size="14"></label>
        <label>Para<select name="tipo"><option value="">ambos</option><option value="despesa">despesa</option><option value="receita">receita</option></select></label>
        <button>Adicionar</button></form>
      <datalist id="cats"><?php foreach ($cats as $c): ?><option value="<?= h($c) ?>"><?php endforeach ?></datalist>
      <div class="rol" style="max-height:340px;overflow-y:auto;margin-top:10px"><table>
      <?php foreach ($regras as $r): ?><tr><td><code><?= h($r['contem']) ?></code></td><td><?= h($r['categoria']) ?></td><td class="mut peq"><?= $r['tipo'] ?: 'ambos' ?></td>
        <td class="n"><form method="post"><?= csrf_campo() ?><input type="hidden" name="acao" value="apagar_regra"><input type="hidden" name="id" value="<?= $r['id'] ?>"><button class="mini sec">×</button></form></td></tr><?php endforeach ?>
      </table></div>
    </section>
  </div>
</main>
<?php rodape();
