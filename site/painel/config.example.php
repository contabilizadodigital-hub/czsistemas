<?php
// =====================================================================
//  PAINEL CONTABILIZADO - CONFIGURACAO
//  1) Copie este arquivo para "config.php" (mesma pasta)
//  2) Preencha os dados abaixo
//  3) Nunca envie o config.php para ninguem (tem senhas)
// =====================================================================
return [
    // --- Banco MySQL (cPanel > Bancos de dados MySQL) ---
    'db_host' => 'localhost',
    'db_name' => 'SEUUSUARIO_painel',
    'db_user' => 'SEUUSUARIO_painel',
    'db_pass' => 'SENHA_DO_BANCO',

    // --- Windsor.ai (windsor.ai > menu do usuario > API Key) ---
    'windsor_api_key' => 'COLE_SUA_API_KEY_AQUI',

    // --- Token secreto para rodar a sincronizacao pela URL (cron via wget/curl) ---
    // Gere qualquer texto longo e aleatorio. Ex.: 7f3a9c1e5b...
    'cron_token' => 'TROQUE_POR_UM_TEXTO_LONGO_ALEATORIO',

    // --- WhatsApp (somente numeros, com 55 + DDD) ---
    'whatsapp_numero' => '5500000000000',
    'whatsapp_mensagem_padrao' => 'Ola! Vim pelo {origem} e quero falar sobre contabilidade.',

    // --- Resumo semanal por e-mail (toda segunda-feira) ---
    'email_resumo' => '',            // ex.: 'voce@seudominio.com.br'  (vazio = desligado)
    'email_remetente' => 'painel@contabilizadodigital.com',

    // --- Tendencias: assuntos do seu nicho que o painel monitora no Google ---
    'palavras_chave' => ['abrir mei', 'abrir empresa', 'contador online', 'contabilidade digital', 'simples nacional',
                         'imposto de renda', 'nota fiscal', 'das mei', 'pro labore', 'cnpj'],

    // --- Premissas do financeiro (usadas no diagnostico e no simulador) ---
    'aliquota_imposto' => 6.0,       // % do faturamento que vai para imposto (ex.: Simples Anexo III = 6%)
    'meta_lucro_mensal' => 10000,    // quanto voce quer de lucro por mes (R$)

    // --- Windsor: quantos dias o plano deixa ler (o plano de teste lê só 30). 0 = sem limite ---
    'dias_max' => 30,

    // --- Fuso ---
    'timezone' => 'America/Sao_Paulo',
];
