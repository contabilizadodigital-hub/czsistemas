<?php
declare(strict_types=1);

function html_resumo(): string
{
    $per = periodo('7d');
    $a = numeros($per['de'], $per['ate']);
    $b = numeros($per['de_ant'], $per['ate_ant']);
    $linhas = [
        ['Receita', brl($a['receita']), $a['receita'], $b['receita']],
        ['Despesas', brl($a['despesa']), $a['despesa'], $b['despesa']],
        ['Lucro', brl($a['lucro']), $a['lucro'], $b['lucro']],
        ['Seguidores novos', n0($a['seg_ig'] + $a['seg_tt']), $a['seg_ig'] + $a['seg_tt'], $b['seg_ig'] + $b['seg_tt']],
        ['Cliques WhatsApp', n0($a['wa']), $a['wa'], $b['wa']],
        ['Visitas no site', n0($a['sessoes']), $a['sessoes'], $b['sessoes']],
        ['Cliques do Google', n0($a['busca_cliques']), $a['busca_cliques'], $b['busca_cliques']],
        ['Gasto em anúncios', brl($a['ads_gasto']), $a['ads_gasto'], $b['ads_gasto']],
    ];
    $t = '<table cellpadding="8" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">';
    foreach ($linhas as [$n, $v, $x, $y]) {
        $var = variacao((float)$x, (float)$y);
        $vs = $var === null ? 'novo' : (($var >= 0 ? '+' : '') . n0($var) . '%');
        $t .= '<tr style="border-bottom:1px solid #eee"><td>' . h($n) . '</td><td><b>' . h($v) . '</b></td><td style="color:#666">' . $vs . '</td></tr>';
    }
    $t .= '</table>';
    $ins = '';
    foreach (insights($a, $b, $per) as [$tipo, $txt])
        $ins .= '<li style="margin:4px 0">' . ($tipo === 'bom' ? '🟢 ' : ($tipo === 'ruim' ? '🔴 ' : '🔵 ')) . h($txt) . '</li>';
    $prio = '';
    if (function_exists('diagnostico')) foreach (diagnostico() as $area => $itens) foreach ($itens as $i)
        if ($i['st'] === 'ruim') $prio .= '<li style="margin:4px 0"><b>' . h($area . ' · ' . $i['nome']) . ':</b> ' . h($i['acao']) . '</li>';
    if ($prio) $ins .= '</ul><h3>Prioridades da semana</h3><ul style="padding-left:18px">' . $prio;
    return '<div style="font-family:Arial,sans-serif;max-width:560px"><h2 style="margin:0 0 4px">Resumo da semana</h2>
        <p style="color:#666;margin:0 0 16px">' . date('d/m', strtotime($per['de'])) . ' a ' . date('d/m', strtotime($per['ate'])) .
        ' comparado com os 7 dias anteriores</p>' . $t . '<h3>O que mudou</h3><ul style="padding-left:18px">' . $ins . '</ul></div>';
}

function enviar_resumo(): bool
{
    $para = (string)cfg('email_resumo');
    $de = (string)cfg('email_remetente');
    $cab = "MIME-Version: 1.0\r\nContent-Type: text/html; charset=UTF-8\r\nFrom: Painel Contabilizado <$de>\r\n";
    return mail($para, '=?UTF-8?B?' . base64_encode('Resumo da semana · Painel Contabilizado') . '?=', html_resumo(), $cab);
}
