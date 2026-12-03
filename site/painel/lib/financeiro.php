<?php
declare(strict_types=1);

const CATEGORIAS_RECEITA = ['Honorários', 'Abertura de empresa', 'Serviços avulsos', 'Consultoria', 'Rendimentos', 'Outras receitas'];
const CATEGORIAS_DESPESA = ['Impostos', 'Pró-labore', 'Salários / Encargos', 'Marketing', 'Software', 'Marketing / Software',
    'Aluguel', 'Energia / Água', 'Telefone / Internet', 'Tarifas bancárias', 'Contador / Terceiros', 'Material / Escritório', 'Outras despesas'];

/** Gera as cobrancas (pendentes) do mes para cada cliente ativo com honorario. Idempotente. */
function gerar_recorrencias(?string $mes = null): int
{
    $mes = $mes ?: date('Y-m');
    $n = 0;
    $ultimoDia = (int)date('t', strtotime("$mes-01"));
    foreach (q('SELECT * FROM pc_clientes WHERE ativo=1 AND honorario>0')->fetchAll() as $c) {
        if ($c['inicio'] && substr($c['inicio'], 0, 7) > $mes) continue;
        $dia = min(max(1, (int)$c['dia_vencimento']), $ultimoDia);
        $chave = 'rec-' . $c['id'] . '-' . $mes;
        $st = q("INSERT IGNORE INTO pc_lancamentos (data,tipo,categoria,descricao,cliente_id,valor,status,origem,chave_unica,criado_em)
                 VALUES (?, 'receita', 'Honorários', ?, ?, ?, 'pendente', 'recorrente', ?, NOW())",
            [sprintf('%s-%02d', $mes, $dia), 'Honorário ' . $c['nome'], $c['id'], $c['honorario'], $chave]);
        $n += $st->rowCount();
    }
    return $n;
}

/** Sugere categoria / cliente para uma linha do extrato. */
function classificar(string $descricao, float $valor): array
{
    $tipo = $valor >= 0 ? 'receita' : 'despesa';
    $d = normalizar($descricao);
    $cliente = null;
    if ($tipo === 'receita') {
        foreach (q('SELECT id, nome, documento, apelidos FROM pc_clientes')->fetchAll() as $c) {
            $chaves = array_filter(array_merge([$c['nome']], explode(',', (string)$c['apelidos'])));
            $doc = preg_replace('/\D/', '', (string)$c['documento']);
            if ($doc && str_contains(preg_replace('/\D/', '', $descricao), $doc)) { $cliente = (int)$c['id']; break; }
            foreach ($chaves as $k) {
                $k = normalizar(trim($k));
                if (mb_strlen($k) >= 4 && str_contains($d, $k)) { $cliente = (int)$c['id']; break 2; }
            }
        }
        if ($cliente) return ['tipo' => $tipo, 'categoria' => 'Honorários', 'cliente_id' => $cliente];
    }
    foreach (q('SELECT * FROM pc_regras ORDER BY CHAR_LENGTH(contem) DESC')->fetchAll() as $r) {
        if ($r['tipo'] !== '' && $r['tipo'] !== $tipo) continue;
        if (str_contains($d, normalizar($r['contem']))) return ['tipo' => $tipo, 'categoria' => $r['categoria'], 'cliente_id' => null];
    }
    return ['tipo' => $tipo, 'categoria' => $tipo === 'receita' ? 'Outras receitas' : 'Outras despesas', 'cliente_id' => null];
}

/** Le OFX (SGML ou XML). Retorna [[data, descricao, valor, id], ...] */
function ler_ofx(string $txt): array
{
    if (!mb_check_encoding($txt, 'UTF-8')) $txt = mb_convert_encoding($txt, 'UTF-8', 'ISO-8859-1');
    $out = [];
    preg_match_all('#<STMTTRN>(.*?)(?=</STMTTRN>|<STMTTRN>|</BANKTRANLIST>)#si', $txt, $m);
    foreach ($m[1] as $b) {
        $tag = function (string $t) use ($b) { return preg_match("#<$t>([^<\r\n]*)#i", $b, $x) ? trim(html_entity_decode($x[1])) : ''; };
        $dt = $tag('DTPOSTED');
        if (!preg_match('/^(\d{4})(\d{2})(\d{2})/', $dt, $d)) continue;
        $desc = trim($tag('MEMO') . ' ' . ($tag('NAME') !== $tag('MEMO') ? $tag('NAME') : ''));
        $out[] = ["$d[1]-$d[2]-$d[3]", $desc ?: $tag('TRNTYPE'), (float)str_replace(',', '.', $tag('TRNAMT')), $tag('FITID')];
    }
    return $out;
}

