<?php
// Configuração da ligação com a Central do Escritório.
// Baixe este arquivo já preenchido na Central (Integrações → Portal → Baixar central-config.php)
// e envie para a pasta api/ do site, ao lado do central.php.
define('CENTRAL_URL', 'https://central.seudominio.com.br');   // endereço da Central
define('CENTRAL_TOKEN', '');        // a Central usa para ler o financeiro (mesmo token em Integrações → Portal e Minhas Finanças)
define('CENTRAL_SSO_SECRET', '');   // igual ao SSO_SECRET da Central (login unificado)
