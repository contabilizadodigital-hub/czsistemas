<?php
// =====================================================================
//  LINK RASTREADO DO WHATSAPP (publico)
//  Use no site, na bio e nos anuncios:
//    https://contabilizadodigital.com/painel/wa.php?o=instagram-bio
//  Registra o clique (origem) e redireciona para o WhatsApp.
// =====================================================================
declare(strict_types=1);
require __DIR__ . '/lib/db.php';

$origem = strtolower(preg_replace('/[^a-z0-9_-]/i', '', (string)($_GET['o'] ?? 'direto'))) ?: 'direto';
$origem = substr($origem, 0, 60);
$camp = substr(preg_replace('/[^a-z0-9_ -]/i', '', (string)($_GET['c'] ?? ($_GET['utm_campaign'] ?? ''))), 0, 100);
$ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
$robo = preg_match('/bot|crawl|spider|preview|facebookexternalhit|whatsapp|slurp|curl|wget/i', $ua);

try {
    if (!$robo) {
        $vis = substr(hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . $ua . date('Y-m-d')), 0, 16);
        // ignora cliques repetidos do mesmo visitante em 10 min
        $rep = q('SELECT 1 FROM pc_wa_cliques WHERE visitante=? AND quando > DATE_SUB(NOW(), INTERVAL 10 MINUTE)', [$vis])->fetchColumn();
        if (!$rep) q('INSERT INTO pc_wa_cliques (quando, origem, campanha, visitante, referer) VALUES (NOW(),?,?,?,?)',
            [$origem, $camp, $vis, substr((string)($_SERVER['HTTP_REFERER'] ?? ''), 0, 300)]);
    }
} catch (Throwable $e) { /* nunca impedir o cliente de chegar no WhatsApp */ }

$nome = 'site';
foreach (['instagram' => 'Instagram', 'tiktok' => 'TikTok', 'google' => 'Google', 'anuncio' => 'anúncio', 'email' => 'e-mail'] as $pre => $n)
    if (str_starts_with($origem, $pre)) { $nome = $n; break; }
$msg = isset($_GET['m']) ? mb_substr((string)$_GET['m'], 0, 300) :
    str_replace('{origem}', $nome, (string)cfg('whatsapp_mensagem_padrao'));
header('Cache-Control: no-store');
header('Location: https://wa.me/' . preg_replace('/\D/', '', (string)cfg('whatsapp_numero')) . '?text=' . rawurlencode($msg), true, 302);