/** Le CSV de banco (detecta ; ou , e colunas de data/descricao/valor ou credito/debito). */
function ler_csv(string $txt): array
{
    if (!mb_check_encoding($txt, 'UTF-8')) $txt = mb_convert_encoding($txt, 'UTF-8', 'ISO-8859-1');
    $txt = preg_replace('/^\xEF\xBB\xBF/', '', $txt);
    $linhas = preg_split('/\r\n|\n|\r/', trim($txt));
    $sep = substr_count($linhas[0] ?? '', ';') >= substr_count($linhas[0] ?? '', ',') ? ';' : ',';
    $cab = null; $idx = []; $out = [];
    foreach ($linhas as $ln) {
        $cols = str_getcsv($ln, $sep, '"', '\\');
        if ($cab === null) {
            $n = array_map(fn($c) => normalizar(trim($c)), $cols);
            foreach ($n as $i => $c) {
                if (!isset($idx['data']) && str_contains($c, 'DATA')) $idx['data'] = $i;
                elseif (!isset($idx['desc']) && preg_match('/DESCRI|HISTOR|LANCAMENTO|MEMO|DETALHE|ESTABELEC/', $c)) $idx['desc'] = $i;
                elseif (!isset($idx['cred']) && preg_match('/CREDITO|ENTRADA/', $c)) $idx['cred'] = $i;
                elseif (!isset($idx['deb']) && preg_match('/DEBITO|SAIDA/', $c)) $idx['deb'] = $i;
                elseif (!isset($idx['valor']) && str_contains($c, 'VALOR')) $idx['valor'] = $i;
            }
            if (isset($idx['data']) && (isset($idx['valor']) || isset($idx['cred']))) $cab = $n;
            else $idx = [];
            continue;
        }
        $data = trim($cols[$idx['data']] ?? '');
        if (preg_match('#^(\d{2})/(\d{2})/(\d{4})#', $data, $d)) $data = "$d[3]-$d[2]-$d[1]";
        elseif (!preg_match('/^\d{4}-\d{2}-\d{2}/', $data)) continue;
        if (isset($idx['valor'])) $v = valor_br((string)($cols[$idx['valor']] ?? '0'));
        else $v = abs(valor_br((string)($cols[$idx['cred']] ?? '0'))) - abs(valor_br((string)($cols[$idx['deb']] ?? '0')));
        if (abs($v) < 0.005) continue;
        $out[] = [substr($data, 0, 10), trim((string)($cols[$idx['desc'] ?? -1] ?? '')), $v, ''];
    }
    if ($cab === null) throw new RuntimeException('Não achei as colunas de Data e Valor no CSV.');
    return $out;
}

/** Grava linhas do extrato. Baixa automaticamente cobrancas pendentes com mesmo valor. */
function importar_extrato(array $linhas, string $origem): array
{
    $res = ['novos' => 0, 'repetidos' => 0, 'baixados' => 0];
    $vistos = [];
    foreach ($linhas as [$data, $desc, $valor, $id]) {
        $base = $data . '|' . $desc . '|' . number_format($valor, 2, '.', '');
        $vistos[$base] = ($vistos[$base] ?? 0) + 1;
        $chave = $origem . '-' . ($id !== '' ? md5($id . '|' . $base) : md5($base . '|' . $vistos[$base]));
        if (q('SELECT 1 FROM pc_lancamentos WHERE chave_extrato=?', [$chave])->fetchColumn()) { $res['repetidos']++; continue; }
        $c = classificar($desc, $valor);

        // recebimento que bate com honorario pendente -> da baixa em vez de duplicar
        if ($valor > 0) {
            $sql = "SELECT id FROM pc_lancamentos WHERE status='pendente' AND tipo='receita' AND ABS(valor-?)<0.01
                    AND chave_extrato IS NULL AND data BETWEEN DATE_SUB(?, INTERVAL 25 DAY) AND DATE_ADD(?, INTERVAL 25 DAY)";
            $p = [$valor, $data, $data];
            if ($c['cliente_id']) { $sql .= ' AND cliente_id=?'; $p[] = $c['cliente_id']; }
            $cands = q($sql . ' ORDER BY ABS(DATEDIFF(data, ?)) LIMIT 2', array_merge($p, [$data]))->fetchAll(PDO::FETCH_COLUMN);
            // sem cliente identificado, so baixa se houver uma unica cobranca possivel (evita baixar o cliente errado)
            $pend = ($c['cliente_id'] || count($cands) === 1) ? ($cands[0] ?? null) : null;
            if ($pend) {
                q("UPDATE pc_lancamentos SET status='pago', data=?, chave_extrato=?, descricao=CONCAT(descricao, ' · ', ?) WHERE id=?",
                    [$data, $chave, mb_substr($desc, 0, 120), $pend]);
                $res['baixados']++;
                continue;
            }
        }
        q("INSERT INTO pc_lancamentos (data,tipo,categoria,descricao,cliente_id,valor,status,origem,chave_extrato,criado_em)
           VALUES (?,?,?,?,?,?,'pago',?,?,NOW())",
            [$data, $c['tipo'], $c['categoria'], mb_substr($desc, 0, 300), $c['cliente_id'], abs($valor), $origem, $chave]);
        $res['novos']++;
    }
    return $res;
}
