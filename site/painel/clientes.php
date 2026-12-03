<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/financeiro.php';
exigir_login();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_ok();
    $acao = $_POST['acao'] ?? '';
    $id = (int)($_POST['id'] ?? 0);
    if ($acao === 'salvar') {
        $d = [mb_substr(trim((string)$_POST['nome']), 0, 160), preg_replace('/\D/', '', (string)$_POST['documento']) ?: null,
              abs(valor_br((string)$_POST['honorario'])), max(1, min(31, (int)$_POST['dia_vencimento'])),
              !empty($_POST['ativo']) ? 1 : 0, ($_POST['inicio'] ?? '') ?: null, mb_substr(trim((string)$_POST['apelidos']), 0, 300)];
        if ($d[0] === '') { flash('Informe o nome.'); }
        elseif ($id) { q('UPDATE pc_clientes SET nome=?, documento=?, honorario=?, dia_vencimento=?, ativo=?, inicio=?, apelidos=? WHERE id=?', [...$d, $id]); flash('Cliente atualizado.'); }
        else { q('INSERT INTO pc_clientes (nome, documento, honorario, dia_vencimento, ativo, inicio, apelidos, criado_em) VALUES (?,?,?,?,?,?,?,NOW())', $d); flash('Cliente cadastrado.'); }
    } elseif ($acao === 'gerar') {
        flash(gerar_recorrencias() . ' cobrança(s) do mês geradas.');
    } elseif ($acao === 'apagar' && $id) {
        q('UPDATE pc_lancamentos SET cliente_id=NULL WHERE cliente_id=?', [$id]);
        q('DELETE FROM pc_clientes WHERE id=?', [$id]);
        flash('Cliente removido (lançamentos mantidos).');
    }
    header('Location: clientes.php');
    exit;
}

$ed = isset($_GET['id']) ? q('SELECT * FROM pc_clientes WHERE id=?', [(int)$_GET['id']])->fetch() : null;
$lista = q("SELECT c.*,
    (SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos l WHERE l.cliente_id=c.id AND l.status='pago' AND l.data>=DATE_SUB(CURDATE(), INTERVAL 12 MONTH)) recebido12,
    (SELECT COALESCE(SUM(valor),0) FROM pc_lancamentos l WHERE l.cliente_id=c.id AND l.status='pendente' AND l.data<=CURDATE()) atraso
    FROM pc_clientes c ORDER BY c.ativo DESC, c.nome")->fetchAll();
$mrr = array_sum(array_map(fn($c) => $c['ativo'] ? (float)$c['honorario'] : 0, $lista));

cabecalho('Clientes');
?>
<main>
  <?= flash() ?>
  <div class="cab"><div><h1>Clientes e honorários</h1>
    <div class="mut peq">Todo mês o sistema cria sozinho a cobrança de cada cliente ativo. Quando o PIX cai no extrato com o mesmo valor, ele dá baixa sozinho.</div></div>
    <form method="post"><?= csrf_campo() ?><button class="sec" name="acao" value="gerar">Gerar cobranças deste mês agora</button></form></div>

  <div class="kpis">
    <div class="kpi"><div class="r">Clientes ativos</div><div class="v"><?= count(array_filter($lista, fn($c) => $c['ativo'])) ?></div></div>
    <div class="kpi"><div class="r">Receita recorrente/mês</div><div class="v"><?= brl($mrr) ?></div></div>
    <div class="kpi"><div class="r">Em atraso</div><div class="v"><?= brl(array_sum(array_column($lista, 'atraso'))) ?></div></div>
  </div>

  <section class="card" style="margin-top:12px"><h2><?= $ed ? 'Editar cliente' : 'Novo cliente' ?></h2>
    <form method="post" class="linha"><?= csrf_campo() ?><input type="hidden" name="acao" value="salvar"><input type="hidden" name="id" value="<?= (int)($ed['id'] ?? 0) ?>">
      <label>Nome / razão social<input name="nome" required size="24" value="<?= h($ed['nome'] ?? '') ?>"></label>
      <label>CPF/CNPJ<input name="documento" size="16" value="<?= h($ed['documento'] ?? '') ?>"></label>
      <label>Honorário mensal<input name="honorario" inputmode="decimal" size="9" value="<?= $ed ? number_format((float)$ed['honorario'], 2, ',', '') : '' ?>"></label>
      <label>Dia venc.<input name="dia_vencimento" type="number" min="1" max="31" value="<?= (int)($ed['dia_vencimento'] ?? 10) ?>" style="width:70px"></label>
      <label>Cliente desde<input name="inicio" type="date" value="<?= h($ed['inicio'] ?? '') ?>"></label>
      <label title="Como o nome aparece no extrato, separado por vírgula. Ex.: JOAO S SILVA, PADARIA BOM">Nome no extrato (opcional)<input name="apelidos" size="22" value="<?= h($ed['apelidos'] ?? '') ?>"></label>
      <label>Ativo<input type="checkbox" name="ativo" value="1" <?= ($ed['ativo'] ?? 1) ? 'checked' : '' ?>></label>
      <button>Salvar</button><?php if ($ed): ?> <a href="clientes.php">cancelar</a><?php endif ?>
    </form></section>

  <section class="card" style="margin-top:12px"><h2>Carteira</h2>
    <?php if (!$lista): ?><div class="vazio">Nenhum cliente ainda.</div><?php else: ?>
    <div class="rol"><table><tr><th>Cliente</th><th class="n">Honorário</th><th class="n">Venc.</th><th class="n">Recebido 12m</th><th class="n">Em atraso</th><th></th></tr>
    <?php foreach ($lista as $c): ?><tr>
      <td><a href="?id=<?= $c['id'] ?>"><?= h($c['nome']) ?></a> <?= $c['ativo'] ? '' : '<span class="tag">inativo</span>' ?><br><span class="mut peq"><?= h($c['documento']) ?></span></td>
      <td class="n"><?= brl($c['honorario']) ?></td><td class="n">dia <?= (int)$c['dia_vencimento'] ?></td>
      <td class="n"><?= brl($c['recebido12']) ?></td>
      <td class="n"><?= $c['atraso'] > 0 ? '<span class="tag pend">' . brl($c['atraso']) . '</span>' : '—' ?></td>
      <td class="n"><form method="post"><?= csrf_campo() ?><input type="hidden" name="id" value="<?= $c['id'] ?>"><button class="mini sec" name="acao" value="apagar" onclick="return confirm('Remover cliente?')">×</button></form></td>
    </tr><?php endforeach ?></table></div><?php endif ?>
  </section>
</main>
<?php rodape();
