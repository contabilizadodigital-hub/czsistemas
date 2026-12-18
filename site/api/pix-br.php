<?php
// ══════════════════════════════════════════════════════════════════
//  pix-br.php — Pix copia e cola (BR Code) para o Portal: gerar, ler e conferir.
//  Mesma lógica da Central (src/lib/pix.ts); um teste compara os dois.
//  Fontes: Manual do BR Code e Manual de Padrões para Iniciação do Pix v2.10.0 (Banco Central).
//  Só monta e lê texto: não acessa a internet, não registra cobrança em banco.
// ══════════════════════════════════════════════════════════════════
require_once __DIR__ . '/documentos-br.php';

const PIX_GUI = 'br.gov.bcb.pix';

function pix_campo(string $id, string $valor): string {
    return $id . str_pad((string)mb_strlen($valor, 'UTF-8'), 2, '0', STR_PAD_LEFT) . $valor;
}

/** CRC16-CCITT (0x1021, início 0xFFFF) sobre os bytes, incluindo o "6304". */
function pix_crc16(string $texto): string {
    $crc = 0xFFFF;
    for ($i = 0, $n = strlen($texto); $i < $n; $i++) {
        $crc ^= ord($texto[$i]) << 8;
        for ($b = 0; $b < 8; $b++) $crc = ($crc & 0x8000) ? ((($crc << 1) ^ 0x1021) & 0xFFFF) : (($crc << 1) & 0xFFFF);
    }
    return strtoupper(str_pad(dechex($crc), 4, '0', STR_PAD_LEFT));
}

/** Chave no formato do DICT. Devolve ['tipo' => ..., 'chave' => ...] ou lança Exception com a mesma mensagem da Central. */
function pix_normalizar_chave($entrada): array {
    $s = trim((string)$entrada);
    if ($s === '') throw new Exception('Informe a chave Pix.');
    if (mb_strlen($s, 'UTF-8') > 77) throw new Exception('Chave Pix grande demais (máximo 77 caracteres).');
    if (strpos($s, '@') !== false) {
        if (!preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/u', $s)) throw new Exception('E-mail da chave Pix incompleto.');
        return ['tipo' => 'email', 'chave' => $s];
    }
    if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $s)) return ['tipo' => 'aleatoria', 'chave' => strtolower($s)];
    if ($s[0] === '+') {
        $d = preg_replace('/\D/', '', $s);
        if (!preg_match('/^55\d{10,11}$/', $d)) throw new Exception('Celular da chave Pix: use +55, o DDD e o número (ex.: +5527999990000).');
        return ['tipo' => 'telefone', 'chave' => '+' . $d];
    }
    $doc = doc_normalizar($s);
    if (preg_match('/[A-Z]/', $doc) || strlen($doc) === 14) {
        if (!doc_cnpj_valido($doc)) throw new Exception('CNPJ da chave Pix não confere. Confira o número.');
        return ['tipo' => 'cnpj', 'chave' => $doc];
    }
    $d = preg_replace('/\D/', '', $s);
    if (strlen($d) === 11 && doc_cpf_valido($d) && !preg_match('/[()\s]/', $s)) return ['tipo' => 'cpf', 'chave' => $d];
    if (preg_match('/^[\d\s().-]+$/', $s) && (strlen($d) === 10 || strlen($d) === 11)) return ['tipo' => 'telefone', 'chave' => '+55' . $d];
    if (strlen($d) === 11) throw new Exception('CPF da chave Pix não confere. Se for celular, digite com +55.');
    throw new Exception('Chave Pix não reconhecida: use CPF, CNPJ, e-mail, celular (+55...) ou a chave aleatória.');
}

