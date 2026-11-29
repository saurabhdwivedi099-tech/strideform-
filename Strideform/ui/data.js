(() => {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('data.css', document.currentScript?.src || document.baseURI).href;
  document.head.append(css);

  const state = { rows: [], fields: [], ready: false, loading: false, busy: false, view: 'register', editing: null };
  let dialog, content, notice, navigation, panel, trigger;
  const navItems = [
    ['register', 'Observations'],
    ['new', 'Add observation'],
    ['field', 'Add measurement']
  ];
  const angleKeys = ['knee1', 'knee2', 'knee3', 'knee4', 'knee5'];
  const baseKeys = new Set([...angleKeys, 'speed', 'time', 'meanKnee', 'id']);
  const requiredKeys = new Set(['knee1', 'speed']);

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function button(text, action, className = 'sf-data-btn') {
    const el = element('button', text, className);
    el.type = 'button';
    el.addEventListener('click', action);
    return el;
  }

  function announce(message = '', failure = false) {
    notice.textContent = message;
    notice.classList.toggle('sf-data-failure', failure);
    notice.hidden = !message;
  }

  async function getJSON(url, options) {
    const response = await fetch(url, { cache: 'no-store', ...options });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || 'The server could not complete this request.');
    }
    if (response.status === 204) return {};
    return response.json();
  }

  async function refresh() {
    const result = await getJSON('/api/data');
    if (!Array.isArray(result.rows) || !Array.isArray(result.fields)) {
      throw new Error('The dataset could not be read.');
    }
    state.rows = result.rows;
    state.fields = result.fields;
    state.ready = true;
  }

  function setView(view, editRow = null) {
    if (state.busy) return;
    state.view = view;
    state.editing = editRow;
    announce();
    render();
  }

  function render() {
    navigation.querySelectorAll('button').forEach(el => {
      const active = el.dataset.view === (state.view === 'edit' ? 'register' : state.view);
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
      el.disabled = !state.ready || state.busy;
    });
    content.replaceChildren();
    if (!state.ready) {
      if (state.loading) content.append(element('p', 'Loading observations…', 'sf-data-note'));
      else content.append(button('Reload data', load));
      return;
    }
    if (state.view === 'register') renderRegister();
    else if (state.view === 'field') renderFieldForm();
    else renderObservationForm();
    panel.scrollTop = 0;
  }

  function header(title, subtitle) {
    const block = element('div', undefined, 'sf-data-subhead');
    block.append(element('h3', title));
    if (subtitle) block.append(element('p', subtitle));
    return block;
  }

  function renderRegister() {
    const wrap = element('div', undefined, 'sf-data-register-head');
    const count = state.rows.length;
    wrap.append(header(`${count} ${count === 1 ? 'observation' : 'observations'}`, 'Select an athlete ID to edit its measurements.'));
    const link = element('a', 'Export CSV', 'sf-data-btn sf-data-export');
    link.href = '/api/export.csv';
    link.download = 'strideform-observations.csv';
    wrap.append(link);
    content.append(wrap);

    const scroller = element('div', undefined, 'sf-data-table-wrap');
    scroller.tabIndex = 0;
    scroller.setAttribute('role', 'region');
    scroller.setAttribute('aria-label', 'Athlete measurements, scroll for all columns');
    const table = element('table', undefined, 'sf-data-table');
    const fields = state.fields.filter(f => f.key !== 'id');
    const ordered = ['knee1', 'speed', 'time', 'knee2', 'knee3', 'knee4', 'knee5', 'meanKnee'];
    const tableFields = [...ordered.map(k => fields.find(f => f.key === k)).filter(Boolean),
      ...fields.filter(f => !ordered.includes(f.key))];
    const tr = table.createTHead().insertRow();
    for (const field of [{ label: 'Athlete ID' }, ...tableFields]) {
      const th = element('th', field.label);
      th.scope = 'col';
      if (field.unit) th.append(element('span', field.unit, 'sf-data-unit'));
      tr.append(th);
    }
    const tbody = table.createTBody();
    for (const row of state.rows) {
      const tr = tbody.insertRow();
      const idCell = element('th');
      idCell.scope = 'row';
      const edit = button(row.id, () => {
        setView('edit', row);
        content.querySelector('input:not([readonly])')?.focus();
      }, 'sf-data-edit');
      edit.setAttribute('aria-label', 'Edit athlete ' + row.id);
      idCell.append(edit);
      tr.append(idCell);
      tableFields.forEach(f => { tr.insertCell().textContent = row[f.key] ?? '—'; });
    }
    scroller.append(table);
    content.append(scroller);
  }

  function control(group, name, label, { unit, type = 'text', required = false, initial, placeholder } = {}) {
    const holder = element('label', undefined, 'sf-data-control');
    const caption = element('span', label, 'sf-data-control-name');
    if (unit) caption.append(element('span', ' (' + unit + ')', 'sf-data-control-unit'));
    if (required) {
      const star = element('span', ' *', 'sf-data-required');
      star.setAttribute('aria-hidden', 'true');
      caption.append(star);
    }
    const input = element('input');
    input.type = type;
    input.name = name;
    input.required = required;
    input.autocomplete = 'off';
    if (type === 'number') input.step = 'any';
    if (initial != null) input.value = initial;
    if (placeholder) input.placeholder = placeholder;
    holder.append(caption, input);
    group.append(holder);
    return input;
  }

  function numericControl(group, f, row) {
    const input = control(group, f.key, f.label, {
      type: 'number', unit: f.unit, required: requiredKeys.has(f.key), initial: row?.[f.key]
    });
    if (angleKeys.includes(f.key)) {
      input.min = 0;
      input.max = 180;
    } else if (f.key === 'speed' || f.key === 'time') {
      input.min = 0;
      input.addEventListener('input', () => {
        input.setCustomValidity(input.value !== '' && input.valueAsNumber <= 0 ? 'Enter a value greater than zero.' : '');
      });
    }
    return input;
  }

  function fieldsGroup(form, legendText) {
    const box = element('fieldset', undefined, 'sf-data-group');
    box.append(element('legend', legendText));
    const grid = element('div', undefined, 'sf-data-grid');
    box.append(grid);
    form.append(box);
    return grid;
  }

  function actions(form, label) {
    const bar = element('div', undefined, 'sf-data-actions');
    const submit = element('button', label, 'sf-data-btn sf-data-primary');
    submit.type = 'submit';
    bar.append(button('Cancel', () => setView('register')), submit);
    form.append(bar);
  }

  function renderObservationForm() {
    const row = state.view === 'edit' ? state.editing : null;
    content.append(header(row ? 'Edit ' + row.id : 'Add an observation', 'Enter one athlete’s measured angles and flying 30 m speed. Required measurements are marked with *.'));
    const form = element('form');
    const measurements = fieldsGroup(form, 'Athlete record');
    const idInput = control(measurements, 'id', 'Athlete ID', { initial: row?.id, placeholder: 'Assign automatically' });
    idInput.readOnly = Boolean(row);
    idInput.maxLength = 32;
    idInput.pattern = '[A-Za-z0-9_\\-]{1,32}';
    idInput.title = 'Use up to 32 letters, numbers, underscores or hyphens.';
    const numeric = [];
    for (const key of ['knee1', 'speed', 'time']) {
      const f = state.fields.find(f => f.key === key);
      if (f) numeric.push(numericControl(measurements, f, row));
    }
    const extra = state.fields.filter(f => angleKeys.slice(1).includes(f.key) || !baseKeys.has(f.key));
    if (extra.length) {
      const optional = fieldsGroup(form, 'Additional measurements');
      extra.forEach(f => numeric.push(numericControl(optional, f, row)));
    }
    actions(form, row ? 'Save changes' : 'Save observation');
    form.addEventListener('submit', event => {
      event.preventDefault();
      const values = {};
      for (const field of numeric) {
        const value = field.value === '' ? null : field.valueAsNumber;
        if (row ? value !== (row[field.name] ?? null) : value !== null) values[field.name] = value;
      }
      if (row && !Object.keys(values).length) {
        announce('This record has no changes to save.');
        return;
      }
      if (row) save(form, '/api/observations/' + encodeURIComponent(row.id), 'PATCH', { values }, row.id + ' updated.');
      else {
        const id = idInput.value.trim();
        save(form, '/api/observations', 'POST', id ? { id, values } : { values }, 'Observation saved.');
      }
    });
    content.append(form);
  }

  function renderFieldForm() {
    content.append(header('Add a measurement', 'Give the measurement a name and unit. You can then add its value to new or existing athlete records.'));
    const form = element('form');
    const grid = fieldsGroup(form, 'Measurement details');
    const label = control(grid, 'label', 'Measurement name', { required: true, placeholder: 'e.g. Hip angle at contact' });
    label.maxLength = 60;
    const unit = control(grid, 'unit', 'Unit', { required: true, placeholder: 'e.g. degrees' });
    unit.maxLength = 16;
    actions(form, 'Add measurement');
    form.addEventListener('submit', event => {
      event.preventDefault();
      save(form, '/api/fields', 'POST', { label: label.value.trim(), unit: unit.value.trim() }, 'Measurement added. Select an athlete ID to enter a value.');
    });
    content.append(form);
  }

  async function save(form, url, method, body, message) {
    if (state.busy) return;
    const controls = [...form.elements, ...navigation.querySelectorAll('button')];
    state.busy = true;
    controls.forEach(el => { el.disabled = true; });
    announce('Saving…');
    let saved = false;
    try {
      await getJSON(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      saved = true;
      window.dispatchEvent(new Event('strideform:data-changed'));
      state.view = 'register';
      state.editing = null;
      await refresh();
    } catch (error) {
      if (saved) state.ready = false;
      announce(saved ? 'Saved. Reload the data to see the latest records.' : error.message, true);
    } finally {
      state.busy = false;
      controls.forEach(el => { el.disabled = false; });
      if (saved) {
        render();
        if (state.ready) announce(message);
        if (dialog.open) navigation.querySelector('button').focus();
      }
    }
  }

  async function load() {
    if (state.loading || state.busy) return;
    state.loading = true;
    state.ready = false;
    announce();
    render();
    try {
      await refresh();
    } catch (error) {
      announce(error.message, true);
    } finally {
      state.loading = false;
      render();
    }
  }

  function setup() {
    trigger = document.getElementById('open-data');
    if (!trigger) return;
    dialog = element('dialog', undefined, 'sf-register');
    dialog.setAttribute('aria-labelledby', 'sf-data-title');
    const top = element('div', undefined, 'sf-data-top');
    const heading = element('h2', 'Dataset');
    heading.id = 'sf-data-title';
    const close = button('×', () => dialog.close(), 'sf-data-close');
    close.setAttribute('aria-label', 'Close dataset');
    top.append(heading, close);
    navigation = element('nav', undefined, 'sf-data-nav');
    navigation.setAttribute('aria-label', 'Dataset actions');
    for (const [view, label] of navItems) {
      const item = button(label, () => setView(view), 'sf-data-nav-item');
      item.dataset.view = view;
      navigation.append(item);
    }
    panel = element('div', undefined, 'sf-data-panel');
    notice = element('p', undefined, 'sf-data-status');
    notice.setAttribute('role', 'status');
    notice.setAttribute('aria-live', 'polite');
    notice.hidden = true;
    content = element('div');
    panel.append(notice, content);
    dialog.append(top, navigation, panel);
    dialog.addEventListener('close', () => trigger.focus());
    document.body.append(dialog);
    trigger.addEventListener('click', () => {
      if (dialog.open) return;
      state.view = 'register';
      state.editing = null;
      dialog.showModal();
      load();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup, { once: true });
  else setup();
})();
