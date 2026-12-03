<?php
declare(strict_types=1);
require __DIR__ . '/lib/app.php';
exigir_login();
$mes = preg_match('/^\d{4}-\d{2}$/', (string)($_GET['m'] ?? '')) ? $_GET['m'] : date('Y-m');
$de = "$mes-01"; $ate = date('Y-m-t', strtotime($de));
header('Content-Type: text/csv; charset=utf-8');
header("Content-Disposition: attachment; filename=lancamentos-$mes.csv");
$o = fopen('php://output', 'w');
fwrite($o, "\xEF\xBB\xBF");
fputcsv($o, ['Data', 'Tipo', 'Categoria', 'Descrição', 'Cliente', 'Valor', 'Situação', 'Origem'], ';', '"', '\\');
foreach (q('SELECT l.*, c.nome cliente FROM pc_lancamentos l LEFT JOIN pc_clientes c ON c.id=l.cliente_id WHERE l.data BETWEEN ? AND ? ORDER BY l.data', [$de, $ate]) as $l)
    fputcsv($o, [date('d/m/Y', strtotime($l['data'])), $l['tipo'], $l['categoria'], $l['descricao'], $l['cliente'],
        number_format(($l['tipo'] === 'despesa' ? -1 : 1) * $l['valor'], 2, ',', ''), $l['status'], $l['origem']], ';', '"', '\\');
