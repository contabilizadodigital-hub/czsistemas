// Simulador: tudo calculado no navegador, nada e salvo.
(function () {
  const f = document.querySelector('#sim form'); if (!f || !window.PREMISSAS) return;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const brl = v => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(v).toLocaleString('pt-BR', {maximumFractionDigits: 0});
  const n = v => v.toLocaleString('pt-BR', {maximumFractionDigits: 1});
  let LS = {}; try { LS = JSON.parse(sessionStorage.getItem('sim') || '{}'); } catch (e) {}
  const preencher = src => { for (const k in PREMISSAS) if (f[k]) f[k].value = (src[k] ?? PREMISSAS[k]); };
  preencher(LS);
  let chart;
  function calc() {
    const p = {}; for (const el of f.elements) if (el.name) p[el.name] = parseFloat(String(el.value).replace(',', '.')) || 0;
    try { sessionStorage.setItem('sim', JSON.stringify(p)); } catch (e) {}
    const tk = p.ticket * (1 + p.reajuste / 100), imp = p.imposto / 100, ch = p.churn / 100;
    let cli = p.clientes, acum = 0; const rows = [];
    for (let m = 1; m <= p.meses; m++) {
      cli = cli * (1 - ch) + p.novos;
      const rec = cli * tk + p.avulsos, im = rec * imp, luc = rec - im - p.fixas - p.marketing;
      acum += luc; rows.push({m, cli, rec, im, luc, acum});
    }
    const liq = tk * (1 - imp);
    const pe = liq > 0 ? (p.fixas + p.marketing - p.avulsos * (1 - imp)) / liq : 0;
    const meta = liq > 0 ? (p.fixas + p.marketing + p.meta - p.avulsos * (1 - imp)) / liq : 0;
    const cac = p.novos > 0 ? p.marketing / p.novos : 0, ltv = ch > 0 ? liq / ch : 0;
    const mMeta = rows.find(r => r.luc >= p.meta);
    const ult = rows[rows.length - 1];
    const k = (r, v, d) => `<div class="kpi"><div class="r">${r}</div><div class="v">${v}</div><div class="d">${d || ''}</div></div>`;
    document.getElementById('simk').innerHTML =
      k(`Receita no mês ${p.meses}`, brl(ult.rec), `${n(ult.cli)} clientes`) +
      k(`Lucro no mês ${p.meses}`, brl(ult.luc), `margem ${n(ult.rec ? ult.luc / ult.rec * 100 : 0)}%`) +
      k(`Lucro acumulado`, brl(ult.acum), `em ${p.meses} meses`) +
      k('Ponto de equilíbrio', `${Math.max(0, Math.ceil(pe))} clientes`, 'para lucro zero') +
      k('Para bater a meta', `${Math.max(0, Math.ceil(meta))} clientes`, mMeta ? `atingida no mês ${mMeta.m}` : `não atinge em ${p.meses} meses`) +
      k('CAC · LTV', `${brl(cac)} · ${ltv ? brl(ltv) : '∞'}`, ltv && cac ? `LTV/CAC ${n(ltv / cac)}× (bom: ≥3×) · payback ${n(cac / liq)} meses` : 'informe marketing, novos e cancelamento');
    document.getElementById('simt').innerHTML = '<tr><th>Mês</th><th class="n">Clientes</th><th class="n">Receita</th><th class="n">Imposto</th><th class="n">Lucro</th><th class="n">Acumulado</th></tr>' +
      rows.map(r => `<tr><td>${r.m}</td><td class="n">${n(r.cli)}</td><td class="n">${brl(r.rec)}</td><td class="n">${brl(r.im)}</td><td class="n">${brl(r.luc)}</td><td class="n">${brl(r.acum)}</td></tr>`).join('');
    const data = {labels: rows.map(r => 'Mês ' + r.m), datasets: [
      {label: 'Receita', data: rows.map(r => r.rec), borderColor: css('--s1'), backgroundColor: css('--s1'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: .25},
      {label: 'Lucro', data: rows.map(r => r.luc), borderColor: css('--s2'), backgroundColor: css('--s2'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: .25}]};
    if (chart) { chart.data = data; chart.update('none'); return; }
    if (!window.Chart) return;
    chart = new Chart(document.getElementById('simg'), {type: 'line', data, options: {responsive: true, maintainAspectRatio: false, interaction: {mode: 'index', intersect: false},
      plugins: {legend: {position: 'top', align: 'start', labels: {boxWidth: 10, boxHeight: 10, usePointStyle: true, color: css('--ink')}},
        tooltip: {callbacks: {label: c => ' ' + c.dataset.label + ': ' + brl(c.parsed.y)}}},
      scales: {x: {grid: {display: false}, ticks: {maxTicksLimit: 8}}, y: {border: {display: false}, ticks: {callback: brl, maxTicksLimit: 5}}}}});
  }
  f.addEventListener('input', calc);
  document.getElementById('restaurar').onclick = () => { preencher({}); calc(); };
  calc();
})();