function pix_limpar(string $s, int $max): string {
    $t = class_exists('Normalizer') ? Normalizer::normalize($s, Normalizer::FORM_D) : $s;
    $t = preg_replace('/\p{Mn}/u', '', (string)$t);
    if (!class_exists('Normalizer')) $t = strtr($t, ['á'=>'a','à'=>'a','â'=>'a','ã'=>'a','ä'=>'a','é'=>'e','ê'=>'e','è'=>'e','í'=>'i','ó'=>'o','ô'=>'o','õ'=>'o','ö'=>'o','ú'=>'u','ü'=>'u','ç'=>'c',
        'Á'=>'A','À'=>'A','Â'=>'A','Ã'=>'A','É'=>'E','Ê'=>'E','Í'=>'I','Ó'=>'O','Ô'=>'O','Õ'=>'O','Ú'=>'U','Ç'=>'C']);
    $t = preg_replace('/[^A-Za-z0-9 .,-]/', '', $t);
    $t = trim(preg_replace('/\s+/', ' ', $t));
    return substr($t, 0, $max);
}

/** Pix estático. $valorCentavos null/0 = a pessoa digita o valor. $txid: até 25 letras e números ou "***". */
function pix_gerar(string $chave, string $nome, string $cidade, ?int $valorCentavos = null, string $txid = '', string $infoAdicional = ''): string {
    $k = pix_normalizar_chave($chave)['chave'];
    $conta = pix_campo('00', PIX_GUI) . pix_campo('01', $k);
    $info = pix_limpar($infoAdicional, 72);
    if ($info !== '') $conta .= pix_campo('02', $info);
    if (mb_strlen($conta, 'UTF-8') > 99) throw new Exception('Chave e descrição do Pix passam do limite do código (99 caracteres).');
    $tx = substr(preg_replace('/[^A-Za-z0-9]/', '', $txid), 0, 25);
    if ($tx === '') $tx = '***';
    $s = pix_campo('00', '01') . pix_campo('26', $conta) . pix_campo('52', '0000') . pix_campo('53', '986');
    if ($valorCentavos !== null && $valorCentavos > 0) {
        $v = intdiv($valorCentavos, 100) . '.' . str_pad((string)($valorCentavos % 100), 2, '0', STR_PAD_LEFT);
        if (strlen($v) > 13) throw new Exception('Valor do Pix grande demais.');
        $s .= pix_campo('54', $v);
    }
    $n = pix_limpar($nome, 25); $c = pix_limpar($cidade, 15);
    $s .= pix_campo('58', 'BR') . pix_campo('59', $n !== '' ? $n : 'RECEBEDOR') . pix_campo('60', $c !== '' ? $c : 'BRASIL');
    $s .= pix_campo('62', pix_campo('05', $tx)) . '6304';
    return $s . pix_crc16($s);
}

function pix_tlv(string $s): ?array {
    $out = []; $i = 0; $len = mb_strlen($s, 'UTF-8');
    while ($i < $len) {
        $id = mb_substr($s, $i, 2, 'UTF-8'); $tam = mb_substr($s, $i + 2, 2, 'UTF-8');
        if (!preg_match('/^\d{2}$/', $id) || !preg_match('/^\d{2}$/', $tam)) return null;
        $n = (int)$tam;
        $valor = mb_substr($s, $i + 4, $n, 'UTF-8');
        if (mb_strlen($valor, 'UTF-8') !== $n) return null;
        $out[] = ['id' => $id, 'valor' => $valor];
        $i += 4 + $n;
    }
    return $out;
}

