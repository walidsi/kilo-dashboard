(() => {
  'use strict';

  const modelsDataEl = document.getElementById('kilo-models-data');
  const models = modelsDataEl ? JSON.parse(modelsDataEl.textContent) : [];
  const modelById = new Map(models.map((m) => [m.id, m]));

  // DOM references
  const searchInput = document.getElementById('filter-search');
  const providerSelect = document.getElementById('filter-provider');
  const pricingSelect = document.getElementById('filter-pricing');
  const thinkingSelect = document.getElementById('filter-thinking');
  const modalitySelect = document.getElementById('filter-modality');
  const sortSelect = document.getElementById('filter-sort');
  const resetBtn = document.getElementById('reset-filters');

  const capButtons = Array.from(document.querySelectorAll('[data-cap-filter]'));
  const kpiButtons = Array.from(document.querySelectorAll('[data-kpi-filter]'));

  const visibleCountEl = document.getElementById('visible-count');
  const totalCountEl = document.getElementById('total-count');
  const emptyStateEl = document.getElementById('empty-state');
  const emptyResetBtn = document.getElementById('empty-reset');

  const gridEl = document.getElementById('models-grid');
  const tableWrapEl = document.getElementById('models-table-wrap');
  const tableBodyEl = document.getElementById('models-table-body');
  const viewGridBtn = document.getElementById('view-grid-btn');
  const viewTableBtn = document.getElementById('view-table-btn');
  const themeToggleBtn = document.getElementById('theme-toggle-btn');

  const copyIdsBtn = document.getElementById('copy-filtered-ids');
  const copyCsvBtn = document.getElementById('copy-filtered-csv');
  const copyJsonBtn = document.getElementById('copy-filtered-json');

  const modalEl = document.getElementById('model-inspector');
  const modalTitleEl = document.getElementById('inspector-title');
  const modalIdEl = document.getElementById('inspector-id');
  const modalDescEl = document.getElementById('inspector-desc');
  const modalSpecsEl = document.getElementById('inspector-specs');
  const modalJsonEl = document.getElementById('inspector-json');

  // --- Copy Button System (Invoker Commands + Fallback) ---
  const copyTimers = new WeakMap();

  function reportCopy(button, ok) {
    const tip = button.nextElementSibling;
    clearTimeout(copyTimers.get(button));
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    const message = ok ? 'Copied' : 'Copy failed';
    if (tip) tip.textContent = '';
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    if (tip) {
      requestAnimationFrame(() => {
        tip.textContent = message;
      });
    }
    copyTimers.set(
      button,
      setTimeout(() => {
        button.removeAttribute('data-copied');
        button.removeAttribute('data-failed');
        if (tip) tip.textContent = '';
      }, 2000)
    );
  }

  async function writeClipboard(button, text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      reportCopy(button, true);
    } catch {
      reportCopy(button, false);
    }
  }

  function handleCopyCommand(button, target, command) {
    if (!button) return;
    if (command === '--copy-filtered-ids') {
      const ids = getFilteredModels().map((m) => m.id).join('\n');
      writeClipboard(button, ids);
      return;
    }
    if (command === '--copy-filtered-csv') {
      writeClipboard(button, buildCsv(getFilteredModels()));
      return;
    }
    if (command === '--copy-filtered-json') {
      const payload = getFilteredModels().map((m) => m.raw);
      writeClipboard(button, JSON.stringify(payload, null, 2));
      return;
    }
    if (command === '--copy-summary') {
      const id = button.getAttribute('data-model-id');
      const m = modelById.get(id);
      if (m) writeClipboard(button, buildModelSummary(m));
      return;
    }
    if (!target) return;
    const text = target.matches('input, textarea')
      ? target.value
      : target.innerText.trim();
    writeClipboard(button, text);
  }

  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      (event) => {
        if (event.command && event.command.startsWith('--copy')) {
          handleCopyCommand(event.source, event.target, event.command);
        }
      },
      true
    );
  } else {
    document.addEventListener('click', (event) => {
      const button = event.target.closest('button[command^="--copy"]');
      if (!button) return;
      const cmd = button.getAttribute('command');
      const targetId = button.getAttribute('commandfor');
      const target = targetId ? document.getElementById(targetId) : null;
      handleCopyCommand(button, target, cmd);
    });
  }

  function buildModelSummary(m) {
    const levels = m.thinking.levels.length ? m.thinking.levels.join(', ') : 'None';
    return [
      `${m.name} (${m.id})`,
      `Provider: ${m.provider}`,
      `Context: ${m.context_display} | Max Output: ${m.max_completion_display}`,
      `Pricing (per 1M): Prompt ${m.pricing.prompt_display} | Completion ${m.pricing.completion_display}`,
      `Thinking: ${m.thinking.supported ? levels : 'No'}`,
      `Modalities: ${m.modalities.input.join(', ')} -> ${m.modalities.output.join(', ')}`,
    ].join('\n');
  }

  function csvEscape(val) {
    const s = String(val ?? '');
    if (/[",\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function buildCsv(list) {
    const headers = [
      'id',
      'name',
      'provider',
      'context_length',
      'max_completion_tokens',
      'prompt_per_1m',
      'completion_per_1m',
      'is_free',
      'thinking_supported',
      'thinking_levels',
      'input_modalities',
      'output_modalities',
    ];
    const rows = [headers.join(',')];
    for (const m of list) {
      rows.push(
        [
          m.id,
          m.name,
          m.provider,
          m.context_length,
          m.max_completion_tokens ?? '',
          m.pricing.prompt_display,
          m.pricing.completion_display,
          m.pricing.is_free,
          m.thinking.supported,
          m.thinking.levels.join('|'),
          m.modalities.input.join('|'),
          m.modalities.output.join('|'),
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    return rows.join('\n');
  }

  // --- Theme Toggle ---
  const savedTheme = localStorage.getItem('kilo_theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', savedTheme);
  }

  function updateThemeButtonLabel() {
    if (!themeToggleBtn) return;
    const current = document.documentElement.getAttribute('data-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = current ? current === 'dark' : prefersDark;
    themeToggleBtn.textContent = isDark ? 'Light mode' : 'Dark mode';
  }

  updateThemeButtonLabel();

  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = current ? current === 'dark' : prefersDark;
      const next = isDark ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('kilo_theme', next);
      updateThemeButtonLabel();
    });
  }

  // --- View Toggle ---
  let currentView = 'grid';

  function setView(view) {
    currentView = view;
    const isGrid = view === 'grid';
    if (gridEl) gridEl.hidden = !isGrid;
    if (tableWrapEl) tableWrapEl.hidden = isGrid;
    if (viewGridBtn) viewGridBtn.setAttribute('aria-pressed', String(isGrid));
    if (viewTableBtn) viewTableBtn.setAttribute('aria-pressed', String(!isGrid));
  }

  if (viewGridBtn) viewGridBtn.addEventListener('click', () => setView('grid'));
  if (viewTableBtn) viewTableBtn.addEventListener('click', () => setView('table'));

  // --- Filtering & Sorting ---
  const activeCaps = new Set();
  const cardNodes = Array.from(document.querySelectorAll('#models-grid > .model'));
  const cardById = new Map(cardNodes.map((el) => [el.dataset.modelId, el]));
  const rowNodes = Array.from(document.querySelectorAll('#models-table-body > .model-row'));
  const rowById = new Map(rowNodes.map((el) => [el.dataset.modelId, el]));

  function matchesFilters(m) {
    const q = (searchInput?.value || '').trim().toLowerCase();
    if (q) {
      const hay = `${m.id} ${m.name} ${m.provider} ${m.description} ${m.supported_parameters.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    const prov = providerSelect?.value || '';
    if (prov && m.provider !== prov) return false;

    const price = pricingSelect?.value || '';
    if (price === 'free' && !m.pricing.is_free) return false;
    if (price === 'paid' && (m.pricing.is_free || m.pricing.is_dynamic)) return false;
    if (price === 'dynamic' && !m.pricing.is_dynamic) return false;

    const think = thinkingSelect?.value || '';
    if (think === 'any' && !m.thinking.supported) return false;
    if (think === 'none_supported' && m.thinking.supported) return false;
    if (think && think !== 'any' && think !== 'none_supported') {
      if (!m.thinking.levels.includes(think)) return false;
    }

    const mod = modalitySelect?.value || '';
    if (mod && !m.modalities.input.includes(mod)) return false;

    for (const cap of activeCaps) {
      if (cap === 'tools' && !m.capabilities.tools) return false;
      if (cap === 'structured' && !m.capabilities.structured_outputs) return false;
      if (cap === 'search' && !m.capabilities.web_search) return false;
      if (cap === 'auto' && !m.capabilities.auto_routing) return false;
    }

    return true;
  }

  function sortModels(list) {
    const mode = sortSelect?.value || 'default';
    if (mode === 'default') return list;
    const copy = [...list];
    if (mode === 'price-asc') {
      copy.sort((a, b) => {
        const pa = a.pricing.prompt_per_m ?? 999999;
        const pb = b.pricing.prompt_per_m ?? 999999;
        const va = pa < 0 ? 999998 : pa;
        const vb = pb < 0 ? 999998 : pb;
        return va - vb;
      });
    } else if (mode === 'price-desc') {
      copy.sort((a, b) => (b.pricing.prompt_per_m ?? -2) - (a.pricing.prompt_per_m ?? -2));
    } else if (mode === 'context-desc') {
      copy.sort((a, b) => (b.context_length || 0) - (a.context_length || 0));
    } else if (mode === 'name-asc') {
      copy.sort((a, b) => a.name.localeCompare(b.name));
    }
    return copy;
  }

  function getFilteredModels() {
    return sortModels(models.filter(matchesFilters));
  }

  function applyFilters() {
    const filtered = getFilteredModels();
    const visibleIds = new Set(filtered.map((m) => m.id));

    if (gridEl) {
      for (const el of cardNodes) {
        el.hidden = !visibleIds.has(el.dataset.modelId);
      }
      if (sortSelect && sortSelect.value !== 'default') {
        for (const m of filtered) {
          const card = cardById.get(m.id);
          if (card) gridEl.appendChild(card);
        }
      }
    }

    if (tableBodyEl) {
      for (const el of rowNodes) {
        el.hidden = !visibleIds.has(el.dataset.modelId);
      }
      if (sortSelect && sortSelect.value !== 'default') {
        for (const m of filtered) {
          const row = rowById.get(m.id);
          if (row) tableBodyEl.appendChild(row);
        }
      }
    }

    if (visibleCountEl) visibleCountEl.textContent = String(filtered.length);
    if (totalCountEl) totalCountEl.textContent = String(models.length);
    if (emptyStateEl) emptyStateEl.hidden = filtered.length > 0;

    if (copyIdsBtn) copyIdsBtn.disabled = filtered.length === 0;
    if (copyCsvBtn) copyCsvBtn.disabled = filtered.length === 0;
    if (copyJsonBtn) copyJsonBtn.disabled = filtered.length === 0;
  }

  function resetAllFilters() {
    if (searchInput) searchInput.value = '';
    if (providerSelect) providerSelect.value = '';
    if (pricingSelect) pricingSelect.value = '';
    if (thinkingSelect) thinkingSelect.value = '';
    if (modalitySelect) modalitySelect.value = '';
    if (sortSelect) sortSelect.value = 'default';
    activeCaps.clear();
    for (const btn of capButtons) {
      btn.setAttribute('aria-pressed', 'false');
    }
    applyFilters();
  }

  [searchInput, providerSelect, pricingSelect, thinkingSelect, modalitySelect, sortSelect].forEach(
    (el) => {
      if (!el) return;
      el.addEventListener(el === searchInput ? 'input' : 'change', applyFilters);
    }
  );

  for (const btn of capButtons) {
    btn.addEventListener('click', () => {
      const cap = btn.dataset.capFilter;
      if (activeCaps.has(cap)) {
        activeCaps.delete(cap);
        btn.setAttribute('aria-pressed', 'false');
      } else {
        activeCaps.add(cap);
        btn.setAttribute('aria-pressed', 'true');
      }
      applyFilters();
    });
  }

  for (const btn of kpiButtons) {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.kpiFilter;
      resetAllFilters();
      if (kind === 'free' && pricingSelect) pricingSelect.value = 'free';
      if (kind === 'reasoning' && thinkingSelect) thinkingSelect.value = 'any';
      if (kind === 'tools') {
        activeCaps.add('tools');
        const capBtn = capButtons.find((b) => b.dataset.capFilter === 'tools');
        if (capBtn) capBtn.setAttribute('aria-pressed', 'true');
      }
      applyFilters();
    });
  }

  if (resetBtn) resetBtn.addEventListener('click', resetAllFilters);
  if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetAllFilters);

  // Keyboard shortcut: '/' focuses search, Escape clears if focused
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && document.activeElement !== searchInput && !modalEl?.open) {
      const tag = document.activeElement?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        event.preventDefault();
        searchInput?.focus();
      }
    } else if (event.key === 'Escape' && document.activeElement === searchInput && searchInput.value) {
      searchInput.value = '';
      applyFilters();
    }
  });

  // --- Native <dialog> Model Inspector ---
  function openInspector(modelId) {
    const m = modelById.get(modelId);
    if (!m || !modalEl) return;

    if (modalTitleEl) modalTitleEl.textContent = m.name;
    if (modalIdEl) modalIdEl.textContent = m.id;
    if (modalDescEl) modalDescEl.textContent = m.description || 'No description provided.';
    if (modalSpecsEl) {
      const levels = m.thinking.levels.length ? m.thinking.levels.join(', ') : 'None';
      modalSpecsEl.innerHTML = '';
      const pairs = [
        ['Provider', m.provider],
        ['Context Window', m.context_display],
        ['Max Output', m.max_completion_display],
        ['Prompt / 1M', m.pricing.prompt_display],
        ['Completion / 1M', m.pricing.completion_display],
        ['Thinking Levels', m.thinking.supported ? levels : 'Not supported'],
        ['Input Modalities', m.modalities.input.join(', ')],
        ['Output Modalities', m.modalities.output.join(', ')],
      ];
      for (const [k, v] of pairs) {
        const div = document.createElement('div');
        div.className = 'spec-cell';
        const lbl = document.createElement('span');
        lbl.className = 'spec-label';
        lbl.textContent = k;
        const val = document.createElement('span');
        val.className = 'spec-val';
        val.textContent = v;
        div.append(lbl, val);
        modalSpecsEl.appendChild(div);
      }
    }
    if (modalJsonEl) modalJsonEl.textContent = JSON.stringify(m.raw, null, 2);
    modalEl.showModal();
  }

  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-inspect-model]');
    if (!btn) return;
    openInspector(btn.dataset.inspectModel);
  });

  if (modalEl) {
    modalEl.addEventListener('close', () => {
      modalEl.returnValue = '';
    });
    // Fallback light dismiss when closedby="any" is unsupported
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      modalEl.addEventListener('click', (event) => {
        if (event.target === modalEl) modalEl.close();
      });
    }
  }
})();
