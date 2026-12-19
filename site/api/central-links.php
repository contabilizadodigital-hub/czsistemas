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
    // Portal do cliente: os PDFs da página (guias, documentos da empresa, certidões), em base64
    $db->exec("CREATE TABLE IF NOT EXISTS central_arquivos (token VARCHAR(64) NOT NULL, chave VARCHAR(20) NOT NULL, nome VARCHAR(150) NOT NULL,
        mime VARCHAR(60) NOT NULL, conteudo $txt NOT NULL, PRIMARY KEY (token, chave))$cs");
}

const CL_MAX_ENVIO = 5242880; // 5 MB por arquivo que o cliente envia pelo Portal
/** Tipos que o cliente pode enviar pelo Portal (mesmos da fila "Arquivos recebidos" da Central). */
const CL_TIPOS_ENVIO = ['pdf' => 'application/pdf', 'xml' => 'application/xml', 'ofx' => 'application/x-ofx', 'csv' => 'text/csv', 'txt' => 'text/plain',
    'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xls' => 'application/vnd.ms-excel', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png'];

/** Confere o conteúdo pelo começo do arquivo (não confia só na extensão). Devolve o mime ou null. */
function cl_tipo_envio($nome, $bin) {
    $ext = strtolower(pathinfo((string)$nome, PATHINFO_EXTENSION));
    if (!isset(CL_TIPOS_ENVIO[$ext]) || $bin === '') return null;
    $ini = substr($bin, 0, 8);
    if ($ext === 'pdf') return substr($ini, 0, 5) === '%PDF-' ? CL_TIPOS_ENVIO[$ext] : null;
    if ($ext === 'jpg' || $ext === 'jpeg') return substr($ini, 0, 2) === "\xFF\xD8" ? 'image/jpeg' : null;
    if ($ext === 'png') return substr($ini, 0, 4) === "\x89PNG" ? 'image/png' : null;
    if ($ext === 'xlsx') return substr($ini, 0, 2) === 'PK' ? CL_TIPOS_ENVIO[$ext] : null;
    if ($ext === 'xls') return substr($ini, 0, 4) === "\xD0\xCF\x11\xE0" ? CL_TIPOS_ENVIO[$ext] : null;
    return strpos(substr($bin, 0, 4096), "\0") === false ? CL_TIPOS_ENVIO[$ext] : null; // xml, ofx, csv, txt: texto
}

/** Troca todos os arquivos da página pelos que a Central mandou. */
function cl_gravar_arquivos($db, $token, array $lista) {
    $db->prepare("DELETE FROM central_arquivos WHERE token = ?")->execute([$token]);
    $st = $db->prepare("INSERT INTO central_arquivos (token, chave, nome, mime, conteudo) VALUES (?, ?, ?, ?, ?)");
    foreach ($lista as $a) {
        $chave = (string)($a['chave'] ?? '');
        $b64 = (string)($a['base64'] ?? '');
        if (!preg_match('/^[a-z][0-9]{1,15}$/', $chave) || $b64 === '' || strlen($b64) > CL_MAX_PDF * 1.4) continue;
        $mime = in_array($a['mime'] ?? '', ['application/pdf', 'image/jpeg', 'image/png'], true) ? $a['mime'] : 'application/pdf';
        $st->execute([$token, $chave, mb_substr((string)($a['nome'] ?? 'arquivo'), 0, 150), $mime, $b64]);
    }
}

function cl_arquivo($db, $token, $chave) {
    $st = $db->prepare("SELECT nome, mime, conteudo FROM central_arquivos WHERE token = ? AND chave = ?");
    $st->execute([$token, (string)$chave]);
    return $st->fetch() ?: null;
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

/** Motivos do "Tive dificuldade / prefiro assinar de outro jeito" (mesmas chaves e textos da Central). */
const CL_MOTIVOS_AJUDA = [
    'dificuldade' => 'Tive dificuldade com o gov.br',
    'conta' => 'Não tenho conta gov.br prata ou ouro',
    'outro' => 'Prefiro assinar de outro jeito',
];

/** Passo a passo do gov.br (mesmo texto da Central, resumo das etapas oficiais). $pdf = link para baixar. HTML pronto. */
function cl_passos_govbr($pdf) {
    $pdf = htmlspecialchars($pdf, ENT_QUOTES, 'UTF-8');
    return [
        '<a href="' . $pdf . '">Baixe o contrato (PDF)</a> no seu celular ou computador.',
        'Abra <a href="https://assinador.iti.br" target="_blank" rel="noreferrer">assinador.iti.br</a> e entre com sua conta gov.br (CPF e senha). A conta precisa ser nível prata ou ouro.',
        'Toque em “Escolher arquivo” e escolha o contrato. Toque no lugar da assinatura, depois em “Assinar digitalmente”, e confirme com o código que chega no aplicativo gov.br.',
        'Baixe o arquivo assinado e envie aqui embaixo. Não use “Imprimir” para salvar: o arquivo impresso perde a assinatura.',
    ];
}

/** Desenhos dos passos (os mesmos traços da Central). */
const CL_DESENHOS_GOVBR = [
    ['M12 4h11l7 7v21H12z', 'M23 4v7h7', 'M21 16v10', 'M17 22l4 4 4-4'],
    ['M13 4h14a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M17 32h6', 'M20 15a3 3 0 1 0 0-.1', 'M15 25c1-3 3-4 5-4s4 1 5 4'],
    ['M8 4h13l6 6v14', 'M21 4v6h6', 'M8 4v28h11', 'M12 16h10', 'M12 21h7', 'M22 34l2-6 10-10 4 4-10 10z', 'M32 20l4 4'],
    ['M20 26V10', 'M14 16l6-6 6 6', 'M8 26v6a2 2 0 0 0 2 2h20a2 2 0 0 0 2-2v-6'],
];

function cl_desenho_govbr($i) {
    $p = '';
    foreach (CL_DESENHOS_GOVBR[$i] as $d) $p .= '<path d="' . $d . '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
    return '<svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">' . $p . '</svg>';
}
