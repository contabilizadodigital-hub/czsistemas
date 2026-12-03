<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
require __DIR__ . '/lib/financeiro.php';
exigir_login();

$mes = preg_match('/^\d{4}-\d{2}$/', (string)($_GET['m'] ?? '')) ? $_GET['m'] : date('Y-m');
$volta = 'financeiro.php?' . http_build_query(array_filter(['m' => $mes, 'cat' => $_GET['cat'] ?? null, 'tipo' => $_GET['tipo'] ?? null]));

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_ok();
    $acao = $_POST['acao'] ?? '';
    $id = (int)($_POST['id'] ?? 0);
    if ($acao === 'novo') {
        $tipo = $_POST['tipo'] === 'despesa' ? 'despesa' : 'receita';
        $valor = abs(valor_br((string)$_POST['valor']));
        $data = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$_POST['data']) ? $_POST['data'] : date('Y-m-d');
        if ($valor > 0) {
            q("INSERT INTO pc_lancamentos (data,tipo,categoria,descricao,cliente_id,valor,status,origem,criado_em) VALUES (?,?,?,?,?,?,?,'manual',NOW())",
                [$data, $tipo, mb_substr(trim((string)$_POST['categoria']) ?: 'Sem categoria', 0, 80), mb_substr(trim((string)$_POST['descricao']), 0, 300),
                 ((int)$_POST['cliente_id']) ?: null, $valor, $_POST['status'] === 'pendente' ? 'pendente' : 'pago']);
            flash('Lançamento salvo.');
        }
    } elseif ($acao === 'pagar') { q("UPDATE pc_lancamentos SET status='pago' WHERE id=?", [$id]); flash('Marcado como recebido/pago.');
    } elseif ($acao === 'apagar') { q('DELETE FROM pc_lancamentos WHERE id=?', [$id]); flash('Lançamento apagado.');
    } elseif ($acao === 'categoria') {
        $cat = mb_substr(trim((string)$_POST['categoria']), 0, 80);
        $l = q('SELECT * FROM pc_lancamentos WHERE id=?', [$id])->fetch();
        q('UPDATE pc_lancamentos SET categoria=? WHERE id=?', [$cat, $id]);
        // aprende: cria regra com a 1a palavra significativa da descricao, se pedido
        if (!empty($_POST['aprender']) && $l) {
            $palavra = trim((string)$_POST['aprender']);
            if (mb_strlen($palavra) >= 3) {
                q('INSERT INTO pc_regras (contem, categoria, tipo) VALUES (?,?,?)', [mb_substr($palavra, 0, 120), $cat, $l['tipo']]);
                // aplica a regra nos demais lancamentos sem categoria
                q("UPDATE pc_lancamentos SET categoria=? WHERE tipo=? AND categoria IN ('Sem categoria','Outras despesas','Outras receitas') AND UPPER(descricao) LIKE ?",
                    [$cat, $l['tipo'], '%' . normalizar($palavra) . '%']);
            }
        }
        flash('Categoria atualizada.');
    }
    header('Location: ' . $volta);
    exit;
}

