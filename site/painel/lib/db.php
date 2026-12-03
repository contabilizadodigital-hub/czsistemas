<?php
declare(strict_types=1);

function cfg(?string $k = null)
{
    static $c = null;
    if ($c === null) {
        $f = __DIR__ . '/../config.php';
        if (!is_file($f)) {
            http_response_code(500);
            exit('Falta o arquivo config.php. Copie config.example.php para config.php e preencha.');
        }
        $c = require $f;
        date_default_timezone_set($c['timezone'] ?? 'America/Sao_Paulo');
    }
    return $k === null ? $c : ($c[$k] ?? null);
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo) return $pdo;
    $c = cfg();
    $pdo = new PDO(
        "mysql:host={$c['db_host']};dbname={$c['db_name']};charset=utf8mb4",
        $c['db_user'], $c['db_pass'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
    );
    $pdo->exec("SET time_zone = '" . date('P') . "'");
    migrar($pdo);
    return $pdo;
}

function q(string $sql, array $p = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($p);
    return $st;
}

function kv_get(string $k, $default = null)
{
    $v = q('SELECT valor FROM pc_kv WHERE chave=?', [$k])->fetchColumn();
    return $v === false ? $default : $v;
}

function kv_set(string $k, string $v): void
{
    q('INSERT INTO pc_kv (chave, valor) VALUES (?,?) ON DUPLICATE KEY UPDATE valor=VALUES(valor)', [$k, $v]);
}

