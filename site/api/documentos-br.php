<?php
/**
 * Validação de CPF, CNPJ (inclusive o alfanumérico) e CEP — as mesmas regras e mensagens da Central
 * (src/lib/formatos.ts). Para o Portal: require_once __DIR__ . '/documentos-br.php';
 * CNPJ alfanumérico: IN RFB 2.229/2024; letras só nas 12 primeiras posições, DV sempre numérico,
 * cada caractere vale o código ASCII − 48. Guarde o documento sem máscara (doc_normalizar).
 * Não acessa a internet e não grava nada.
 */

if (!function_exists('doc_normalizar')) {

function doc_normalizar($v): string {
    return preg_replace('/[^0-9A-Z]/', '', strtoupper((string)$v));
}

function doc_cpf_valido($v): bool {
    $d = doc_normalizar($v);
    if (!preg_match('/^\d{11}$/', $d) || preg_match('/^(\d)\1{10}$/', $d)) return false;
    foreach ([9, 10] as $n) {
        $s = 0;
        for ($i = 0; $i < $n; $i++) $s += (int)$d[$i] * ($n + 1 - $i);
        if ((($s * 10) % 11) % 10 !== (int)$d[$n]) return false;
    }
    return true;
}

function doc_dv_cnpj($base12): string {
    $b = doc_normalizar($base12);
    if (!preg_match('/^[0-9A-Z]{12}$/', $b)) return '';
    $calc = function (string $t, array $pesos): int {
        $s = 0;
        foreach ($pesos as $i => $p) $s += (ord($t[$i]) - 48) * $p;
        $r = $s % 11;
        return $r < 2 ? 0 : 11 - $r;
    };
    $dv1 = $calc($b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    $dv2 = $calc($b . $dv1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return $dv1 . $dv2;
}

function doc_cnpj_valido($v): bool {
    $d = doc_normalizar($v);
    if (!preg_match('/^[0-9A-Z]{12}\d{2}$/', $d) || preg_match('/^(.)\1{13}$/', $d)) return false;
    return doc_dv_cnpj(substr($d, 0, 12)) === substr($d, 12);
}

/** 'cpf' | 'cnpj' | null */
function doc_tipo($v): ?string {
    $d = doc_normalizar($v);
    if (strlen($d) === 11) return doc_cpf_valido($d) ? 'cpf' : null;
    if (strlen($d) === 14) return doc_cnpj_valido($d) ? 'cnpj' : null;
    return null;
}

/** Mensagem igual à da Central. null = vazio ou válido. */
function doc_aviso($v): ?string {
    $d = doc_normalizar($v);
    if ($d === '' || doc_tipo($d)) return null;
    $n = strlen($d);
    if ($n < 11 || ($n > 11 && $n < 14)) return 'CPF/CNPJ incompleto';
    return 'CPF/CNPJ não confere. Confira o número.';
}

function doc_formatar($v): string {
    $d = doc_normalizar($v);
    if (preg_match('/^\d{11}$/', $d)) return substr($d, 0, 3) . '.' . substr($d, 3, 3) . '.' . substr($d, 6, 3) . '-' . substr($d, 9);
    if (strlen($d) === 14) return substr($d, 0, 2) . '.' . substr($d, 2, 3) . '.' . substr($d, 5, 3) . '/' . substr($d, 8, 4) . '-' . substr($d, 12);
    return (string)$v;
}

function cep_aviso($v): ?string {
    $d = preg_replace('/\D/', '', (string)$v);
    return ($d === '' || (strlen($d) === 8 && $d !== '00000000')) ? null : 'CEP deve ter 8 números';
}

}
