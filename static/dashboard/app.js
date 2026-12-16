/* Kilo Model Atlas — catalog interactions. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  /* ---------- Theme ---------- */

  const root = document.documentElement;
  const themeToggle = $('#theme-toggle');
  const themeKey = 'kilo-atlas-theme';
  const storedTheme = localStorage.getItem(themeKey);
  if (storedTheme === 'light' || storedTheme === 'dark') root.dataset.theme = storedTheme;

  function systemPrefersLight() {
    return window.matchMedia('(prefers-color-scheme: light)').matches;
  }
  function isLightTheme() {
    return root.dataset.theme === 'light' || (!root.dataset.theme && systemPrefersLight());
  }
  function syncThemeButton() {
    if (!themeToggle) return;
    const light = isLightTheme();
    themeToggle.setAttribute('aria-pressed', String(light));
    themeToggle.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  }
  syncThemeButton();
  themeToggle?.addEventListener('click', () => {
    const next = isLightTheme() ? 'dark' : 'light';
    root.dataset.theme = next;
    localStorage.setItem(themeKey, next);
    syncThemeButton();
  });
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (!localStorage.getItem(themeKey)) syncThemeButton();
  });

  /* ---------- Data & elements ---------- */

  let models = [];
  try {
    models = JSON.parse($('#catalog-data')?.textContent || '[]');
  } catch {
    models = [];
  }
  const byId = new Map(models.map((model) => [model.id, model]));

  const table = $('#model-table');
  const tbody = $('#model-body');
  const rows = $$('.model-row', tbody || document);
  const searchInput = $('#search');
  const clearSearch = $('#clear-search');
  const providerFilter = $('#provider-filter');
  const modalityFilter = $('#modality-filter');
  const effortFilter = $('#effort-filter');
  const freeOnly = $('#free-only');
  const reasoningOnly = $('#reasoning-only');
  const toolsOnly = $('#tools-only');
  const sortSelect = $('#sort-select');
  const resultCount = $('#result-count');
  const emptyState = $('#empty-state');
  const scroller = $('.table-scroller');
  const sortStatus = $('#sort-status');
  const dialog = $('#detail-dialog');
  const compareTray = $('#compare-tray');
  const compareChips = $('#compare-chips');
  const compareCount = $('#compare-count');
  const compareOpen = $('#compare-open');
  const compareDialog = $('#compare-dialog');
  const compareBody = $('#compare-body');

  const MAX_COMPARE = 4;
  const compareIds = [];

  const filters = {
    q: '', provider: '', modality: '', effort: '',
    free: false, reasoning: false, tools: false,
  };

  function announce(message) {
    if (sortStatus) sortStatus.textContent = message;
  }

  /* ---------- Shareable URL state ---------- */

  function syncUrl() {
    try {
      const params = new URLSearchParams();
      if (filters.q) params.set('q', filters.q);
      if (filters.provider) params.set('provider', filters.provider);
      if (filters.modality) params.set('input', filters.modality);
      if (filters.effort) params.set('effort', filters.effort);
      if (filters.free) params.set('free', '1');
      if (filters.reasoning) params.set('reasoning', '1');
      if (filters.tools) params.set('tools', '1');
      if (sortSelect && sortSelect.value !== 'featured') params.set('sort', sortSelect.value);
      if (compareIds.length) params.set('compare', compareIds.join(','));
      const query = params.toString();
      history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
    } catch {
      /* replaceState can be blocked in sandboxed contexts — filters still work. */
    }
  }

  function readUrlState() {
    const params = new URLSearchParams(location.search);
    filters.q = params.get('q') || '';
    filters.provider = params.get('provider') || '';
    filters.modality = params.get('input') || '';
    filters.effort = params.get('effort') || '';
    filters.free = params.get('free') === '1';
    filters.reasoning = params.get('reasoning') === '1';
    filters.tools = params.get('tools') === '1';
    if (searchInput) searchInput.value = filters.q;
    for (const [control, value] of [
      [providerFilter, filters.provider],
      [modalityFilter, filters.modality],
      [effortFilter, filters.effort],
    ]) {
      if (control && [...control.options].some((option) => option.value === value)) control.value = value;
    }
    for (const [control, checked] of [
      [freeOnly, filters.free],
      [reasoningOnly, filters.reasoning],
      [toolsOnly, filters.tools],
    ]) {
      if (control) control.checked = checked;
    }
    const sort = params.get('sort');
    if (sortSelect && [...sortSelect.options].some((option) => option.value === sort)) {
      sortSelect.value = sort;
    }
    const fromUrl = [...new Set((params.get('compare') || '').split(','))].filter((id) => byId.has(id));
    compareIds.push(...fromUrl.slice(0, MAX_COMPARE));
  }

  /* ---------- Filtering ---------- */

  function matches(row) {
    if (filters.q) {
      const haystack = (row.dataset.search || '').toLowerCase();
      if (!filters.q.split(/\s+/).every((term) => haystack.includes(term))) return false;
    }
    if (filters.provider && row.dataset.provider !== filters.provider) return false;
    if (filters.modality && !(row.dataset.inputs || '').split(',').includes(filters.modality)) return false;
    if (filters.effort === 'no-reasoning') {
      if (row.dataset.reasoning !== '0') return false;
    } else if (filters.effort && !(row.dataset.efforts || '').split(',').includes(filters.effort)) {
      return false;
    }
    if (filters.free && row.dataset.free !== '1') return false;
    if (filters.reasoning && row.dataset.reasoning !== '1') return false;
    if (filters.tools && row.dataset.tools !== '1') return false;
    return true;
  }

  function applyFilters() {
    let visible = 0;
    for (const row of rows) {
      const show = matches(row);
      row.hidden = !show;
      if (show) visible += 1;
    }
    if (resultCount) {
      resultCount.innerHTML = `Showing <strong>${visible}</strong> of ${rows.length} models`;
    }
    if (emptyState) emptyState.hidden = visible !== 0;
    if (scroller) scroller.hidden = visible === 0;
    syncUrl();
  }

  function syncClearButton() {
    if (clearSearch) clearSearch.hidden = !searchInput?.value;
  }

  function resetFilters() {
    filters.q = '';
    filters.provider = '';
    filters.modality = '';
    filters.effort = '';
    filters.free = false;
    filters.reasoning = false;
    filters.tools = false;
    if (searchInput) searchInput.value = '';
    for (const control of [providerFilter, modalityFilter, effortFilter, sortSelect]) {
      if (control) control.selectedIndex = 0;
    }
    for (const toggle of [freeOnly, reasoningOnly, toolsOnly]) {
      if (toggle) toggle.checked = false;
    }
    syncClearButton();
    applyFilters();
    announce('Filters reset');
  }

  searchInput?.addEventListener('input', () => {
    filters.q = searchInput.value.trim().toLowerCase();
    syncClearButton();
    applyFilters();
  });
  clearSearch?.addEventListener('click', () => {
    searchInput.value = '';
    filters.q = '';
    syncClearButton();
    searchInput.focus();
    applyFilters();
  });
  providerFilter?.addEventListener('change', () => { filters.provider = providerFilter.value; applyFilters(); });
  modalityFilter?.addEventListener('change', () => { filters.modality = modalityFilter.value; applyFilters(); });
  effortFilter?.addEventListener('change', () => { filters.effort = effortFilter.value; applyFilters(); });
  freeOnly?.addEventListener('change', () => { filters.free = freeOnly.checked; applyFilters(); });
  reasoningOnly?.addEventListener('change', () => { filters.reasoning = reasoningOnly.checked; applyFilters(); });
  toolsOnly?.addEventListener('change', () => { filters.tools = toolsOnly.checked; applyFilters(); });
  $('#reset-filters')?.addEventListener('click', resetFilters);
  $('#empty-reset')?.addEventListener('click', resetFilters);

  /* ---------- Sorting ---------- */

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  function cellValue(row, index, type) {
    const cell = row.cells[index];
    const raw = cell?.dataset.value ?? cell?.textContent?.trim() ?? '';
    if (type === 'number') {
      const number = Number.parseFloat(raw);
      return Number.isFinite(number) ? number : Number.NEGATIVE_INFINITY;
    }
    return raw;
  }

  function reorder(ordered) {
    if (typeof tbody.moveBefore === 'function') {
      for (const row of ordered) tbody.moveBefore(row, null);
    } else {
      for (const row of ordered) tbody.appendChild(row);
    }
  }

  function sortColumn(index, type, direction) {
    const factor = direction === 'ascending' ? 1 : -1;
    const sorted = [...rows].sort((left, right) => {
      const a = cellValue(left, index, type);
      const b = cellValue(right, index, type);
      return factor * (type === 'number' ? a - b : collator.compare(a, b));
    });
    reorder(sorted);
    return sorted.length;
  }

  function setSortState(th, direction) {
    if (!table) return;
    for (const header of table.tHead.rows[0].cells) header.removeAttribute('aria-sort');
    if (th && direction) th.setAttribute('aria-sort', direction);
  }

  function sortFeatured() {
    const sorted = [...rows].sort((left, right) => {
      const a = Number(left.dataset.featured || 999);
      const b = Number(right.dataset.featured || 999);
      return a - b || collator.compare(
        left.cells[0]?.querySelector('.model-name')?.textContent || '',
        right.cells[0]?.querySelector('.model-name')?.textContent || ''
      );
    });
    reorder(sorted);
    setSortState(null, null);
  }

  function sortFromHeader(source) {
    const th = source.closest('th');
    if (!th) return;
    const direction = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
    const index = th.cellIndex;
    const type = th.dataset.type || 'text';
    setSortState(th, direction);
    const count = sortColumn(index, type, direction);
    const label = source.firstChild?.textContent?.trim() || 'column';
    announce(`Sorted by ${label}, ${direction}, ${count} rows`);
    syncUrl();
  }

  function applySortFromSelect(shouldAnnounce = true) {
    if (!sortSelect) return;
    const plan = {
      name: [0, 'text', 'ascending'],
      'price-asc': [3, 'number', 'ascending'],
      'price-desc': [3, 'number', 'descending'],
      'context-desc': [2, 'number', 'descending'],
      'params-desc': [6, 'number', 'descending'],
    }[sortSelect.value];
    if (!plan) {
      sortFeatured();
      if (shouldAnnounce) announce('Sorted by featured order');
    } else {
      const [index, type, direction] = plan;
      const th = table?.tHead.rows[0].cells[index];
      setSortState(th, direction);
      const count = sortColumn(index, type, direction);
      if (shouldAnnounce) announce(`Sorted ${count} models`);
    }
    syncUrl();
  }

  sortSelect?.addEventListener('change', () => applySortFromSelect());

  /* ---------- Clipboard ---------- */

  const timers = new WeakMap();
  let lastMessage = '';

  function legacyCopy(text) {
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
    }
  }

  function report(source, ok) {
    const owner = source.closest('.copy-wrap, .export-group') || source;
    const tip = owner.querySelector(':scope > .tip');
    clearTimeout(timers.get(owner));
    owner.removeAttribute('data-copied');
    owner.removeAttribute('data-failed');
    let message = ok ? 'Copied' : 'Copy failed';
    if (message === lastMessage) message += '\u00A0';
    lastMessage = message;
    void owner.offsetWidth; // restart the animation on repeat clicks
    owner.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    requestAnimationFrame(() => { if (tip) tip.textContent = message; });
    timers.set(owner, setTimeout(() => {
      owner.removeAttribute('data-copied');
      owner.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000));
  }

  async function copyText(text, source) {
    if (!text) {
      report(source, false);
      return;
    }
    let ok = false;
    try {
      if (navigator.clipboard?.writeText && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = legacyCopy(text);
    report(source, ok);
  }

  /* ---------- Export formats ---------- */

  function visibleModels() {
    const selected = [];
    for (const row of rows) {
      if (!row.hidden) {
        const model = byId.get(row.dataset.modelId);
        if (model) selected.push(model);
      }
    }
    return selected;
  }

  function slim(model) {
    return {
      id: model.id,
      name: model.name,
      provider: model.provider_label,
      description: model.description,
      context_length: model.context_length,
      max_completion_tokens: model.max_completion,
      pricing_per_1m_usd: {
        prompt: model.prompt_display,
        completion: model.completion_display,
      },
      reasoning_levels: model.efforts,
      input_modalities: model.inputs,
      output_modalities: model.outputs,
      supported_parameters: model.parameters,
      is_free: model.is_free,
      trains_on_prompts: model.trains_on_prompts,
      has_tools: model.has_tools,
      retires_on: model.retires_on,
      safety: model.safety,
      terminal_bench: model.terminal_score == null
        ? null
        : { score: model.terminal_score, avg_cost_usd: model.terminal_cost },
      auto_routing: model.auto_routing,
    };
  }

  function buildJSON() {
    return JSON.stringify(visibleModels().map(slim), null, 2);
  }

  function csvCell(value) {
    const text = value == null ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function buildCSV() {
    const lines = [[
      'id', 'name', 'provider', 'context_length', 'prompt_per_1m_usd',
      'completion_per_1m_usd', 'reasoning_levels', 'inputs', 'parameters', 'free',
    ].join(',')];
    for (const model of visibleModels()) {
      lines.push([
        model.id, model.name, model.provider_label, model.context_length,
        model.prompt_display, model.completion_display,
        model.efforts.join('|'), model.inputs.join('|'), model.parameter_count,
        model.is_free ? 'yes' : 'no',
      ].map(csvCell).join(','));
    }
    return lines.join('\r\n');
  }

  function buildMarkdown() {
    const escapeCell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const lines = [
      '| Model | ID | Provider | Context | Input /1M | Output /1M | Reasoning | Inputs |',
      '|---|---|---|---:|---:|---:|---|---|',
    ];
    for (const model of visibleModels()) {
      lines.push(
        `| ${escapeCell(model.name)} | \`${escapeCell(model.id)}\` | ${escapeCell(model.provider_label)} | ` +
        `${escapeCell(model.context_display)} | ${escapeCell(model.prompt_display)} | ` +
        `${escapeCell(model.completion_display)} | ${escapeCell(model.efforts.join(', ') || '—')} | ` +
        `${escapeCell(model.inputs.join(', '))} |`
      );
    }
    return lines.join('\n');
  }

  /* ---------- Invoker commands (with click fallback) ---------- */

  function handleCommand(command, source, target) {
    if (!command) return;
    if (command === '--copy') {
      const text = target?.value ?? target?.innerText?.trim() ?? '';
      copyText(text, source);
    } else if (command === '--copy-export') {
      const format = source?.dataset?.copyFormat || 'json';
      const buffer = $('#export-buffer');
      const builders = { json: buildJSON, csv: buildCSV, markdown: buildMarkdown };
      if (buffer) buffer.textContent = (builders[format] || buildJSON)();
      copyText(buffer?.textContent || '', source);
    } else if (command === '--copy-detail') {
      copyText($('#detail-json')?.textContent || '', source);
    } else if (command === '--copy-compare') {
      const format = source?.dataset?.copyFormat || 'json';
      const selected = compareIds.map((id) => byId.get(id)).filter(Boolean);
      const buffer = $('#compare-buffer');
      if (buffer) {
        buffer.textContent = format === 'markdown'
          ? buildCompareMarkdown(selected)
          : JSON.stringify(selected.map(slim), null, 2);
      }
      copyText(buffer?.textContent || '', source);
    } else if (command === '--sort' && source) {
      sortFromHeader(source);
    }
  }

  document.addEventListener('command', (event) => {
    handleCommand(event.command, event.source, event.target);
  }, true);

  if (!('CommandEvent' in window)) {
    document.addEventListener('click', (event) => {
      const button = event.target.closest?.('button[command]');
      if (!button) return;
      const target = document.getElementById(button.getAttribute('commandfor'));
      handleCommand(button.getAttribute('command'), button, target);
    });
  }

  /* ---------- Detail dialog ---------- */

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function addSection(parent, title) {
    const section = element('section', 'detail-section');
    section.append(element('h3', null, title));
    parent.append(section);
    return section;
  }

  function openDetail(id) {
    const model = byId.get(id);
    if (!model || !dialog) return;

    $('#detail-provider').textContent = model.provider_label.toUpperCase();
    $('#detail-title').textContent = model.name;
    $('#detail-id').textContent = model.id;

    const body = $('#detail-body');
    body.replaceChildren();
    body.append(element('p', 'detail-desc', model.description || 'No description provided.'));

    const grid = element('dl', 'detail-grid');
    const cells = [
      ['Context window', model.context_display],
      ['Max output', model.max_completion_display],
      ['Input price / 1M', model.prompt_display],
      ['Output price / 1M', model.completion_display],
      ['Thinking levels', model.efforts.join(' · ') || 'None'],
      ['Input modalities', model.inputs.join(', ') || '—'],
      ['Output modalities', model.outputs.join(', ') || '—'],
      ['Tokenizer', model.tokenizer],
      ['Parameters', String(model.parameter_count)],
      ['Free to use', model.is_free ? 'Yes' : 'No'],
      ['Trains on prompts', model.trains_on_prompts ? 'Yes' : 'No'],
      ['Moderated', model.moderated ? 'Yes' : 'No'],
    ];
    for (const [label, value] of cells) {
      const cell = element('div', 'detail-cell');
      cell.append(element('dt', null, label), element('dd', null, value));
      grid.append(cell);
    }
    body.append(grid);

    const priceSection = addSection(body, 'Pricing breakdown (USD per 1M tokens)');
    const priceTable = element('table', 'price-table');
    for (const [key, info] of Object.entries(model.pricing?.fields || {})) {
      const tr = element('tr');
      tr.append(
        element('th', null, key.replace(/_/g, ' ')),
        element('td', null, info.display)
      );
      priceTable.append(tr);
    }
    priceSection.append(priceTable);

    const paramsSection = addSection(body, `Supported parameters (${model.parameter_count})`);
    const paramList = element('div', 'param-list');
    for (const param of model.parameters) paramList.append(element('span', 'param', param));
    paramsSection.append(paramList);

    if (model.alias_target) {
      addSection(body, 'Alias target').append(element('p', 'detail-desc', model.alias_target));
    }
    if (model.retires_on) {
      addSection(body, 'Retirement').append(element('p', 'detail-desc', `Scheduled to retire on ${model.retires_on}.`));
    }

    if (model.safety) {
      const safety = addSection(body, 'Safety evaluation (Enkrypt)');
      const safetyGrid = element('dl', 'detail-grid');
      for (const [key, value] of Object.entries(model.safety)) {
        if (value == null) continue;
        const cell = element('div', 'detail-cell');
        cell.append(
          element('dt', null, key.replace(/_/g, ' ')),
          element('dd', null, String(value))
        );
        safetyGrid.append(cell);
      }
      safety.append(safetyGrid);
    }

    if (model.terminal_score != null) {
      const bench = addSection(body, 'Terminal Bench');
      bench.append(element('p', 'detail-desc',
        `Overall score ${(model.terminal_score * 100).toFixed(1)}% · average attempt cost ` +
        `$${Number(model.terminal_cost || 0).toFixed(2)}`
      ));
    }

    if (model.auto_routing?.length) {
      const routes = addSection(body, `Auto-routing pool (${model.auto_routing.length})`);
      const list = element('ul', 'route-list');
      for (const route of model.auto_routing) list.append(element('li', null, route));
      routes.append(list);
    }

    $('#detail-json').textContent = JSON.stringify(slim(model), null, 2);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  tbody?.addEventListener('click', (event) => {
    const detailButton = event.target.closest?.('[data-open-detail]');
    if (detailButton) {
      openDetail(detailButton.dataset.openDetail);
      return;
    }
    const name = event.target.closest?.('.model-name');
    if (name) {
      const row = name.closest('.model-row');
      if (row) openDetail(row.dataset.modelId);
    }
  });

  dialog?.addEventListener('click', (event) => {
    if (event.target === dialog) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  });

  /* ---------- Comparison ---------- */

  function compareRows(selected) {
    const score = (model) => model.terminal_score == null
      ? '—'
      : `${(model.terminal_score * 100).toFixed(1)}%`;
    return [
      { label: 'Provider', values: selected.map((m) => m.provider_label) },
      {
        label: 'Input price / 1M',
        values: selected.map((m) => m.prompt_display),
        numeric: selected.map((m) => m.prompt_ppm),
        mode: 'min',
      },
      {
        label: 'Output price / 1M',
        values: selected.map((m) => m.completion_display),
        numeric: selected.map((m) => m.completion_ppm),
        mode: 'min',
      },
      {
        label: 'Context window',
        values: selected.map((m) => m.context_display),
        numeric: selected.map((m) => m.context_length),
        mode: 'max',
      },
      {
        label: 'Max output',
        values: selected.map((m) => m.max_completion_display),
        numeric: selected.map((m) => m.max_completion),
        mode: 'max',
      },
      { label: 'Thinking levels', values: selected.map((m) => m.efforts.join(' · ') || '—') },
      { label: 'Input modalities', values: selected.map((m) => m.inputs.join(', ') || '—') },
      { label: 'Output modalities', values: selected.map((m) => m.outputs.join(', ') || '—') },
      {
        label: 'Parameters',
        values: selected.map((m) => String(m.parameter_count)),
        numeric: selected.map((m) => m.parameter_count),
        mode: 'max',
      },
      { label: 'Free to use', values: selected.map((m) => m.is_free ? 'Yes' : 'No') },
      { label: 'Trains on prompts', values: selected.map((m) => m.trains_on_prompts ? 'Yes' : 'No') },
      { label: 'Tools', values: selected.map((m) => m.has_tools ? 'Yes' : 'No') },
      {
        label: 'Safety risk score',
        values: selected.map((m) => m.safety?.risk_score ?? '—'),
        numeric: selected.map((m) => m.safety?.risk_score ?? null),
        mode: 'min',
      },
      { label: 'Terminal Bench', values: selected.map(score), numeric: selected.map((m) => m.terminal_score ?? null), mode: 'max' },
      { label: 'Auto-routing pool', values: selected.map((m) => m.auto_routing?.length ? `${m.auto_routing.length} models` : '—') },
      { label: 'Retires', values: selected.map((m) => m.retires_on || '—') },
      { label: 'Description', values: selected.map((m) => m.description || '—'), className: 'attr-desc' },
    ];
  }

  function bestIndex(numbers, mode) {
    const valid = numbers
      .map((value, index) => ({ value, index }))
      .filter((item) => Number.isFinite(item.value));
    if (valid.length < 2) return -1;
    const best = mode === 'min'
      ? Math.min(...valid.map((item) => item.value))
      : Math.max(...valid.map((item) => item.value));
    if (valid.every((item) => item.value === best)) return -1;
    return valid.find((item) => item.value === best).index;
  }

  function buildCompareMarkdown(selected) {
    const escape = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const lines = [
      `| Attribute | ${selected.map((m) => escape(m.name)).join(' | ')} |`,
      `|---|${selected.map(() => '---').join('|')}|`,
    ];
    for (const row of compareRows(selected)) {
      lines.push(`| ${escape(row.label)} | ${row.values.map(escape).join(' | ')} |`);
    }
    return lines.join('\n');
  }

  function renderCompareTray() {
    if (!compareTray) return;
    compareTray.hidden = compareIds.length === 0;
    if (compareCount) compareCount.textContent = String(compareIds.length);
    if (compareOpen) compareOpen.disabled = compareIds.length < 2;

    if (compareChips) {
      compareChips.replaceChildren();
      for (const id of compareIds) {
        const model = byId.get(id);
        if (!model) continue;
        const chip = element('span', 'compare-chip');
        chip.append(element('span', null, model.name));
        const remove = element('button', null, '×');
        remove.type = 'button';
        remove.dataset.compareRemove = id;
        remove.setAttribute('aria-label', `Remove ${model.name} from comparison`);
        chip.append(remove);
        compareChips.append(chip);
      }
    }

    for (const button of $$('[data-compare]')) {
      const selected = compareIds.includes(button.dataset.compare);
      const name = byId.get(button.dataset.compare)?.name || 'model';
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', `${selected ? 'Remove' : 'Add'} ${name} ${selected ? 'from' : 'to'} comparison`);
      button.title = selected ? 'Remove from comparison' : 'Add to comparison (up to 4)';
    }
  }

  function toggleCompare(id) {
    const index = compareIds.indexOf(id);
    if (index >= 0) {
      compareIds.splice(index, 1);
    } else {
      if (compareIds.length >= MAX_COMPARE) {
        announce(`You can compare up to ${MAX_COMPARE} models. Remove one first.`);
        return;
      }
      compareIds.push(id);
    }
    renderCompareTray();
    syncUrl();
  }

  function renderCompareBody() {
    const selected = compareIds.map((id) => byId.get(id)).filter(Boolean);
    if (!compareBody || selected.length < 2) return;
    $('#compare-title').textContent = `Comparing ${selected.length} models`;

    const tableEl = element('table', 'compare-grid');
    const thead = element('thead');
    const headRow = element('tr');
    headRow.append(element('th', 'attr-col', 'Attribute'));
    for (const model of selected) {
      const th = element('th');
      th.append(element('span', 'compare-model-name', model.name));
      th.append(element('span', 'compare-model-id', model.id));
      const remove = element('button', 'compare-remove', '✕ Remove');
      remove.type = 'button';
      remove.dataset.compareRemove = model.id;
      remove.setAttribute('aria-label', `Remove ${model.name} from comparison`);
      th.append(remove);
      headRow.append(th);
    }
    thead.append(headRow);
    tableEl.append(thead);

    const body = element('tbody');
    for (const row of compareRows(selected)) {
      const tr = element('tr');
      tr.append(element('th', 'attr-col', row.label));
      const best = row.numeric ? bestIndex(row.numeric, row.mode) : -1;
      row.values.forEach((value, index) => {
        const className = [row.className || '', best === index ? 'best' : ''].filter(Boolean).join(' ');
        tr.append(element('td', className || null, value));
      });
      body.append(tr);
    }
    tableEl.append(body);
    compareBody.replaceChildren(tableEl);
  }

  function openCompare() {
    if (!compareDialog || compareIds.length < 2) return;
    renderCompareBody();
    if (typeof compareDialog.showModal === 'function') compareDialog.showModal();
    else compareDialog.setAttribute('open', '');
  }

  tbody?.addEventListener('click', (event) => {
    const compareButton = event.target.closest?.('[data-compare]');
    if (compareButton) {
      toggleCompare(compareButton.dataset.compare);
      return;
    }
  });

  compareChips?.addEventListener('click', (event) => {
    const remove = event.target.closest?.('[data-compare-remove]');
    if (remove) toggleCompare(remove.dataset.compareRemove);
  });

  compareBody?.addEventListener('click', (event) => {
    const remove = event.target.closest?.('[data-compare-remove]');
    if (!remove) return;
    toggleCompare(remove.dataset.compareRemove);
    if (compareIds.length < 2) {
      if (typeof compareDialog.close === 'function') compareDialog.close();
      else compareDialog.removeAttribute('open');
    } else {
      renderCompareBody();
    }
  });

  $('#compare-clear')?.addEventListener('click', () => {
    compareIds.length = 0;
    renderCompareTray();
    syncUrl();
  });
  compareOpen?.addEventListener('click', openCompare);

  compareDialog?.addEventListener('click', (event) => {
    if (event.target === compareDialog) {
      if (typeof compareDialog.close === 'function') compareDialog.close();
      else compareDialog.removeAttribute('open');
    }
  });

  /* ---------- Keyboard shortcuts ---------- */

  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag);
    if (event.key === '/' && !typing) {
      event.preventDefault();
      searchInput?.focus();
    } else if (event.key === 'Escape' && document.activeElement === searchInput) {
      searchInput.value = '';
      filters.q = '';
      syncClearButton();
      applyFilters();
    }
  });

  readUrlState();
  applySortFromSelect(false);
  renderCompareTray();
  syncClearButton();
  applyFilters();
})();