/** Lê e confere um Pix copia e cola. Mesmas chaves e mensagens da Central (lerPix). */
function pix_ler($codigo): array {
    $r = ['ok' => false, 'problemas' => [], 'tipo' => null, 'chave' => null, 'url' => null, 'infoAdicional' => null, 'valorCentavos' => null,
          'nome' => null, 'cidade' => null, 'txid' => null, 'usoUnico' => false];
    $s = trim(preg_replace('/[\r\n]+/', '', (string)$codigo));
    if ($s === '') { $r['problemas'][] = 'código vazio'; return $r; }
    $campos = pix_tlv($s);
    if ($campos === null) { $r['problemas'][] = 'código não confere: estrutura quebrada (algum tamanho de campo está errado)'; return $r; }
    $ult = end($campos);
    if ($ult['id'] !== '63' || strlen($ult['valor']) !== 4) $r['problemas'][] = 'código não confere: falta o CRC no final';
    elseif (pix_crc16(substr($s, 0, -4)) !== strtoupper($ult['valor'])) $r['problemas'][] = 'código não confere: o CRC não bate (código alterado ou copiado pela metade)';
    if ($campos[0]['id'] !== '00' || $campos[0]['valor'] !== '01') $r['problemas'][] = 'não começa com 000201 (não é um BR Code)';
    $pega = function ($id) use ($campos) { foreach ($campos as $c) if ($c['id'] === $id) return $c['valor']; return null; };
    $r['usoUnico'] = $pega('01') === '12';
    $pix = null;
    foreach ($campos as $c) {
        if ((int)$c['id'] < 26 || (int)$c['id'] > 51) continue;
        $sub = pix_tlv($c['valor']);
        if (!$sub) continue;
        foreach ($sub as $x) if ($x['id'] === '00' && strtolower($x['valor']) === PIX_GUI) { $pix = $sub; break 2; }
    }
    $sv = function ($lista, $id) { foreach ($lista as $x) if ($x['id'] === $id) return $x['valor']; return null; };
    if (!$pix) $r['problemas'][] = 'não tem o campo Pix (br.gov.bcb.pix)';
    else {
        $r['chave'] = $sv($pix, '01'); $r['infoAdicional'] = $sv($pix, '02'); $r['url'] = $sv($pix, '25');
        $r['tipo'] = $r['url'] ? 'dinamico' : ($r['chave'] ? 'estatico' : null);
        if (!$r['tipo']) $r['problemas'][] = 'o campo Pix não tem chave nem URL';
        if ($r['url'] && preg_match('#^https?://#i', $r['url'])) $r['problemas'][] = 'URL do Pix não deve ter https://';
    }
    if ($pega('52') === null) $r['problemas'][] = 'falta o código de categoria (52)';
    if ($pega('53') !== '986') $r['problemas'][] = 'moeda não é real (53 = 986)';
    if ($pega('58') !== 'BR') $r['problemas'][] = 'país não é BR (58)';
    $v = $pega('54');
    if ($v !== null) {
        if (!preg_match('/^\d+(\.\d{1,2})?$/', $v) || strlen($v) > 13) $r['problemas'][] = "valor em formato errado ($v): use ponto e até 2 casas";
        else { $p = explode('.', $v); $r['valorCentavos'] = (int)$p[0] * 100 + (int)str_pad($p[1] ?? '', 2, '0'); }
    }
    $r['nome'] = $pega('59'); $r['cidade'] = $pega('60');
    if (!$r['nome'] || mb_strlen($r['nome'], 'UTF-8') > 25) $r['problemas'][] = 'nome do recebedor ausente ou com mais de 25 caracteres';
    if (!$r['cidade'] || mb_strlen($r['cidade'], 'UTF-8') > 15) $r['problemas'][] = 'cidade ausente ou com mais de 15 caracteres';
    $adic = $pega('62');
    $sub = $adic !== null ? pix_tlv($adic) : null;
    $r['txid'] = $sub ? $sv($sub, '05') : null;
    if (!$r['txid']) $r['problemas'][] = 'falta o identificador da transação (62-05)';
    elseif ($r['tipo'] === 'estatico' && $r['txid'] !== '***' && !preg_match('/^[A-Za-z0-9]{1,25}$/', $r['txid'])) $r['problemas'][] = 'txid do Pix estático só pode ter letras e números (até 25)';
    $r['ok'] = count($r['problemas']) === 0;
    return $r;
}
