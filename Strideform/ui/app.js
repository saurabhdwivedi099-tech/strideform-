(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const angle = get('angle');
  const slider = get('angle-range');
  const target = get('target-select');
  const customBox = get('custom-fields');
  const targetLabel = () => target.selectedOptions[0].textContent;
  const targetUnit = () => target.value === 'speed' ? 'm/s' : '°';
  const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
  const nice = value => Number(value.toFixed(2)).toString();
  let dataset = { rows: [], fields: [] };
  let loaded = false;
  let observationRequest = 0;
  let predictionRequest = 0;
  let pendingTimer;
  let lastChart = null;
  let controller;
  const selected = new Map();

  function drawLeg(value) {
    const svg = get('leg-figure');
    if (!isFiniteNumber(value) || value < 0 || value > 180) { svg.replaceChildren(); return; }
    const knee = { x: 164, y: 73 };
    const radians = deg => deg * Math.PI / 180;
    const at = (degrees, length) => ({ x: knee.x + length * Math.cos(radians(degrees)), y: knee.y + length * Math.sin(radians(degrees)) });
    const hipDirection = -132, shinDirection = hipDirection - value;
    const hip = at(hipDirection, 72), ankle = at(shinDirection, 58);
    const arcStart = at(hipDirection, 21), arcEnd = at(shinDirection, 21);
    const coordinate = point => point.x.toFixed(2) + ' ' + point.y.toFixed(2);
    const floor = ankle.y + 9;
    const angleText = at(hipDirection - value / 2, 40);
    // All substituted values are finite geometry derived from the numeric angle.
    svg.innerHTML = `
      <g stroke="#779a7e" stroke-width="1" fill="none">
        <path d="M38 ${floor} H294" opacity=".48"/>
        <path d="M${hip.x-5} ${hip.y} H59 M${knee.x+6} ${knee.y} H253 M${ankle.x+9} ${ankle.y+1} H268" stroke-dasharray="2.3 3.4"/>
      </g>
      <g font-family="Segoe UI,Arial,sans-serif" font-size="11.5" fill="#496252">
        <text x="42" y="${hip.y+4}" text-anchor="end">Hip</text>
        <text x="259" y="${knee.y+4}">Knee</text>
        <text x="275" y="${ankle.y+5}">Ankle</text>
      </g>
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="M${coordinate(hip)} L${coordinate(knee)} L${coordinate(ankle)}" stroke="#2f6250" stroke-width="12"/>
        <path d="M${coordinate(hip)} L${coordinate(knee)} L${coordinate(ankle)}" stroke="#95b79a" stroke-width="6"/>
        <path d="M${ankle.x-5} ${ankle.y-1} Q${ankle.x-7} ${floor-1} ${ankle.x-1} ${floor-1} L${ankle.x+25} ${floor-1} Q${ankle.x+28} ${floor-2} ${ankle.x+20} ${floor-5} L${ankle.x+4} ${ankle.y-3}" fill="#738f78" stroke="#315c4b" stroke-width="1.7"/>
        <path d="M${coordinate(arcStart)} A21 21 0 0 0 ${coordinate(arcEnd)}" stroke="#28805a" stroke-width="1.8"/>
      </g>
      <g stroke="#295b49" fill="#d2e89e" stroke-width="2">
        <circle cx="${hip.x}" cy="${hip.y}" r="4.4"/><circle cx="${knee.x}" cy="${knee.y}" r="5.3"/>
        <circle cx="${ankle.x}" cy="${ankle.y}" r="3.6"/>
      </g>
      <text x="${angleText.x-4}" y="${angleText.y+3}" text-anchor="end" font-family="Segoe UI,Arial,sans-serif" font-size="13.5" font-weight="650" fill="#245f46">${nice(value)}°</text>`;
  }

  function selectedKeys() { return ['knee1', ...selected.keys()]; }
  function completeRows() {
    const keys = [...selectedKeys(), target.value];
    return dataset.rows.filter(row => keys.every(key => isFiniteNumber(row[key])));
  }
  function bounds(rows, key) {
    let min = Infinity, max = -Infinity;
    for (const row of rows) if (isFiniteNumber(row[key])) { min = Math.min(min, row[key]); max = Math.max(max, row[key]); }
    return min === Infinity ? null : [min, max];
  }
  function syncAngle() {
    const range = bounds(completeRows(), 'knee1');
    const value = angle.valueAsNumber;
    get('range-start').textContent = range ? nice(range[0]) + '°' : '—';
    get('range-end').textContent = range ? nice(range[1]) + '°' : '—';
    slider.disabled = !range || range[0] === range[1];
    if (range) {
      angle.min = slider.min = range[0];
      angle.max = slider.max = range[1];
      if (isFiniteNumber(value)) slider.value = value;
      slider.style.setProperty('--fill', (range[1] === range[0] ? 0 : 100 * (+slider.value - range[0]) / (range[1] - range[0])) + '%');
    } else { angle.removeAttribute('min'); angle.removeAttribute('max'); }
    drawLeg(value);
  }
  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function buildFeatures() {
    customBox.replaceChildren();
    const fields = dataset.fields.filter(field => field.kind === 'custom');
    for (const key of selected.keys()) if (!fields.some(field => field.key === key)) selected.delete(key);
    if (!fields.length) customBox.append(element('p', '', 'Add a measurement and record its values in the dataset to use it as another predictor.'));
    for (const field of fields) {
      const box = element('div', 'feature');
      const label = element('label', 'feature-check');
      const check = element('input');
      check.type = 'checkbox'; check.checked = selected.has(field.key);
      label.append(check, document.createTextNode(field.label + (field.unit ? ' (' + field.unit + ')' : '')));
      const input = element('input', 'feature-value');
      input.type = 'number'; input.step = 'any'; input.inputMode = 'decimal';
      input.setAttribute('aria-label', field.label + (field.unit ? ' in ' + field.unit : ''));
      input.placeholder = 'Enter measurement';
      input.hidden = !check.checked;
      if (check.checked) input.value = selected.get(field.key);
      check.addEventListener('change', () => {
        if (check.checked) {
          const available = dataset.rows.filter(row => isFiniteNumber(row[field.key]) && isFiniteNumber(row[target.value]));
          input.value = available.length ? available[0][field.key] : '';
          selected.set(field.key, input.value);
        } else { selected.delete(field.key); }
        input.hidden = !check.checked;
        schedulePrediction();
      });
      input.addEventListener('input', () => { selected.set(field.key, input.value); schedulePrediction(); });
      box.append(label, input);
      customBox.append(box);
    }
    const link = element('button', 'text-button', 'Manage measurements');
    link.type = 'button'; link.addEventListener('click', () => get('open-data').click());
    customBox.append(link);
  }

  function resetMetrics() {
    for (const id of ['metric-n', 'metric-mae', 'metric-r2']) get(id).textContent = '—';
    get('baseline-note').textContent = '';
  }
  function unsetResult(message, announce = true) {
    lastChart = null;
    get('result-panel').setAttribute('aria-busy', 'false');
    get('result-value').textContent = '—';
    get('result-unit').textContent = targetUnit();
    get('result-sub').textContent = '';
    get('contact-chip').hidden = true;
    get('plot-group').hidden = true;
    get('result-message').hidden = false;
    get('result-message').textContent = message;
    if (announce) get('announcement').textContent = message;
    resetMetrics();
  }

  function svgNode(tag, attributes, content) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function tickStep(span, count) {
    const raw = Math.max(Number.EPSILON, span / count);
    const power = 10 ** Math.floor(Math.log10(raw));
    const scale = raw / power;
    return (scale > 5 ? 10 : scale > 2.5 ? 5 : scale > 2 ? 2.5 : scale > 1 ? 2 : 1) * power;
  }
  function renderChart() {
    if (!lastChart) return;
    const { points, estimate, model, inputs, features, name, unit } = lastChart;
    const svg = get('plot');
    const rect = svg.parentElement.getBoundingClientRect();
    const width = Math.max(230, rect.width), height = Math.max(110, rect.height);
    const margin = { left: 34, right: 10, top: 9, bottom: 24 };
    const innerW = width - margin.left - margin.right, innerH = height - margin.top - margin.bottom;
    const [x0, x1] = model.ranges.knee1;
    const fittedAt = x => estimate + model.coefficients[features.indexOf('knee1') + 1] * (x - inputs.knee1);
    let minY = Math.min(estimate, fittedAt(x0), fittedAt(x1)), maxY = Math.max(estimate, fittedAt(x0), fittedAt(x1));
    for (const p of points) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const dy = Math.max(.01, maxY - minY);
    const yStep = tickStep(dy, 4);
    const low = Math.floor((minY - dy * .03) / yStep) * yStep;
    const high = Math.ceil((maxY + dy * .03) / yStep) * yStep;
    const dx = Math.max(.01, x1 - x0), pad = dx * .045;
    const x = number => margin.left + (number - (x0 - pad)) / (dx + 2 * pad) * innerW;
    const y = number => margin.top + (high - number) / (high - low) * innerH;
    const label = { fill: '#bdcec0', 'font-size': '11.8', 'font-family': 'Segoe UI,Arial,sans-serif' };
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.setAttribute('aria-label', name + ' versus first-contact knee angle, with ' + points.length + ' athlete observations. At ' + nice(inputs.knee1) + ' degrees the model estimates ' + estimate.toFixed(2) + ' ' + unit + '.');
    svg.replaceChildren();
    for (let i = 0; i <= Math.round((high - low) / yStep); i++) {
      const value = low + i * yStep, pos = y(value);
      svg.append(svgNode('line', { x1: margin.left, x2: width - margin.right, y1: pos, y2: pos, stroke: '#3c594b', 'stroke-width': '.85', 'stroke-dasharray': '3 4' }),
        svgNode('text', { x: margin.left - 7, y: pos + 4, 'text-anchor': 'end', ...label }, nice(value)));
    }
    const step = tickStep(dx, Math.max(3, Math.min(6, Math.floor(innerW / 70))));
    for (let tick = Math.ceil((x0-pad)/step)*step, i = 0; tick <= x1 + pad + step * .001 && i < 12; tick += step, i++) {
      svg.append(svgNode('text', { x: x(tick), y: height - 6, 'text-anchor': 'middle', ...label }, nice(tick)));
    }
    for (const p of points) {
      const dot = svgNode('circle', { cx: x(p.x), cy: y(p.y), r: 4.15, fill: '#9dbdab', stroke: '#15392d', 'stroke-width': '1.2' });
      dot.append(svgNode('title', {}, p.id + ' · ' + nice(p.x) + '° · ' + nice(p.y) + ' ' + unit));
      svg.append(dot);
    }
    svg.append(svgNode('line', { x1: x(x0), y1: y(fittedAt(x0)), x2: x(x1), y2: y(fittedAt(x1)), stroke: '#c5e88a', 'stroke-width': 2.1, 'stroke-linecap': 'round' }));
    const px = x(inputs.knee1), py = y(estimate);
    svg.append(svgNode('line', { x1: px, x2: px, y1: py + 8, y2: y(low), stroke: '#b4d688', 'stroke-width': 1, 'stroke-dasharray': '3 4', opacity: '.9' }),
      svgNode('circle', { cx: px, cy: py, r: 7.3, fill: '#16382d', stroke: '#d9f99d', 'stroke-width': '1.2' }),
      svgNode('circle', { cx: px, cy: py, r: 4.2, fill: '#d9f99d' }));
  }

  function showResult(body, inputs, features) {
    const { model, estimate, points } = body;
    if (!model || !isFiniteNumber(estimate) || !Array.isArray(points) || !Array.isArray(model.ranges?.knee1) || !Array.isArray(model.coefficients)) throw new Error('The server returned an incomplete prediction.');
    const speed = target.value === 'speed', unit = targetUnit();
    get('result-panel').setAttribute('aria-busy', 'false');
    get('result-value').textContent = estimate.toFixed(speed ? 2 : 1);
    get('result-unit').textContent = unit;
    get('result-sub').textContent = speed ? (estimate * 3.6).toFixed(1) + ' km/h over the flying 30 m' : targetLabel() + ' in the source measurement sequence';
    get('contact-chip').textContent = nice(inputs.knee1) + '° input';
    get('contact-chip').hidden = false;
    get('plot-group').hidden = false;
    get('result-message').hidden = true;
    get('plot-label').textContent = targetLabel() + ' (' + unit + ')';
    get('metric-n').textContent = model.n;
    get('metric-mae').textContent = isFiniteNumber(model.mae) ? model.mae.toFixed(speed ? 2 : 1) : '—';
    if (isFiniteNumber(model.mae)) get('metric-mae').append(document.createTextNode(' '), element('small', '', unit));
    get('metric-r2').textContent = isFiniteNumber(model.r2) ? (model.r2 * 100).toFixed(1) + '%' : '—';
    get('baseline-note').textContent = isFiniteNumber(model.baselineMae) ? 'For the current fit, predicting the mean of the remaining athletes gives a baseline absolute error of ' + model.baselineMae.toFixed(2) + ' ' + unit + '.' : '';
    get('announcement').textContent = get('result-title').textContent + ' at ' + nice(inputs.knee1) + ' degrees is ' + get('result-value').textContent + ' ' + unit + '.';
    lastChart = { model, estimate, points, inputs, features, name: targetLabel(), unit };
    renderChart();
  }
  function schedulePrediction(delay = 130) {
    syncAngle();
    clearTimeout(pendingTimer);
    controller?.abort();
    const request = ++predictionRequest;
    if (!loaded) return;
    const features = selectedKeys(), inputs = { knee1: angle.valueAsNumber };
    if (!isFiniteNumber(inputs.knee1)) { unsetResult('Enter a first-contact knee angle to see an estimate.'); return; }
    const rows = completeRows(), range = bounds(rows, 'knee1');
    if (range && (inputs.knee1 < range[0] || inputs.knee1 > range[1])) {
      unsetResult('Enter an angle from ' + nice(range[0]) + '° to ' + nice(range[1]) + '°, the observed range for these inputs.');
      return;
    }
    for (const [key, value] of selected) {
      const field = dataset.fields.find(f => f.key === key);
      if (value === '' || !Number.isFinite(Number(value))) { unsetResult('Enter a value for ' + (field?.label || key) + '.'); return; }
      inputs[key] = Number(value);
    }
    get('result-panel').setAttribute('aria-busy', 'true');
    pendingTimer = setTimeout(async () => {
      controller = new AbortController();
      try {
        const response = await fetch('/api/predict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ features, target: target.value, inputs }), signal: controller.signal });
        const body = await response.json();
        if (request !== predictionRequest) return;
        if (!response.ok) throw new Error(body.error || 'The prediction could not be calculated.');
        showResult(body, inputs, features);
      } catch (error) {
        if (request === predictionRequest && error.name !== 'AbortError') unsetResult(error.message || 'The server could not complete the prediction.');
      }
    }, delay);
  }
  async function loadData() {
    const request = ++observationRequest;
    ++predictionRequest; clearTimeout(pendingTimer); controller?.abort();
    loaded = false;
    get('load-error').hidden = true;
    get('result-panel').setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/data', { cache: 'no-store' });
      const body = await response.json();
      if (request !== observationRequest) return;
      if (!response.ok || !Array.isArray(body.rows) || !Array.isArray(body.fields)) throw new Error(body.error || 'The dataset could not be loaded.');
      dataset = body; loaded = true;
      buildFeatures();
      schedulePrediction(0);
    } catch (error) {
      if (request !== observationRequest) return;
      unsetResult('The prediction will appear when the dataset is available.');
      get('load-error').querySelector('span').textContent = 'Could not load the measurements. ' + (error.message || '');
      get('load-error').hidden = false;
      slider.disabled = true;
    }
  }
  target.addEventListener('change', () => {
    const speed = target.value === 'speed';
    get('page-title').textContent = speed ? 'Speed predictor' : 'Knee angle predictor';
    document.title = 'Strideform · ' + get('page-title').textContent;
    get('intro-text').textContent = speed ? 'Estimate flying 30 m speed from the knee angle at first ground contact.' : 'Estimate another recorded knee angle from the first-contact reading.';
    get('result-title').textContent = speed ? 'Predicted speed' : 'Predicted ' + targetLabel().toLowerCase();
    unsetResult('Fitting the selected target…', false);
    schedulePrediction(0);
  });
  angle.addEventListener('input', () => schedulePrediction());
  slider.addEventListener('input', () => { angle.value = slider.value; schedulePrediction(); });
  get('reset-inputs').addEventListener('click', () => {
    selected.clear(); buildFeatures();
    const range = bounds(completeRows(), 'knee1');
    angle.value = range ? Math.max(range[0], Math.min(152, range[1])) : 152;
    schedulePrediction(0);
  });
  get('retry-data').addEventListener('click', loadData);
  const notes = get('model-notes');
  for (const id of ['open-notes', 'validation-notes']) get(id).addEventListener('click', () => notes.showModal());
  get('close-notes').addEventListener('click', () => notes.close());
  notes.addEventListener('click', event => {
    const rect = notes.getBoundingClientRect();
    if (event.target === notes && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) notes.close();
  });
  new ResizeObserver(renderChart).observe(get('plot').parentElement);
  window.addEventListener('strideform:data-changed', loadData);
  drawLeg(angle.valueAsNumber);
  loadData();
})();
