<?php
declare(strict_types=1);

/** Chama a API REST do Windsor.ai e devolve as linhas. */
function windsor_get(string $connector, array $fields, string $de, string $ate): array
{
    $url = (cfg('windsor_url') ?: 'https://connectors.windsor.ai/') . rawurlencode($connector) . '?' . http_build_query([
        'api_key' => cfg('windsor_api_key'), 'date_from' => $de, 'date_to' => $ate,
        'fields' => implode(',', $fields),
    ]);
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 240, CURLOPT_CONNECTTIMEOUT => 20]);
    $body = curl_exec($ch);
    $http = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($body === false) throw new RuntimeException('Falha de conexão: ' . str_replace((string)cfg('windsor_api_key'), '•••', $err));
    $j = json_decode((string)$body, true);
    if ($http >= 400 || !is_array($j) || isset($j['error'])) {
        $msg = is_array($j) ? ($j['error']['message'] ?? $j['error'] ?? $j['message'] ?? '') : '';
        if (is_array($msg)) $msg = json_encode($msg, JSON_UNESCAPED_UNICODE);
        $k = (string)cfg('windsor_api_key');   // nunca mostrar a chave em mensagens de erro
        $txt = (string)($msg ?: mb_substr((string)$body, 0, 300));
        throw new RuntimeException("Windsor HTTP $http: " . ($k !== '' ? str_replace($k, '•••', $txt) : $txt));
    }
    return $j['data'] ?? (array_is_list($j) ? $j : []);
}

function num($v): float
{
    if ($v === null || $v === '') return 0.0;
    return is_numeric($v) ? (float)$v : 0.0;
}

/** Sincroniza uma fonte inteira (metricas diarias + posts). Retorna nº de linhas gravadas. */
function sincronizar_fonte(string $chave, array $f): int
{
    $hoje = date('Y-m-d');
    $total = 0;
    $up = db()->prepare('INSERT INTO pc_metricas (fonte, data, metrica, dimensao, valor) VALUES (?,?,?,?,?)
                         ON DUPLICATE KEY UPDATE valor=VALUES(valor)');

    foreach ($f['consultas'] as $c) {
        $dims = $c['dimensao'] ?? [];
        $de = date('Y-m-d', strtotime('-' . ((int)cfg('dias_max') > 0 ? min((int)$f['dias'], max(7, (int)cfg('dias_max'))) : (int)$f['dias']) . ' days'));
        $linhas = windsor_get($f['connector'], array_merge(['date'], $dims, array_keys($c['campos'])), $de, $hoje);
        db()->beginTransaction();
        foreach ($linhas as $l) {
            if (empty($l['date'])) continue;
            $data = substr(str_replace('/', '-', (string)$l['date']), 0, 10);
            if (preg_match('/^\d{8}$/', $data)) $data = substr($data, 0, 4) . '-' . substr($data, 4, 2) . '-' . substr($data, 6, 2);
            $dim = $dims ? mb_substr(implode(' / ', array_map(fn($d) => (string)($l[$d] ?? ''), $dims)), 0, 190) : '';
            foreach ($c['campos'] as $campo => $metrica) {
                if (!array_key_exists($campo, $l) || $l[$campo] === null) continue;
                $v = num($l[$campo]);
                // totais de seguidores zerados = falha pontual da API; ignorar
                if ($metrica === 'seguidores_total' && $v <= 0) continue;
                // posicao media: guardamos ponderada pelas impressoes para tirar media correta depois
                if (str_starts_with($metrica, 'posicao')) { $v = $v * num($l['impressions'] ?? 0); $metrica = str_replace('posicao', 'posicao_pond', $metrica); }
                $up->execute([$chave, $data, $metrica, $dim, $v]);
                $total++;
            }
        }
        db()->commit();
    }

    if (!empty($f['posts'])) {
        $p = $f['posts'];
        $de = date('Y-m-d', strtotime('-' . ((int)cfg('dias_max') > 0 ? min((int)$p['dias'], max(7, (int)cfg('dias_max'))) : (int)$p['dias']) . ' days'));
        $linhas = windsor_get($f['connector'], array_merge(['date'], array_keys($p['campos'])), $de, $hoje);
        $cols = ['post_id', 'data', 'tipo', 'legenda', 'link', 'thumb', 'alcance', 'views', 'curtidas',
                 'comentarios', 'compartilhamentos', 'salvos', 'novos_seguidores'];
        $agg = [];
        foreach ($linhas as $l) {
            $r = [];
            foreach ($p['campos'] as $campo => $col) $r[$col] = $l[$campo] ?? null;
            if (empty($r['post_id'])) continue;
            $id = (string)$r['post_id'];
            $r['data'] = !empty($r['data']) ? date('Y-m-d H:i:s', strtotime((string)$r['data'])) : ($l['date'] ?? null);
            // a API pode devolver varias linhas por post: ficamos com o maior valor de cada numero
            if (isset($agg[$id])) {
                foreach (['alcance','views','curtidas','comentarios','compartilhamentos','salvos','novos_seguidores'] as $n)
                    $r[$n] = max(num($r[$n] ?? 0), num($agg[$id][$n] ?? 0));
            }
            $agg[$id] = $r;
        }
        $sql = 'INSERT INTO pc_posts (fonte,' . implode(',', $cols) . ',atualizado_em) VALUES (?' . str_repeat(',?', count($cols)) . ',NOW())
                ON DUPLICATE KEY UPDATE ' . implode(',', array_map(fn($c) => "$c=VALUES($c)", array_slice($cols, 1))) . ',atualizado_em=NOW()';
        $st = db()->prepare($sql);
        foreach ($agg as $r) {
            $vals = [$chave];
            foreach ($cols as $c) {
                $v = $r[$c] ?? null;
                if (in_array($c, ['alcance','views','curtidas','comentarios','compartilhamentos','salvos','novos_seguidores'], true)) $v = (int)num($v);
                elseif ($v !== null) $v = mb_substr((string)$v, 0, $c === 'legenda' ? 2000 : 1000);
                $vals[] = $v;
            }
            $st->execute($vals);
            $total++;
        }
    }
    return $total;
}