/** Cria/atualiza as tabelas automaticamente. Tudo com prefixo pc_ para nao conflitar com o admin atual. */
function migrar(PDO $pdo): void
{
    $versao = 2;
    try {
        $atual = (int)$pdo->query("SELECT valor FROM pc_kv WHERE chave='schema'")->fetchColumn();
        if ($atual >= $versao) return;
    } catch (PDOException $e) { /* primeira execucao */ }

    $e = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
    $sqls = [
        "CREATE TABLE IF NOT EXISTS pc_kv (chave VARCHAR(80) PRIMARY KEY, valor TEXT) $e",
        "CREATE TABLE IF NOT EXISTS pc_metricas (
            fonte VARCHAR(30) NOT NULL, data DATE NOT NULL, metrica VARCHAR(60) NOT NULL,
            dimensao VARCHAR(190) NOT NULL DEFAULT '', valor DECIMAL(18,4) NOT NULL DEFAULT 0,
            PRIMARY KEY (fonte, metrica, data, dimensao), KEY idx_data (data)) $e",
        "CREATE TABLE IF NOT EXISTS pc_posts (
            fonte VARCHAR(30) NOT NULL, post_id VARCHAR(120) NOT NULL, data DATETIME NULL,
            tipo VARCHAR(40) NULL, legenda TEXT NULL, link VARCHAR(500) NULL, thumb VARCHAR(1000) NULL,
            alcance INT NOT NULL DEFAULT 0, views INT NOT NULL DEFAULT 0, curtidas INT NOT NULL DEFAULT 0,
            comentarios INT NOT NULL DEFAULT 0, compartilhamentos INT NOT NULL DEFAULT 0,
            salvos INT NOT NULL DEFAULT 0, novos_seguidores INT NOT NULL DEFAULT 0,
            atualizado_em DATETIME NOT NULL, PRIMARY KEY (fonte, post_id), KEY idx_data (data)) $e",
        "CREATE TABLE IF NOT EXISTS pc_sync_log (
            id INT AUTO_INCREMENT PRIMARY KEY, quando DATETIME NOT NULL, fonte VARCHAR(30) NOT NULL,
            ok TINYINT NOT NULL, linhas INT NOT NULL DEFAULT 0, mensagem TEXT NULL, KEY idx_f (fonte, quando)) $e",
        "CREATE TABLE IF NOT EXISTS pc_wa_cliques (
            id INT AUTO_INCREMENT PRIMARY KEY, quando DATETIME NOT NULL, origem VARCHAR(60) NOT NULL,
            campanha VARCHAR(100) NOT NULL DEFAULT '', visitante CHAR(16) NOT NULL DEFAULT '',
            referer VARCHAR(300) NULL, KEY idx_q (quando), KEY idx_o (origem)) $e",
        "CREATE TABLE IF NOT EXISTS pc_clientes (
            id INT AUTO_INCREMENT PRIMARY KEY, nome VARCHAR(160) NOT NULL, documento VARCHAR(20) NULL,
            honorario DECIMAL(12,2) NOT NULL DEFAULT 0, dia_vencimento TINYINT NOT NULL DEFAULT 10,
            ativo TINYINT NOT NULL DEFAULT 1, inicio DATE NULL, apelidos VARCHAR(300) NULL,
            criado_em DATETIME NOT NULL) $e",
        "CREATE TABLE IF NOT EXISTS pc_lancamentos (
            id INT AUTO_INCREMENT PRIMARY KEY, data DATE NOT NULL, tipo ENUM('receita','despesa') NOT NULL,
            categoria VARCHAR(80) NOT NULL DEFAULT 'Sem categoria', descricao VARCHAR(300) NOT NULL DEFAULT '',
            cliente_id INT NULL, valor DECIMAL(12,2) NOT NULL, status ENUM('pago','pendente') NOT NULL DEFAULT 'pago',
            origem VARCHAR(20) NOT NULL DEFAULT 'manual', chave_unica VARCHAR(120) NULL, chave_extrato VARCHAR(120) NULL,
            criado_em DATETIME NOT NULL, UNIQUE KEY uq_chave (chave_unica), UNIQUE KEY uq_ext (chave_extrato), KEY idx_data (data),
            KEY idx_cli (cliente_id)) $e",
        "CREATE TABLE IF NOT EXISTS pc_tendencias (
            id INT AUTO_INCREMENT PRIMARY KEY, tipo VARCHAR(20) NOT NULL, semente VARCHAR(120) NOT NULL DEFAULT '',
            termo VARCHAR(200) NOT NULL, extra TEXT NULL, coletado_em DATETIME NOT NULL,
            UNIQUE KEY uq (tipo, semente, termo), KEY idx_t (tipo, coletado_em)) $e",
        "CREATE TABLE IF NOT EXISTS pc_regras (
            id INT AUTO_INCREMENT PRIMARY KEY, contem VARCHAR(120) NOT NULL, categoria VARCHAR(80) NOT NULL,
            tipo ENUM('receita','despesa','') NOT NULL DEFAULT '') $e",
    ];
    foreach ($sqls as $s) $pdo->exec($s);

    // regras iniciais de categorizacao do extrato (voce pode editar na tela de Importar)
    if ((int)$pdo->query('SELECT COUNT(*) FROM pc_regras')->fetchColumn() === 0) {
        $padrao = [
            ['TARIFA', 'Tarifas bancárias', 'despesa'], ['CESTA', 'Tarifas bancárias', 'despesa'],
            ['IOF', 'Tarifas bancárias', 'despesa'], ['DAS', 'Impostos', 'despesa'],
            ['SIMPLES NACIONAL', 'Impostos', 'despesa'], ['DARF', 'Impostos', 'despesa'],
            ['FACEBK', 'Marketing', 'despesa'], ['META', 'Marketing', 'despesa'],
            ['GOOGLE', 'Marketing / Software', 'despesa'], ['TIKTOK', 'Marketing', 'despesa'],
            ['WINDSOR', 'Software', 'despesa'], ['HOSTGATOR', 'Software', 'despesa'],
            ['HOSTINGER', 'Software', 'despesa'], ['ALUGUEL', 'Aluguel', 'despesa'],
            ['ENERGIA', 'Energia / Água', 'despesa'], ['SANEAMENTO', 'Energia / Água', 'despesa'],
            ['VIVO', 'Telefone / Internet', 'despesa'], ['CLARO', 'Telefone / Internet', 'despesa'],
            ['TIM ', 'Telefone / Internet', 'despesa'], ['PRO LABORE', 'Pró-labore', 'despesa'],
            ['RENDIMENTO', 'Rendimentos', 'receita'], ['PIX RECEBIDO', 'Honorários', 'receita'],
        ];
        $st = $pdo->prepare('INSERT INTO pc_regras (contem, categoria, tipo) VALUES (?,?,?)');
        foreach ($padrao as $r) $st->execute($r);
    }
    $pdo->exec("INSERT INTO pc_kv (chave, valor) VALUES ('schema', '$versao') ON DUPLICATE KEY UPDATE valor='$versao'");
}
