// Graficos do painel (Chart.js). Cores vem das variaveis CSS (claro/escuro).
(function () {
  if (!window.Chart || !window.PAINEL) return;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmtBRL = v => 'R$ ' + Number(v).toLocaleString('pt-BR', {minimumFractionDigits: 0, maximumFractionDigits: 0});
  const fmtN = v => Number(v).toLocaleString('pt-BR');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = css('--mut');
  Chart.defaults.borderColor = css('--grid');
  const base = (money, legend) => ({
    responsive: true, maintainAspectRatio: false, interaction: {mode: 'index', intersect: false},
    plugins: {legend: {display: legend, position: 'top', align: 'start', labels: {boxWidth: 10, boxHeight: 10, usePointStyle: true, color: css('--ink')}},
      tooltip: {callbacks: {label: c => ' ' + c.dataset.label + ': ' + (money ? fmtBRL(c.parsed.y ?? c.parsed.x) : fmtN(c.parsed.y ?? c.parsed.x))}}},
    scales: {x: {grid: {display: false}, ticks: {maxRotation: 0, autoSkip: true, maxTicksLimit: 8}},
             y: {beginAtZero: true, border: {display: false}, ticks: {callback: v => money ? fmtBRL(v) : fmtN(v), maxTicksLimit: 5}}}
  });
  const cores = [css('--s1'), css('--s2')];
  document.querySelectorAll('canvas[data-g]').forEach(cv => {
    const g = PAINEL[cv.dataset.g]; if (!g) return;
    const ds = g.series.map((s, i) => g.tipo === 'line'
      ? {label: s.nome, data: s.dados, borderColor: cores[i], backgroundColor: cores[i], borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: .25}
      : {label: s.nome, data: s.dados, backgroundColor: cores[i], borderRadius: 4, borderSkipped: 'start', maxBarThickness: 28, borderColor: css('--card'), borderWidth: {left: 1, right: 1}});
    const o = base(!!g.dinheiro, g.series.length > 1);
    if (g.horizontal) { o.indexAxis = 'y'; [o.scales.x, o.scales.y] = [o.scales.y, {grid: {display: false}, border: {display: false}}];
      o.plugins.tooltip.callbacks.label = c => ' ' + (g.dinheiro ? fmtBRL(c.parsed.x) : fmtN(c.parsed.x)); }
    new Chart(cv, {type: g.tipo === 'line' ? 'line' : 'bar', data: {labels: g.rotulos, datasets: ds}, options: o});
  });
})();
