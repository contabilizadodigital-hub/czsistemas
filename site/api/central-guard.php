<?php
// ══════════════════════════════════════════════════════════════════
//  central-guard.php — saída única com a Central do Escritório
//  Inclua no FINAL do config.php:   @include_once __DIR__ . '/central-guard.php';
//  Se a pessoa entrou no admin pela Central e depois saiu da Central (ou foi
//  bloqueada lá), a sessão do admin é encerrada no próximo clique.
//  Sessões abertas com usuário e senha do próprio painel não são afetadas.
// ══════════════════════════════════════════════════════════════════
if (session_status() === PHP_SESSION_ACTIVE && !empty($_SESSION['central_sso']) && !empty($_SESSION['central_email']) && function_exists('getDB')) {
    try {
        $cg = getDB()->prepare("SELECT em FROM central_sso_saidas WHERE email = ?");
        $cg->execute([$_SESSION['central_email']]);
        $cgEm = (int)$cg->fetchColumn();
        if ($cgEm && $cgEm >= (int)($_SESSION['admin_desde'] ?? 0)) {
            foreach (['is_admin', 'admin', 'admin_user', 'admin_desde', 'central_sso', 'central_email'] as $cgK) unset($_SESSION[$cgK]);
        }
    } catch (Exception $e) { /* tabela ainda não criada: nada a fazer */ }
}
