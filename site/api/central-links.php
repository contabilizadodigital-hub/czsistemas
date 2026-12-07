<?php
// ══════════════════════════════════════════════════════════════════
//  central-links.php — tabelas e funções dos links públicos da Central
//  (usado por central.php e link.php). Cria só central_links e central_respostas.
// ══════════════════════════════════════════════════════════════════

const CL_MAX_PDF = 8388608; // 8 MB

function cl_tabelas($db, $MY) {
    $cs = $MY ? ' DEFAULT CHARSET=utf8mb4' : '';
    $txt = $MY ? 'LONGTEXT' : 'TEXT';
    $db->exec("CREATE TABLE IF NOT EXISTS central_links (token VARCHAR(64) NOT NULL PRIMARY KEY, tipo VARCHAR(20) NOT NULL,
        dados $txt NOT NULL, pdf $txt NULL, atualizado INT NOT NULL)$cs");
    $id = $MY ? 'INT NOT NULL AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    $db->exec("CREATE TABLE IF NOT EXISTS central_respostas (id $id, token VARCHAR(64) NOT NULL, tipo VARCHAR(20) NOT NULL,
        dados $txt NOT NULL, arquivo $txt NULL, ip VARCHAR(45) NULL, criado INT NOT NULL)$cs");
}

function cl_token_ok($t) { return is_string($t) && preg_match('/^[A-Za-z0-9_-]{20,64}$/', $t) === 1; }

/** $pdf: null = mantém o atual; '' = remove; texto = base64 do PDF. */
function cl_gravar_link($db, $token, $tipo, $dadosJson, $pdf) {
    $existe = $db->prepare("SELECT 1 FROM central_links WHERE token = ?");
    $existe->execute([$token]);
    if ($existe->fetchColumn()) {
        if ($pdf === null) $db->prepare("UPDATE central_links SET tipo = ?, dados = ?, atualizado = ? WHERE token = ?")->execute([$tipo, $dadosJson, time(), $token]);
        else $db->prepare("UPDATE central_links SET tipo = ?, dados = ?, pdf = ?, atualizado = ? WHERE token = ?")->execute([$tipo, $dadosJson, $pdf === '' ? null : $pdf, time(), $token]);
    } else {
        $db->prepare("INSERT INTO central_links (token, tipo, dados, pdf, atualizado) VALUES (?, ?, ?, ?, ?)")
           ->execute([$token, $tipo, $dadosJson, ($pdf === null || $pdf === '') ? null : $pdf, time()]);
    }
}

function cl_link($db, $token) {
    if (!cl_token_ok($token)) return null;
    $st = $db->prepare("SELECT token, tipo, dados, pdf IS NOT NULL AS tem_pdf FROM central_links WHERE token = ?");
    $st->execute([$token]);
    $r = $st->fetch();
    if (!$r) return null;
    $r['dados'] = json_decode((string)$r['dados'], true) ?: [];
    return $r;
}

function cl_atualizar_dados($db, $token, array $dados) {
    $db->prepare("UPDATE central_links SET dados = ?, atualizado = ? WHERE token = ?")->execute([json_encode($dados, JSON_UNESCAPED_UNICODE), time(), $token]);
}

/** Guarda a resposta para a Central buscar. Limita a 30 respostas por link (evita abuso). */
function cl_responder($db, $token, $tipo, array $dados, $arquivoB64 = null) {
    $n = $db->prepare("SELECT COUNT(*) FROM central_respostas WHERE token = ?");
    $n->execute([$token]);
    if ((int)$n->fetchColumn() >= 30) throw new Exception('Muitas tentativas. Fale com o escritório.');
    $db->prepare("INSERT INTO central_respostas (token, tipo, dados, arquivo, ip, criado) VALUES (?, ?, ?, ?, ?, ?)")
       ->execute([$token, $tipo, json_encode($dados, JSON_UNESCAPED_UNICODE), $arquivoB64, substr($_SERVER['REMOTE_ADDR'] ?? '', 0, 45), time()]);
}

/** Mesmo critério da Central: PDF com dicionário de assinatura (/ByteRange). */
function cl_parece_assinado($bin) {
    if (strlen($bin) < 100 || substr($bin, 0, 5) !== '%PDF-') return false;
    if (strpos($bin, '/ByteRange') === false) return false;
    return preg_match('#/Type\s*/Sig\b|/FT\s*/Sig\b|/Filter\s*/Adobe\.PPKLite|/SubFilter#', $bin) === 1;
}