$de = "$mes-01"; $ate = date('Y-m-t', strtotime($de));
$where = 'l.data BETWEEN ? AND ?'; $p = [$de, $ate];
if (!empty($_GET['cat'])) { $where .= ' AND l.categoria=?'; $p[] = $_GET['cat']; }
if (in_array($_GET['tipo'] ?? '', ['receita', 'despesa'], true)) { $where .= ' AND l.tipo=?'; $p[] = $_GET['tipo']; }
$lanc = q("SELECT l.*, c.nome cliente FROM pc_lancamentos l LEFT JOIN pc_clientes c ON c.id=l.cliente_id WHERE $where ORDER BY l.data DESC, l.id DESC", $p)->fetchAll();
$tot = q("SELECT
    COALESCE(SUM(CASE WHEN tipo='receita' AND status='pago' THEN valor END),0) rec,
    COALESCE(SUM(CASE WHEN tipo='despesa' AND status='pago' THEN valor END),0) des,
    COALESCE(SUM(CASE WHEN tipo='receita' AND status='pendente' THEN valor END),0) arec,
    COALESCE(SUM(CASE WHEN tipo='despesa' AND status='pendente' THEN valor END),0) apag
    FROM pc_lancamentos WHERE data BETWEEN ? AND ?", [$de, $ate])->fetch();
$porCat = q("SELECT tipo, categoria, SUM(valor) v FROM pc_lancamentos WHERE status='pago' AND data BETWEEN ? AND ? GROUP BY tipo, categoria ORDER BY tipo DESC, v DESC", [$de, $ate])->fetchAll();
$clientes = q('SELECT id, nome FROM pc_clientes ORDER BY nome')->fetchAll();
$cats = array_unique(array_merge(CATEGORIAS_RECEITA, CATEGORIAS_DESPESA, q('SELECT DISTINCT categoria FROM pc_lancamentos')->fetchAll(PDO::FETCH_COLUMN)));
sort($cats);
$ant = date('Y-m', strtotime("$de -1 month")); $prox = date('Y-m', strtotime("$de +1 month"));
$nomesMes = [1=>'Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

cabecalho('Financeiro');
?>
<main>
  <?= flash() ?>
  <div class="cab">
    <div><h1>Financeiro · <?= $nomesMes[(int)substr($mes, 5)] . ' ' . substr($mes, 0, 4) ?></h1>
      <div class="mut peq">Regime de caixa: conta o que foi efetivamente recebido/pago.</div></div>
    <nav class="pills"><a href="?m=<?= $ant ?>">← <?= $ant ?></a><a href="?m=<?= date('Y-m') ?>">Mês atual</a><a href="?m=<?= $prox ?>"><?= $prox ?> →</a>
      <a href="exportar.php?m=<?= $mes ?>">Baixar CSV</a></nav>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="r">Recebido</div><div class="v"><?= brl($tot['rec']) ?></div></div>
    <div class="kpi"><div class="r">Pago</div><div class="v"><?= brl($tot['des']) ?></div></div>
    <div class="kpi"><div class="r">Resultado</div><div class="v"><?= brl($tot['rec'] - $tot['des']) ?></div></div>
    <div class="kpi"><div class="r">A receber</div><div class="v"><?= brl($tot['arec']) ?></div><div class="d">pendentes no mês</div></div>
    <div class="kpi"><div class="r">A pagar</div><div class="v"><?= brl($tot['apag']) ?></div><div class="d">pendentes no mês</div></div>
  </div>

  <section class="card" style="margin-top:12px"><h2>Novo lançamento</h2>
    <form method="post" class="linha"><?= csrf_campo() ?><input type="hidden" name="acao" value="novo">
      <label>Tipo<select name="tipo"><option value="receita">Receita</option><option value="despesa">Despesa</option></select></label>
      <label>Data<input type="date" name="data" value="<?= date('Y-m-d') ?>" required></label>
      <label>Valor<input name="valor" inputmode="decimal" placeholder="0,00" required size="9"></label>
      <label>Categoria<input name="categoria" list="cats" placeholder="Honorários" size="16"></label>
      <label>Cliente<select name="cliente_id"><option value="0">—</option><?php foreach ($clientes as $c): ?><option value="<?= $c['id'] ?>"><?= h($c['nome']) ?></option><?php endforeach ?></select></label>
      <label>Descrição<input name="descricao" size="22"></label>
      <label>Situação<select name="status"><option value="pago">Pago/recebido</option><option value="pendente">Pendente</option></select></label>
      <button>Salvar</button>
    </form>
    <datalist id="cats"><?php foreach ($cats as $c): ?><option value="<?= h($c) ?>"><?php endforeach ?></datalist>
  </section>

  <div class="grade" style="grid-template-columns:minmax(0,2.2fr) minmax(0,1fr)">
    <section class="card"><h2>Lançamentos <?= !empty($_GET['cat']) ? '· ' . h($_GET['cat']) . ' <a class="peq" href="?m=' . $mes . '">limpar filtro</a>' : '' ?></h2>
      <?php if (!$lanc): ?><div class="vazio">Nada neste mês. Lance acima ou <a href="importar.php">importe o extrato</a>.</div><?php else: ?>
      <div class="rol"><table><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th class="n">Valor</th><th></th></tr>
      <?php foreach ($lanc as $l): ?><tr>
        <td><?= date('d/m', strtotime($l['data'])) ?></td>
        <td><?= h($l['descricao']) ?><?= $l['cliente'] ? '<br><span class="mut peq">' . h($l['cliente']) . '</span>' : '' ?>
          <?= $l['status'] === 'pendente' ? ' <span class="tag pend">pendente</span>' : '' ?> <span class="tag"><?= h($l['origem']) ?></span></td>
        <td><form method="post" class="linha" style="gap:4px"><?= csrf_campo() ?><input type="hidden" name="acao" value="categoria"><input type="hidden" name="id" value="<?= $l['id'] ?>">
          <input name="categoria" list="cats" value="<?= h($l['categoria']) ?>" size="14">
          <?php if (in_array($l['categoria'], ['Sem categoria', 'Outras despesas', 'Outras receitas'], true) && $l['origem'] !== 'manual'): ?>
            <input name="aprender" placeholder="lembrar p/ texto…" size="12" title="Ex.: UBER. Próximos lançamentos com esse texto ganham essa categoria."><?php endif ?>
          <button class="mini sec">ok</button>
        </form></td>
        <td class="n" style="color:var(<?= $l['tipo'] === 'receita' ? '--bom' : '--ruim' ?>)"><?= $l['tipo'] === 'receita' ? '+' : '−' ?> <?= brl($l['valor']) ?></td>
        <td class="n"><form method="post" style="display:inline"><?= csrf_campo() ?><input type="hidden" name="id" value="<?= $l['id'] ?>">
          <?php if ($l['status'] === 'pendente'): ?><button class="mini" name="acao" value="pagar">baixar</button><?php endif ?>
          <button class="mini sec" name="acao" value="apagar" onclick="return confirm('Apagar este lançamento?')">×</button></form></td>
      </tr><?php endforeach ?></table></div><?php endif ?>
    </section>
    <section class="card"><h2>Por categoria</h2>
      <?php if (!$porCat): ?><div class="vazio">—</div><?php else: ?><table>
      <?php foreach ($porCat as $c): ?><tr><td><a href="?m=<?= $mes ?>&cat=<?= urlencode($c['categoria']) ?>"><?= h($c['categoria']) ?></a> <span class="tag"><?= $c['tipo'] ?></span></td><td class="n"><?= brl($c['v']) ?></td></tr><?php endforeach ?>
      </table><?php endif ?>
    </section>
  </div>
</main>
<?php rodape();
