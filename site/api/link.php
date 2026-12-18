<?php
// ══════════════════════════════════════════════════════════════════
//  link.php — página que o cliente abre pelo link da Central:
//    proposta (aceitar / recusar), contrato pelo gov.br (passo a passo, baixar / enviar assinado, pedir ajuda)
//    e pesquisa de satisfação (nota de 0 a 10).
//  Funciona com o computador da Central desligado: as respostas ficam aqui
//  até a Central buscar na sincronização. Cada link mostra só o que é daquele cliente.
// ══════════════════════════════════════════════════════════════════
ini_set('display_errors', 0);
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/central-links.php';
date_default_timezone_set('America/Sao_Paulo');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');

$db = getDB();
$MY = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
cl_tabelas($db, $MY);

$t = (string)($_GET['t'] ?? $_POST['t'] ?? '');
$link = cl_link($db, $t);
$h = function ($v) { return htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8'); };
$brl = function ($c) { return 'R$ ' . number_format(((int)$c) / 100, 2, ',', '.'); };
$dataBr = function ($iso) { return $iso ? implode('/', array_reverse(explode('-', substr((string)$iso, 0, 10)))) : ''; };
$voltar = function ($q) use ($t) { header('Location: ?t=' . rawurlencode($t) . '&' . $q, true, 303); exit; };

// PDF do contrato para baixar
if ($link && isset($_GET['pdf'])) {
    $st = $db->prepare("SELECT pdf FROM central_links WHERE token = ?");
    $st->execute([$t]);
    $b64 = (string)$st->fetchColumn();
    $d = $link['dados'];
    if ($b64 === '' || ($d['contrato'] ?? null) === null) { http_response_code(404); exit('Contrato não encontrado.'); }
    header('Content-Type: application/pdf');
    header('Content-Disposition: attachment; filename="contrato.pdf"');
    echo base64_decode($b64);
    exit;
}

// Respostas do cliente
if ($link && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    $d = $link['dados'];
    $acao = (string)($_POST['acao'] ?? '');
    $hoje = date('Y-m-d');
    try {
        if ($link['tipo'] === 'proposta' && $acao === 'aceitar') {
            if (($d['situacao'] ?? '') !== 'aberta') throw new Exception('Esta proposta já foi respondida.');
            if (($d['valida_ate'] ?? '') < $hoje) throw new Exception('Esta proposta venceu. Fale com o escritório para receber uma nova.');
            if (($_POST['concordo'] ?? '') !== 'sim') throw new Exception('Marque que leu e concorda com a proposta.');
            $nome = trim(mb_substr((string)($_POST['nome'] ?? ''), 0, 120));
            if (mb_strlen($nome) < 3) throw new Exception('Digite seu nome completo para aceitar.');
            cl_responder($db, $t, 'aceite', ['nome' => $nome]);
            $d['situacao'] = 'aceita'; $d['aceita_em'] = $hoje;
            cl_atualizar_dados($db, $t, $d);
            $voltar('ok=1');
        }
        if ($link['tipo'] === 'proposta' && $acao === 'recusar') {
            if (($d['situacao'] ?? '') !== 'aberta') throw new Exception('Esta proposta já foi respondida.');
            cl_responder($db, $t, 'recusa', []);
            $d['situacao'] = 'encerrada';
            cl_atualizar_dados($db, $t, $d);
            $voltar('recusou=1');
        }
        if ($link['tipo'] === 'proposta' && $acao === 'contrato') {
            if (!in_array($d['contrato'] ?? null, ['assinar', 'recebido'], true)) throw new Exception('Este contrato não está mais aguardando assinatura.');
            $f = $_FILES['arquivo'] ?? null;
            if (!$f || ($f['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) throw new Exception('Escolha o arquivo PDF assinado.');
            if (in_array($f['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || $f['size'] > CL_MAX_PDF) throw new Exception('Arquivo grande demais (máximo 8 MB).');
            if ($f['error'] !== UPLOAD_ERR_OK) throw new Exception('Não foi possível receber o arquivo. Tente de novo.');
            $bin = (string)file_get_contents($f['tmp_name']);
            if (!cl_parece_assinado($bin)) throw new Exception('Este arquivo não parece um PDF assinado. Assine em assinador.iti.br e envie o arquivo que ele gerar.');
            cl_responder($db, $t, 'contrato', [], base64_encode($bin));
            $d['contrato'] = 'recebido';
            cl_atualizar_dados($db, $t, $d);
            $voltar('enviado=1');
        }
        if ($link['tipo'] === 'proposta' && $acao === 'ajuda') {
            if (($d['contrato'] ?? null) !== 'assinar') throw new Exception('Este contrato não está mais aguardando assinatura.');
            if (!empty($d['ajuda'])) $voltar('ajuda=1');
            $motivo = (string)($_POST['motivo'] ?? '');
            if (!isset(CL_MOTIVOS_AJUDA[$motivo])) throw new Exception('Escolha o motivo.');
            cl_responder($db, $t, 'contrato_ajuda', ['motivo' => $motivo, 'comentario' => mb_substr(trim((string)($_POST['comentario'] ?? '')), 0, 300)]);
            $d['ajuda'] = true;
            cl_atualizar_dados($db, $t, $d);
            $voltar('ajuda=1');
        }
        if ($link['tipo'] === 'nps' && $acao === 'nota') {
            if (!empty($d['respondida'])) throw new Exception('Esta pesquisa já foi respondida. Obrigado!');
            $nota = filter_var($_POST['nota'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 0, 'max_range' => 10]]);
            if ($nota === false) throw new Exception('Escolha uma nota de 0 a 10.');
            cl_responder($db, $t, 'nps', ['nota' => $nota, 'comentario' => mb_substr(trim((string)($_POST['comentario'] ?? '')), 0, 1000)]);
            $d['respondida'] = true;
            cl_atualizar_dados($db, $t, $d);
            $voltar('obrigado=1');
        }
        throw new Exception('Ação inválida.');
    } catch (Exception $e) {
        $voltar('erro=' . rawurlencode($e->getMessage()));
    }
}

$d = $link ? $link['dados'] : [];
$erro = (string)($_GET['erro'] ?? '');
$cor = preg_match('/^#[0-9a-fA-F]{6}$/', (string)($d['cor'] ?? '')) ? $d['cor'] : '#4f46e5';
?><!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title><?= $link ? ($link['tipo'] === 'nps' ? 'Pesquisa' : 'Proposta') : 'Link' ?></title>
<style>
body{margin:0;background:#f4f5fb;color:#1f2937;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.card{max-width:520px;margin:24px auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 2px 14px rgba(0,0,0,.06)}
.marca{color:<?= $cor ?>;font-weight:800;letter-spacing:.5px}h1{font-size:22px;margin:8px 0 4px}h3{margin:16px 0 6px}
.muted{color:#6b7280}.valor{font-size:28px;font-weight:800}.aviso{background:#eef2ff;border-radius:10px;padding:12px;margin:12px 0}
.erro{background:#fee2e2;color:#991b1b}label{display:block;margin:10px 0 4px;font-weight:600}
input[type=text],textarea,select{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d1d5db;border-radius:10px;font:inherit}
button,.btn{display:block;width:100%;box-sizing:border-box;margin-top:10px;padding:12px;border:0;border-radius:10px;background:<?= $cor ?>;color:#fff;font:600 16px system-ui;text-align:center;text-decoration:none;cursor:pointer}
.sec{background:#e5e7eb;color:#111}.notas{display:flex;flex-wrap:wrap;gap:6px}.notas label{margin:0;font-weight:500}
.notas input{display:none}.notas span{display:inline-block;width:38px;padding:8px 0;text-align:center;border:1px solid #d1d5db;border-radius:8px;cursor:pointer}
.guia{list-style:none;padding:0;display:grid;gap:10px}.guia li{display:flex;gap:12px;align-items:flex-start;background:#eef2ff;border-radius:12px;padding:10px}
.guia svg{flex:0 0 40px;color:<?= $cor ?>}summary.btn{list-style:none;margin-top:14px}summary.btn::-webkit-details-marker{display:none}
.notas input:checked+span{background:<?= $cor ?>;color:#fff;border-color:<?= $cor ?>}ol{padding-left:20px}
</style></head><body><div class="card">
<?php if (!$link): ?>
  <h1>Link não encontrado</h1><p class="muted">Confira o link ou fale com o escritório.</p>
<?php else: ?>
  <div class="marca"><?= $h($d['escritorio'] ?? '') ?></div>
  <?php if ($erro !== ''): ?><div class="aviso erro"><?= $h($erro) ?></div><?php endif; ?>

  <?php if ($link['tipo'] === 'proposta'):
    $sit = $d['situacao'] ?? 'encerrada';
    $vencida = $sit === 'aberta' && ($d['valida_ate'] ?? '') < date('Y-m-d'); ?>
    <h1>Proposta para <?= $h($d['nome'] ?? '') ?></h1>
    <p class="muted" style="margin-top:0">Válida até <?= $h($dataBr($d['valida_ate'] ?? '')) ?></p>
    <div class="muted"><?= $h($d['plano'] ?? '') ?></div>
    <div class="valor"><?= $h($brl($d['valor_centavos'] ?? 0)) ?> <span class="muted" style="font-size:14px;font-weight:500"><?= $h($d['ciclo_texto'] ?? '') ?></span></div>
    <div class="muted">Vencimento todo dia <?= (int)($d['dia_vencimento'] ?? 10) ?></div>
    <?php if (!empty($d['escopo'])): ?><h3>O que está incluído</h3><p style="white-space:pre-wrap;margin-top:0"><?= $h($d['escopo']) ?></p><?php endif; ?>

    <?php if ($sit === 'aberta' && !$vencida): ?>
      <form method="post"><input type="hidden" name="t" value="<?= $h($t) ?>"><input type="hidden" name="acao" value="aceitar">
        <label>Seu nome completo<input type="text" name="nome" required minlength="3" maxlength="120" autocomplete="name"></label>
        <label style="font-weight:400"><input type="checkbox" name="concordo" value="sim" required> Li e concordo com a proposta.</label>
        <button type="submit">Aceito a proposta</button></form>
      <form method="post"><input type="hidden" name="t" value="<?= $h($t) ?>"><input type="hidden" name="acao" value="recusar">
        <button type="submit" class="sec">Não tenho interesse</button></form>
      <p class="muted" style="font-size:13px">Depois do aceite, o escritório envia o contrato para assinatura.</p>
    <?php elseif ($vencida): ?>
      <div class="aviso erro">Esta proposta venceu. Fale com o escritório para receber uma nova.</div>
    <?php elseif ($sit === 'aceita' && empty($d['contrato'])): ?>
      <div class="aviso"><?= isset($_GET['ok']) ? 'Obrigado! Proposta aceita.' : 'Proposta aceita.' ?> O escritório vai enviar o contrato para assinatura.</div>
    <?php elseif ($sit === 'encerrada'): ?>
      <div class="aviso"><?= isset($_GET['recusou']) ? 'Tudo bem, registramos sua resposta. Obrigado!' : 'Esta proposta foi encerrada.' ?></div>
    <?php endif; ?>

    <?php if (($d['contrato'] ?? null) === 'assinar' && $link['tem_pdf']): ?>
      <h3>Assinar o contrato (gratuito, pelo gov.br)</h3>
      <ol class="guia">
        <?php foreach (cl_passos_govbr('?t=' . rawurlencode($t) . '&pdf=1') as $i => $passo): ?>
          <li><?= cl_desenho_govbr($i) ?><div><strong><?= $i + 1 ?>.</strong> <?= $passo ?></div></li>
        <?php endforeach; ?>
      </ol>
      <form method="post" enctype="multipart/form-data"><input type="hidden" name="t" value="<?= $h($t) ?>"><input type="hidden" name="acao" value="contrato">
        <input type="file" name="arquivo" accept="application/pdf,.pdf" required>
        <button type="submit">Enviar contrato assinado</button></form>
      <?php if (!empty($d['ajuda']) || isset($_GET['ajuda'])): ?>
        <div class="aviso">Recebemos seu pedido de ajuda. O escritório vai falar com você. Se conseguir assinar antes, é só enviar o arquivo acima.</div>
      <?php else: ?>
        <details><summary class="btn sec">Tive dificuldade / prefiro assinar de outro jeito</summary>
          <form method="post"><input type="hidden" name="t" value="<?= $h($t) ?>"><input type="hidden" name="acao" value="ajuda">
            <label>O que aconteceu?<select name="motivo" required><option value="" disabled selected>Escolha</option>
              <?php foreach (CL_MOTIVOS_AJUDA as $k => $v): ?><option value="<?= $h($k) ?>"><?= $h($v) ?></option><?php endforeach; ?></select></label>
            <label>Quer contar mais? (opcional)<textarea name="comentario" rows="2" maxlength="300"></textarea></label>
            <button type="submit">Pedir ajuda ao escritório</button></form>
        </details>
      <?php endif; ?>
    <?php elseif (($d['contrato'] ?? null) === 'recebido'): ?>
      <div class="aviso"><?= isset($_GET['enviado']) ? 'Recebemos o contrato assinado. Obrigado!' : 'Contrato assinado recebido.' ?> O escritório vai conferir a assinatura.</div>
    <?php elseif (($d['contrato'] ?? null) === 'assinado'): ?>
      <div class="aviso">Contrato assinado e conferido pelo escritório. Obrigado!</div>
    <?php endif; ?>

  <?php elseif ($link['tipo'] === 'nps'): ?>
    <h1>Como está o nosso atendimento?</h1>
    <?php if (!empty($d['respondida'])): ?>
      <div class="aviso"><?= isset($_GET['obrigado']) ? 'Obrigado pela resposta!' : 'Esta pesquisa já foi respondida. Obrigado!' ?></div>
    <?php else: ?>
      <form method="post"><input type="hidden" name="t" value="<?= $h($t) ?>"><input type="hidden" name="acao" value="nota">
        <p>De 0 a 10, quanto você recomendaria o escritório a um amigo ou colega?</p>
        <div class="notas"><?php for ($i = 0; $i <= 10; $i++): ?><label><input type="radio" name="nota" value="<?= $i ?>" required><span><?= $i ?></span></label><?php endfor; ?></div>
        <label>Quer contar o motivo? (opcional)<textarea name="comentario" rows="3" maxlength="1000"></textarea></label>
        <button type="submit">Enviar</button></form>
    <?php endif; ?>
  <?php endif; ?>
<?php endif; ?>
</div></body></html>
