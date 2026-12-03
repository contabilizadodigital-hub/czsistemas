<?php
declare(strict_types=1);
require_once __DIR__ . '/db.php';

function h($s): string { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }
function brl($v): string { return 'R$ ' . number_format((float)$v, 2, ',', '.'); }
function n0($v): string { return number_format((float)$v, 0, ',', '.'); }
function n1($v): string { return number_format((float)$v, 1, ',', '.'); }

function iniciar_sessao(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) return;
    session_name('painelcd');
    session_set_cookie_params(['httponly' => true, 'samesite' => 'Lax',
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off']);
    session_start();
}

function csrf(): string
{
    iniciar_sessao();
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16));
    return $_SESSION['csrf'];
}
function csrf_campo(): string { return '<input type="hidden" name="csrf" value="' . csrf() . '">'; }
function csrf_ok(): void
{
    iniciar_sessao();
    if (!hash_equals($_SESSION['csrf'] ?? '', (string)($_POST['csrf'] ?? ''))) {
        http_response_code(400);
        exit('Sessão expirada. Volte e tente de novo.');
    }
}

/** Exige login. Na primeira vez, pede para criar a senha. */
function exigir_login(): void
{
    iniciar_sessao();
    if (!empty($_SESSION['ok'])) return;
    $hash = kv_get('senha_hash');
    $erro = '';
    if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['senha'])) {
        csrf_ok();
        $s = (string)$_POST['senha'];
        if (!$hash) {
            if (mb_strlen($s) < 8) $erro = 'Use pelo menos 8 caracteres.';
            else { kv_set('senha_hash', password_hash($s, PASSWORD_DEFAULT)); $hash = 'ok'; $_SESSION['ok'] = 1; }
        } elseif (password_verify($s, $hash)) {
            session_regenerate_id(true);
            $_SESSION['ok'] = 1;
        } else {
            sleep(1);
            $erro = 'Senha incorreta.';
        }
        if (!empty($_SESSION['ok'])) { header('Location: ' . strtok($_SERVER['REQUEST_URI'], '#')); exit; }
    }
    $primeira = !$hash;
    cabecalho('Entrar', false);
    echo '<main class="login"><form method="post" class="card">' . csrf_campo() .
        '<h1>Painel Contabilizado</h1><p class="mut">' . ($primeira ? 'Primeiro acesso: crie a senha do painel.' : 'Digite sua senha.') . '</p>' .
        ($erro ? '<p class="erro">' . h($erro) . '</p>' : '') .
        '<input type="password" name="senha" autofocus required placeholder="Senha" autocomplete="' . ($primeira ? 'new-password' : 'current-password') . '">' .
        '<button>' . ($primeira ? 'Criar senha e entrar' : 'Entrar') . '</button></form></main>';
    rodape();
    exit;
}

function cabecalho(string $titulo, bool $menu = true): void
{
    $atual = basename($_SERVER['SCRIPT_NAME']);
    $itens = ['index.php' => 'Visão geral', 'diagnostico.php' => 'Diagnóstico', 'tendencias.php' => 'Tendências',
              'projecao.php' => 'Projeção', 'financeiro.php' => 'Financeiro', 'importar.php' => 'Extrato',
              'clientes.php' => 'Clientes', 'whatsapp.php' => 'WhatsApp', 'status.php' => 'Status'];
    echo '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>' . h($titulo) . ' · Painel</title>
<link rel="stylesheet" href="assets/style.css?v=2"></head><body>';
    if ($menu) {
        echo '<header class="topo"><a class="marca" href="index.php">Contabilizado <b>Painel</b></a><nav>';
        foreach ($itens as $arq => $nome) echo '<a href="' . $arq . '"' . ($arq === $atual ? ' class="on"' : '') . '>' . $nome . '</a>';
        echo '<a href="sair.php" class="sair">Sair</a></nav></header>';
    }
}

function rodape(string $extra = ''): void { echo $extra . '</body></html>'; }

function flash(?string $msg = null): string
{
    iniciar_sessao();
    if ($msg !== null) { $_SESSION['flash'] = $msg; return ''; }
    $m = $_SESSION['flash'] ?? '';
    unset($_SESSION['flash']);
    return $m ? '<div class="flash">' . h($m) . '</div>' : '';
}

/** Valor "1.234,56" ou "1234.56" -> float */
function valor_br(string $s): float
{
    $s = trim(str_replace(['R$', ' ', "\xc2\xa0"], '', $s));
    $neg = false;
    if (preg_match('/^\((.*)\)$/', $s, $m)) { $s = $m[1]; $neg = true; }
    if (str_ends_with($s, '-')) { $s = substr($s, 0, -1); $neg = true; }
    if (str_contains($s, ',')) $s = str_replace(['.', ','], ['', '.'], $s);
    $v = (float)$s;
    return $neg ? -abs($v) : $v;
}

function normalizar(string $s): string
{
    $s = mb_strtoupper($s, 'UTF-8');
    $s = strtr($s, ['Á'=>'A','À'=>'A','Ã'=>'A','Â'=>'A','É'=>'E','Ê'=>'E','Í'=>'I','Ó'=>'O','Õ'=>'O','Ô'=>'O','Ú'=>'U','Ç'=>'C']);
    return preg_replace('/\s+/', ' ', $s);
}
