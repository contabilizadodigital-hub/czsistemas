<?php
require __DIR__ . '/lib/app.php';
iniciar_sessao();
$_SESSION = [];
session_destroy();
header('Location: index.php');
