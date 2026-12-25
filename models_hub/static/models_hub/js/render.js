/**
 * Focused DOM renderers for the Kilo Gateway Models Dashboard.
 */
import {
  buildCurlSnippet,
  buildNodeSnippet,
  buildPythonSnippet,
  escapeHtml,
  estimateCost,
  formatDate,
  formatPricePerM,
  formatRelativeTime,
  formatTokens,
  formatUnitCost,
  formatUsd,
  renderSafeMarkdown,
  thinkingSummary,
} from './formatters.js';
import { icon, modalityIconName } from './icons.js';
import {
  CAPABILITY_FACETS,
  DEFAULT_COLUMNS,
  ENDPOINTS,
  countActiveFilters,
  getActiveCollection,
  getPref,
  state,
} from './state.js';

const $ = (id) => document.getElementById(id);

export function showToast(message, options = {}) {
  const { type = 'success', actionLabel = null, onAction = null, duration = 3400 } = options;
  const stack = $('toast-stack');
  if (!stack) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const iconName = type === 'error' ? 'alert-triangle' : type === 'info' ? 'info' : 'check-circle';
  toast.innerHTML = `
    <span class="toast-icon">${icon(iconName)}</span>
    <span class="toast-msg">${escapeHtml(message)}</span>
    ${actionLabel ? `<button type="button" class="toast-action">${escapeHtml(actionLabel)}</button>` : ''}
  `;

  if (actionLabel && typeof onAction === 'function') {
    toast.querySelector('.toast-action').addEventListener('click', () => {
      onAction();
      toast.remove();
    });
  }

  stack.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 180ms ease';
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

export function renderThemeIcon() {
  const wrap = $('theme-icon-wrap');
  if (!wrap) return;
  wrap.innerHTML = icon(state.ui.theme === 'dark' ? 'sun' : 'moon');
}

export function renderSyncStatus() {
  const dot = $('sync-dot');
  const label = $('sync-label');
  const banner = $('status-banner');
  const bannerText = $('status-banner-text');
  const refreshBtn = $('btn-refresh-catalog');
  const refreshIcon = $('refresh-icon-wrap');

  if (refreshBtn) refreshBtn.disabled = state.refreshing;
  if (refreshIcon) {
    refreshIcon.innerHTML = icon('refresh-cw');
    refreshIcon.classList.toggle('spin', state.refreshing);
  }

  const meta = state.meta;
  if (state.loading) {
    dot.className = 'status-dot';
    label.textContent = 'Syncing catalog…';
    banner.hidden = true;
    return;
  }

  if (state.error && !state.models.length) {
    dot.className = 'status-dot error';
    label.textContent = 'Offline';
    if (!state.bannerDismissed) {
      banner.className = 'status-banner error';
      bannerText.textContent = state.error;
      banner.hidden = false;
    }
    return;
  }

  const status = meta?.sync_status || 'cached';
  dot.className = `status-dot ${status}`;
  const rel = formatRelativeTime(meta?.fetched_at);
  if (status === 'stale_fallback') {
    label.textContent = `Cached (${rel})`;
    if (!state.bannerDismissed) {
      banner.className = 'status-banner';
      bannerText.textContent = `Could not reach Kilo Gateway (${meta?.error_message || 'network error'}). Showing cached snapshot from ${rel}.`;
      banner.hidden = false;
    }
  } else {
    label.textContent = `${status === 'live' ? 'Synced' : 'Cached'} ${rel}`;
    banner.hidden = true;
  }
}

export function renderKpis() {
  const meta = state.meta;
  if (!meta) return;

  $('kpi-total-val').textContent = (meta.total_models ?? state.models.length).toLocaleString();
  $('kpi-total-meta').textContent = `${meta.provider_count || 0} providers · ${meta.bench_count || 0} benchmarked`;

  $('kpi-reasoning-val').textContent = (meta.reasoning_count ?? 0).toLocaleString();
  const pct = meta.total_models ? Math.round((meta.reasoning_count / meta.total_models) * 100) : 0;
  $('kpi-reasoning-meta').textContent = `${pct}% support effort or toggle`;

  $('kpi-free-val').textContent = (meta.free_count ?? 0).toLocaleString();
  $('kpi-free-meta').textContent = '$0.00 prompt & completion';

  $('kpi-privacy-val').textContent = (meta.no_train_count ?? 0).toLocaleString();
  $('kpi-privacy-meta').textContent = `Max context: ${formatTokens(meta.max_context)}`;

  // Highlight active quick-filter KPI cards
  $('kpi-total').classList.toggle('active', countActiveFilters() === 0);
  $('kpi-reasoning').classList.toggle('active', state.filters.onlyThinking);
  $('kpi-free').classList.toggle('active', state.filters.priceTier === 'free');
  $('kpi-privacy').classList.toggle('active', state.filters.noTraining);
}

export function renderSidebar() {
  const f = state.filters;
  const meta = state.meta;

  // Quick view counts
  const bookmarkedCount = state.models.filter((m) => state.preferences[m.id]?.is_bookmarked).length;
  const benchCount = state.models.filter((m) => !!m.terminal_bench).length;
  const retiringCount = state.models.filter((m) => m.is_retiring).length;

  $('count-all').textContent = state.models.length ? state.models.length.toLocaleString() : '—';
  $('count-bookmarked').textContent = bookmarkedCount.toLocaleString();
  $('count-benchmarked').textContent = benchCount.toLocaleString();
  $('count-retiring').textContent = retiringCount.toLocaleString();
  if (meta) {
    $('count-price-free').textContent = (meta.free_count || 0).toLocaleString();
  }

  document.querySelectorAll('#quick-views-nav .nav-item').forEach((btn) => {
    const view = btn.dataset.viewFilter;
    btn.classList.toggle('active', !f.collectionId && f.view === view);
  });

  // Collections list
  const colList = $('collections-list');
  if (state.collections.length === 0) {
    colList.innerHTML = `<div class="sidebar-empty-hint">No collections yet. Create one to group shortlisted models.</div>`;
  } else {
    colList.innerHTML = state.collections.map((col) => {
      const isActive = f.collectionId === col.id;
      const count = (col.model_ids || []).length;
      return `
        <div class="collection-row">
          <button type="button" class="nav-item ${isActive ? 'active' : ''}" data-select-collection="${escapeHtml(col.id)}" title="${escapeHtml(col.description || col.name)}">
            <span class="nav-item-left">
              <span class="color-dot ${escapeHtml(col.color || 'blue')}"></span>
              <span>${escapeHtml(col.name)}</span>
            </span>
            <span class="nav-count">${count}</span>
          </button>
          <button type="button" class="row-action-btn" data-edit-collection="${escapeHtml(col.id)}" aria-label="Edit ${escapeHtml(col.name)}" title="Edit collection">${icon('pencil', 'svg-icon-sm')}</button>
          <button type="button" class="row-action-btn danger" data-delete-collection="${escapeHtml(col.id)}" aria-label="Delete ${escapeHtml(col.name)}" title="Delete collection">${icon('trash-2', 'svg-icon-sm')}</button>
        </div>
      `;
    }).join('');
  }

  // Presets list
  const presetList = $('presets-list');
  if (state.presets.length === 0) {
    presetList.innerHTML = `<div class="sidebar-empty-hint">Save frequent filter combinations for quick recall.</div>`;
  } else {
    presetList.innerHTML = state.presets.map((preset) => `
      <div class="preset-row">
        <button type="button" class="nav-item" data-apply-preset="${escapeHtml(preset.id)}" title="Apply preset: ${escapeHtml(preset.name)}">
          <span class="nav-item-left">
            ${icon('bookmark', 'svg-icon-sm')}
            <span>${escapeHtml(preset.name)}</span>
          </span>
        </button>
        <button type="button" class="row-action-btn danger" data-delete-preset="${escapeHtml(preset.id)}" aria-label="Delete ${escapeHtml(preset.name)}" title="Delete preset">${icon('trash-2', 'svg-icon-sm')}</button>
      </div>
    `).join('');
  }

  // Thinking level facet
  const thinkingFacets = meta?.facets?.thinking_levels || [];
  $('clear-thinking').hidden = f.thinkingLevels.length === 0;
  $('facet-thinking').innerHTML = thinkingFacets.map((item) => {
    const active = f.thinkingLevels.includes(item.value);
    return `
      <button type="button" class="chip ${active ? 'active' : ''}" data-toggle-thinking="${escapeHtml(item.value)}">
        <span>${escapeHtml(item.value)}</span>
        <span class="chip-count">${item.count}</span>
      </button>
    `;
  }).join('') || '<span class="sidebar-empty-hint">—</span>';

  // Price tier facet
  document.querySelectorAll('#facet-price-tier .facet-option').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.priceTier === f.priceTier);
  });

  // Min context
  $('filter-min-context').value = String(f.minContext || 0);

  // Input modalities
  const inMods = meta?.facets?.input_modalities || [];
  $('clear-input-mod').hidden = f.inputModalities.length === 0;
  $('facet-input-modalities').innerHTML = inMods.map((item) => {
    const active = f.inputModalities.includes(item.value);
    return `
      <button type="button" class="chip ${active ? 'active' : ''}" data-toggle-in-mod="${escapeHtml(item.value)}">
        ${icon(modalityIconName(item.value), 'svg-icon-sm')}
        <span>${escapeHtml(item.value)}</span>
      </button>
    `;
  }).join('');

  // Output modalities
  const outMods = meta?.facets?.output_modalities || [];
  $('clear-output-mod').hidden = f.outputModalities.length === 0;
  $('facet-output-modalities').innerHTML = outMods.map((item) => {
    const active = f.outputModalities.includes(item.value);
    return `
      <button type="button" class="chip ${active ? 'active' : ''}" data-toggle-out-mod="${escapeHtml(item.value)}">
        ${icon(modalityIconName(item.value), 'svg-icon-sm')}
        <span>${escapeHtml(item.value)}</span>
      </button>
    `;
  }).join('');

  // Capabilities
  $('clear-capabilities').hidden = f.capabilities.length === 0;
  $('facet-capabilities').innerHTML = CAPABILITY_FACETS.map((cap) => {
    const active = f.capabilities.includes(cap.value);
    return `
      <button type="button" class="chip ${active ? 'active' : ''}" data-toggle-cap="${escapeHtml(cap.value)}">
        <span>${escapeHtml(cap.label)}</span>
      </button>
    `;
  }).join('');

  // Providers checklist
  const provQuery = state.providerSearch.trim().toLowerCase();
  const providers = (meta?.facets?.providers || []).filter((p) =>
    !provQuery || p.value.toLowerCase().includes(provQuery)
  );
  $('clear-providers').hidden = f.providers.length === 0;
  $('facet-providers').innerHTML = providers.length
    ? providers.map((item) => {
        const checked = f.providers.includes(item.value);
        return `
          <label class="check-row">
            <span class="check-row-left">
              <input type="checkbox" data-toggle-provider="${escapeHtml(item.value)}" ${checked ? 'checked' : ''} />
              <span class="check-row-label">${escapeHtml(item.value)}</span>
            </span>
            <span class="nav-count">${item.count}</span>
          </label>
        `;
      }).join('')
    : '<span class="sidebar-empty-hint">No matching providers</span>';

  // Toggles
  $('toggle-no-training').checked = !!f.noTraining;
  $('toggle-hide-aliases').checked = !!f.hideAliases;
  $('toggle-only-routers').checked = !!f.onlyRouters;
  $('toggle-only-thinking').checked = !!f.onlyThinking;
}

export function renderToolbarAndActiveBar() {
  const f = state.filters;
  const searchInput = $('global-search');
  if (document.activeElement !== searchInput && searchInput.value !== f.query) {
    searchInput.value = f.query;
  }
  $('btn-clear-search').hidden = !f.query;
  $('search-kbd-hint').hidden = !!f.query;
  $('sort-select').value = state.sort;

  // View mode & density
  $('btn-view-table').classList.toggle('active', state.ui.viewMode === 'table');
  $('btn-view-grid').classList.toggle('active', state.ui.viewMode === 'grid');
  document.body.classList.toggle('density-compact', state.ui.density === 'compact');
  $('columns-anchor').hidden = state.ui.viewMode !== 'table';

  // Columns popover checklist
  $('columns-checklist').innerHTML = DEFAULT_COLUMNS.map((col) => `
    <label class="check-row">
      <span class="check-row-left">
        <input type="checkbox" data-toggle-column="${col.id}" ${state.ui.visibleColumns[col.id] !== false ? 'checked' : ''} ${col.locked ? 'disabled' : ''} />
        <span>${escapeHtml(col.label)}</span>
      </span>
    </label>
  `).join('');

  // Results count
  const total = state.models.length;
  const filtered = state.filteredModels.length;
  $('results-count').textContent = state.loading
    ? 'Loading models…'
    : `Showing ${filtered.toLocaleString()} of ${total.toLocaleString()} models`;

  $('btn-select-filtered').hidden = state.loading || filtered === 0;
  $('btn-select-filtered').textContent =
    filtered > 0 && state.filteredModels.every((m) => state.selectedIds.has(m.id))
      ? 'Deselect filtered'
      : `Select filtered (${filtered})`;

  // Active chips
  const chips = [];
  if (f.collectionId) {
    const col = getActiveCollection();
    if (col) chips.push({ key: 'collection', label: `Collection: ${col.name}` });
  }
  if (f.view !== 'all') chips.push({ key: 'view', label: `View: ${f.view}` });
  if (f.query.trim()) chips.push({ key: 'query', label: `"${f.query.trim()}"` });
  if (f.priceTier !== 'all') chips.push({ key: 'priceTier', label: `Price: ${f.priceTier}` });
  if (f.minContext > 0) chips.push({ key: 'minContext', label: `Context ≥ ${formatTokens(f.minContext)}` });
  f.thinkingLevels.forEach((lvl) => chips.push({ key: `thinking:${lvl}`, label: `Thinking: ${lvl}` }));
  f.inputModalities.forEach((mod) => chips.push({ key: `inMod:${mod}`, label: `In: ${mod}` }));
  f.outputModalities.forEach((mod) => chips.push({ key: `outMod:${mod}`, label: `Out: ${mod}` }));
  f.capabilities.forEach((cap) => chips.push({ key: `cap:${cap}`, label: cap.replace(/_/g, ' ') }));
  f.providers.forEach((prov) => chips.push({ key: `provider:${prov}`, label: prov }));
  if (f.noTraining) chips.push({ key: 'noTraining', label: 'No prompt training' });
  if (f.hideAliases) chips.push({ key: 'hideAliases', label: 'Aliases hidden' });
  if (f.onlyRouters) chips.push({ key: 'onlyRouters', label: 'Auto-routers only' });
  if (f.onlyThinking) chips.push({ key: 'onlyThinking', label: 'Thinking capable' });

  $('active-chips').innerHTML = chips.map((c) => `
    <span class="filter-tag">
      <span>${escapeHtml(c.label)}</span>
      <button type="button" data-remove-chip="${escapeHtml(c.key)}" aria-label="Remove filter ${escapeHtml(c.label)}">${icon('x', 'svg-icon-sm')}</button>
    </span>
  `).join('');

  $('btn-reset-filters').hidden = chips.length === 0;
}

function renderThinkingBadges(thinking) {
  if (!thinking || !thinking.supported) {
    return `<span style="color: var(--text-muted); font-size: 12px;">—</span>`;
  }
  const tags = [];
  if (thinking.levels && thinking.levels.length > 0) {
    const first = thinking.levels[0];
    const last = thinking.levels[thinking.levels.length - 1];
    const label = first === last ? first : `${first}–${last}`;
    tags.push(`<span class="badge badge-accent badge-mono" title="Levels: ${escapeHtml(thinking.levels.join(', '))}">${icon('brain', 'svg-icon-sm')}<span>${escapeHtml(label)}</span></span>`);
  }
  if (thinking.has_toggle) {
    tags.push(`<span class="badge" title="Supports thinking toggle (instant/thinking)">toggle</span>`);
  }
  if (tags.length === 0) {
    tags.push(`<span class="badge">reasoning</span>`);
  }
  return `<div class="inline-badges">${tags.join('')}</div>`;
}

function renderModalityIcons(inputMods, outputMods) {
  const inHtml = inputMods.map((mod) =>
    `<span class="mod-icon-chip" title="Input: ${escapeHtml(mod)}">${icon(modalityIconName(mod), 'svg-icon-sm')}</span>`
  ).join('');
  const extraOut = outputMods.filter((m) => m !== 'text');
  const outHtml = extraOut.length
    ? `<span style="font-size:11px;color:var(--text-muted);margin:0 1px;">→</span>` +
      extraOut.map((mod) =>
        `<span class="mod-icon-chip" title="Output: ${escapeHtml(mod)}">${icon(modalityIconName(mod), 'svg-icon-sm')}</span>`
      ).join('')
    : '';
  return `<div class="mod-icons">${inHtml}${outHtml}</div>`;
}

function renderBenchStatus(model) {
  const badges = [];
  if (model.terminal_bench) {
    badges.push(`<span class="badge badge-accent badge-mono" title="TerminalBench score (avg $${model.terminal_bench.avg_attempt_cost_usd})">${model.terminal_bench.overall_score.toFixed(1)}%</span>`);
  }
  if (model.is_retiring && model.retirement_date) {
    badges.push(`<span class="badge badge-warning" title="Retires on ${escapeHtml(model.retirement_date)}">Retires ${escapeHtml(model.retirement_date.slice(5))}</span>`);
  }
  if (model.is_auto_router) {
    badges.push(`<span class="badge" title="Auto-routing meta model">${icon('route', 'svg-icon-sm')}<span>router</span></span>`);
  }
  if (model.is_alias) {
    badges.push(`<span class="badge" title="Alias → ${escapeHtml(model.alias_target || '')}">alias</span>`);
  }
  if (!model.may_train_on_prompts && badges.length === 0) {
    badges.push(`<span class="badge badge-success" title="Provider does not train on your prompts">no-train</span>`);
  } else if (model.may_train_on_prompts) {
    badges.push(`<span class="badge badge-danger" title="Upstream provider may log/train on prompts">logs</span>`);
  }
  return `<div class="inline-badges">${badges.slice(0, 2).join('')}</div>`;
}

export function renderCatalog() {
  const skeleton = $('loading-skeleton');
  const tableContainer = $('table-container');
  const gridContainer = $('grid-container');
  const emptyState = $('empty-state');
  const paginationBar = $('pagination-bar');

  if (state.loading) {
    skeleton.hidden = false;
    tableContainer.hidden = true;
    gridContainer.hidden = true;
    emptyState.hidden = true;
    paginationBar.hidden = true;
    return;
  }

  skeleton.hidden = true;
  const totalFiltered = state.filteredModels.length;

  if (totalFiltered === 0) {
    tableContainer.hidden = true;
    gridContainer.hidden = true;
    paginationBar.hidden = true;
    emptyState.hidden = false;
    if (state.error && state.models.length === 0) {
      $('empty-title').textContent = 'Unable to load models';
      $('empty-description').textContent = state.error;
      $('btn-empty-reset').textContent = 'Retry connection';
    } else if (state.filters.view === 'bookmarked') {
      $('empty-title').textContent = 'No bookmarked models yet';
      $('empty-description').textContent = 'Click the star icon on any model to save it to your bookmarks.';
      $('btn-empty-reset').textContent = 'Browse all models';
    } else if (state.filters.collectionId) {
      $('empty-title').textContent = 'This collection is empty';
      $('empty-description').textContent = 'Select models from the catalog or use the detail drawer to add them here.';
      $('btn-empty-reset').textContent = 'Browse all models';
    } else {
      $('empty-title').textContent = 'No models match your filters';
      $('empty-description').textContent = 'Try broadening your search terms or clearing one or more active filters.';
      $('btn-empty-reset').textContent = 'Reset all filters';
    }
    return;
  }

  emptyState.hidden = true;
  const startIdx = (state.page - 1) * state.pageSize;
  const pageModels = state.filteredModels.slice(startIdx, startIdx + state.pageSize);
  const allPageSelected = pageModels.length > 0 && pageModels.every((m) => state.selectedIds.has(m.id));

  if (state.ui.viewMode === 'table') {
    gridContainer.hidden = true;
    tableContainer.hidden = false;
    renderTable(pageModels, allPageSelected);
  } else {
    tableContainer.hidden = true;
    gridContainer.hidden = false;
    renderGrid(pageModels);
  }

  // Pagination
  const totalPages = Math.max(1, Math.ceil(totalFiltered / state.pageSize));
  const endIdx = Math.min(startIdx + state.pageSize, totalFiltered);
  paginationBar.hidden = false;
  $('pagination-info').textContent = `${(startIdx + 1).toLocaleString()}–${endIdx.toLocaleString()} of ${totalFiltered.toLocaleString()}`;
  $('pagination-page').textContent = `${state.page} / ${totalPages}`;
  $('page-size-select').value = String(state.pageSize);
  $('btn-page-prev').disabled = state.page <= 1;
  $('btn-page-next').disabled = state.page >= totalPages;
}

function sortHeaderBtn(label, ascKey, descKey = null) {
  const isAsc = state.sort === ascKey;
  const isDesc = descKey && state.sort === descKey;
  const active = isAsc || isDesc;
  const target = isDesc ? ascKey : (isAsc && descKey ? descKey : (descKey || ascKey));
  const ic = isAsc ? 'chevron-up' : isDesc ? 'chevron-down' : 'chevrons-up-down';
  return `<button type="button" class="th-sort ${active ? 'active' : ''}" data-sort-by="${target}">${escapeHtml(label)} ${icon(ic, 'svg-icon-sm')}</button>`;
}

function renderTable(pageModels, allPageSelected) {
  const vis = state.ui.visibleColumns;
  const headCols = [
    `<th class="col-check"><input type="checkbox" id="check-all-page" aria-label="Select page models" ${allPageSelected ? 'checked' : ''} /></th>`,
    `<th class="col-star" aria-label="Bookmark"></th>`,
    `<th>${sortHeaderBtn('Model & ID', 'name_asc')}</th>`,
  ];
  if (vis.provider !== false) headCols.push(`<th>${sortHeaderBtn('Provider', 'provider_asc')}</th>`);
  if (vis.pricing !== false) headCols.push(`<th class="num">${sortHeaderBtn('Pricing /1M', 'prompt_asc', 'prompt_desc')}</th>`);
  if (vis.context !== false) headCols.push(`<th class="num">${sortHeaderBtn('Ctx / Out', 'context_asc', 'context_desc')}</th>`);
  if (vis.thinking !== false) headCols.push(`<th>${sortHeaderBtn('Thinking', 'thinking_desc')}</th>`);
  if (vis.modalities !== false) headCols.push(`<th>Mods</th>`);
  if (vis.bench !== false) headCols.push(`<th>${sortHeaderBtn('Status', 'bench_desc')}</th>`);
  headCols.push(`<th class="col-actions" aria-label="Actions"></th>`);
  $('models-table-head').innerHTML = headCols.join('');

  $('models-table-body').innerHTML = pageModels.map((m) => {
    const selected = state.selectedIds.has(m.id);
    const pref = getPref(m.id);
    const p = m.pricing;
    const promptStr = formatPricePerM(p.prompt_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
    const compStr = formatPricePerM(p.completion_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
    const noteFlag = pref.notes?.trim()
      ? `<span class="note-indicator" title="Has personal notes">${icon('sticky-note', 'svg-icon-sm')}</span>`
      : '';
    const tagCount = pref.tags?.length
      ? `<span class="badge badge-mono" title="Tags: ${escapeHtml(pref.tags.join(', '))}">#${escapeHtml(pref.tags[0])}${pref.tags.length > 1 ? ` +${pref.tags.length - 1}` : ''}</span>`
      : '';

    const cells = [
      `<td class="col-check"><input type="checkbox" data-select-model="${escapeHtml(m.id)}" aria-label="Select ${escapeHtml(m.name)}" ${selected ? 'checked' : ''} /></td>`,
      `<td class="col-star"><button type="button" class="star-btn ${pref.is_bookmarked ? 'active' : ''}" data-toggle-star="${escapeHtml(m.id)}" aria-label="Bookmark ${escapeHtml(m.name)}" title="${pref.is_bookmarked ? 'Remove bookmark' : 'Bookmark model'}">${icon('star', 'svg-icon-sm')}</button></td>`,
      `<td>
        <div class="model-cell">
          <div class="model-name-row">
            <button type="button" class="model-name-btn" data-open-detail="${escapeHtml(m.id)}">${escapeHtml(m.name)}</button>
            ${noteFlag}
            ${tagCount}
          </div>
          <div class="model-id-row">
            <code class="mono-id" title="${escapeHtml(m.id)}">${escapeHtml(m.id)}</code>
            <button type="button" class="inline-copy-btn" data-copy-id="${escapeHtml(m.id)}" title="Copy model ID" aria-label="Copy ID ${escapeHtml(m.id)}">${icon('copy', 'svg-icon-sm')}</button>
          </div>
        </div>
      </td>`,
    ];

    if (vis.provider !== false) {
      cells.push(`<td><span class="badge">${escapeHtml(m.provider)}</span></td>`);
    }
    if (vis.pricing !== false) {
      const priceBadge = p.is_free
        ? `<span class="badge badge-success">Free</span>`
        : p.is_dynamic
        ? `<span class="badge">Dynamic</span>`
        : `<div class="price-cell"><span class="price-main">${escapeHtml(promptStr)}</span><span class="price-sub">out ${escapeHtml(compStr)}</span></div>`;
      cells.push(`<td class="num">${priceBadge}</td>`);
    }
    if (vis.context !== false) {
      cells.push(`
        <td class="num">
          <div class="price-cell">
            <span class="price-main">${formatTokens(m.context_length)}</span>
            <span class="price-sub">out ${formatTokens(m.max_completion_tokens)}</span>
          </div>
        </td>
      `);
    }
    if (vis.thinking !== false) {
      cells.push(`<td>${renderThinkingBadges(m.thinking)}</td>`);
    }
    if (vis.modalities !== false) {
      cells.push(`<td>${renderModalityIcons(m.input_modalities, m.output_modalities)}</td>`);
    }
    if (vis.bench !== false) {
      cells.push(`<td>${renderBenchStatus(m)}</td>`);
    }
    cells.push(`
      <td class="col-actions">
        <div class="row-actions">
          <button type="button" class="icon-btn icon-btn-sm" data-open-copy-menu="${escapeHtml(m.id)}" title="Copy options" aria-label="Copy options for ${escapeHtml(m.name)}">${icon('more-vertical', 'svg-icon-sm')}</button>
        </div>
      </td>
    `);

    return `<tr class="${selected ? 'selected' : ''}" data-row-id="${escapeHtml(m.id)}">${cells.join('')}</tr>`;
  }).join('');
}

function renderGrid(pageModels) {
  $('grid-container').innerHTML = pageModels.map((m) => {
    const selected = state.selectedIds.has(m.id);
    const pref = getPref(m.id);
    const p = m.pricing;
    const promptStr = formatPricePerM(p.prompt_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
    const compStr = formatPricePerM(p.completion_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });

    return `
      <article class="model-card ${selected ? 'selected' : ''}" data-card-id="${escapeHtml(m.id)}">
        <div class="card-top">
          <div class="card-top-left">
            <input type="checkbox" data-select-model="${escapeHtml(m.id)}" aria-label="Select ${escapeHtml(m.name)}" ${selected ? 'checked' : ''} style="margin-top:3px;" />
            <div class="card-title-block">
              <button type="button" class="model-name-btn" data-open-detail="${escapeHtml(m.id)}">${escapeHtml(m.name)}</button>
              <div class="model-id-row">
                <code class="mono-id" title="${escapeHtml(m.id)}">${escapeHtml(m.id)}</code>
                <button type="button" class="inline-copy-btn" data-copy-id="${escapeHtml(m.id)}" title="Copy model ID">${icon('copy', 'svg-icon-sm')}</button>
              </div>
            </div>
          </div>
          <div class="row-actions">
            <button type="button" class="star-btn ${pref.is_bookmarked ? 'active' : ''}" data-toggle-star="${escapeHtml(m.id)}" aria-label="Bookmark ${escapeHtml(m.name)}">${icon('star', 'svg-icon-sm')}</button>
            <button type="button" class="icon-btn icon-btn-sm" data-open-copy-menu="${escapeHtml(m.id)}" aria-label="Copy options">${icon('more-vertical', 'svg-icon-sm')}</button>
          </div>
        </div>
        <p class="card-desc">${renderSafeMarkdown(m.description || 'No description provided by the gateway.')}</p>
        <div class="card-metrics">
          <div class="card-metric">
            <span class="card-metric-label">Input / 1M</span>
            <span class="card-metric-value">${escapeHtml(promptStr)}</span>
          </div>
          <div class="card-metric">
            <span class="card-metric-label">Output / 1M</span>
            <span class="card-metric-value">${escapeHtml(compStr)}</span>
          </div>
          <div class="card-metric">
            <span class="card-metric-label">Context</span>
            <span class="card-metric-value">${formatTokens(m.context_length)}</span>
          </div>
        </div>
        <div class="card-footer">
          <div class="inline-badges">
            <span class="badge">${escapeHtml(m.provider)}</span>
            ${renderThinkingBadges(m.thinking)}
          </div>
          ${renderModalityIcons(m.input_modalities, m.output_modalities)}
        </div>
      </article>
    `;
  }).join('');
}

export function renderBulkBar() {
  const count = state.selectedIds.size;
  const bar = $('bulk-bar');
  const topCompare = $('btn-open-compare');
  const topBadge = $('compare-count-badge');

  topCompare.disabled = count < 2 || count > 4;
  topBadge.hidden = count === 0;
  topBadge.textContent = String(count);

  if (count === 0) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  $('bulk-selected-count').textContent = String(count);
  const compareBtn = $('btn-bulk-compare');
  compareBtn.disabled = count < 2 || count > 4;
  compareBtn.title = count > 4 ? 'Select up to 4 models to compare' : count < 2 ? 'Select at least 2 models to compare' : 'Compare selected models';
}

export function renderDetailDrawer() {
  const drawer = $('detail-drawer');
  const backdrop = $('drawer-backdrop');
  const model = state.drawerModelId ? state.modelsById.get(state.drawerModelId) : null;

  if (!model) {
    drawer.hidden = true;
    backdrop.hidden = true;
    return;
  }

  drawer.hidden = false;
  backdrop.hidden = false;
  const pref = getPref(model.id);

  // Header
  const headerBadges = [`<span class="badge">${escapeHtml(model.provider)}</span>`];
  if (model.pricing.is_free) headerBadges.push(`<span class="badge badge-success">Free</span>`);
  if (model.may_train_on_prompts) {
    headerBadges.push(`<span class="badge badge-danger">May train on prompts</span>`);
  } else {
    headerBadges.push(`<span class="badge badge-success">No prompt training</span>`);
  }
  if (model.is_retiring && model.retirement_date) {
    headerBadges.push(`<span class="badge badge-warning">Retires ${escapeHtml(model.retirement_date)}</span>`);
  }
  if (model.is_alias && model.alias_target) {
    headerBadges.push(`<span class="badge">Alias → ${escapeHtml(model.alias_target)}</span>`);
  }
  $('drawer-provider-row').innerHTML = headerBadges.join('');
  $('drawer-model-name').textContent = model.name;
  $('drawer-model-id').textContent = model.id;

  const starBtn = $('drawer-star-btn');
  starBtn.classList.toggle('active', pref.is_bookmarked);
  starBtn.innerHTML = icon('star');

  // Active tab
  document.querySelectorAll('.drawer-tabs .tab-btn').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.drawerTab === state.drawerTab);
  });

  const body = $('drawer-body');
  if (state.drawerTab === 'overview') {
    body.innerHTML = renderDrawerOverview(model);
  } else if (state.drawerTab === 'workspace') {
    body.innerHTML = renderDrawerWorkspace(model, pref);
  } else {
    body.innerHTML = renderDrawerCode(model);
  }
}

function renderDrawerOverview(model) {
  const p = model.pricing;
  const t = model.thinking;
  const cp = state.costParams;
  const est = estimateCost(model, cp);

  const selectedEffort = state.drawerSelectedVariant && t.variants?.[state.drawerSelectedVariant]
    ? state.drawerSelectedVariant
    : (t.levels?.[t.levels.length - 1] || (t.has_toggle ? 'thinking' : null));

  const pricingRows = [
    ['Prompt (input / 1M)', formatPricePerM(p.prompt_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free })],
    ['Completion (output / 1M)', formatPricePerM(p.completion_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free })],
  ];
  if (p.cache_read_per_m !== null) pricingRows.push(['Cache Read (/ 1M)', formatPricePerM(p.cache_read_per_m)]);
  if (p.cache_write_per_m !== null) pricingRows.push(['Cache Write (/ 1M)', formatPricePerM(p.cache_write_per_m)]);
  if (p.internal_reasoning_per_m !== null) pricingRows.push(['Internal Reasoning (/ 1M)', formatPricePerM(p.internal_reasoning_per_m)]);
  if (p.image_cost !== null && p.image_cost > 0) pricingRows.push(['Per Image', formatUnitCost(p.image_cost)]);
  if (p.web_search_cost !== null && p.web_search_cost > 0) pricingRows.push(['Web Search', formatUnitCost(p.web_search_cost)]);
  if (p.request_cost !== null && p.request_cost > 0) pricingRows.push(['Per Request Fee', formatUnitCost(p.request_cost)]);
  if (p.discount) pricingRows.push(['Discount', `${(p.discount * 100).toFixed(0)}%`]);

  // Thinking section
  let thinkingHtml = `<p class="drawer-description">This model does not expose configurable thinking/reasoning controls.</p>`;
  if (t.supported) {
    const variantKeys = Object.keys(t.variants || {});
    const variantChips = variantKeys.map((key) => `
      <button type="button" class="chip ${selectedEffort === key ? 'active' : ''}" data-select-variant="${escapeHtml(key)}">${escapeHtml(key)}</button>
    `).join('');
    const variantPreview = selectedEffort && t.variants?.[selectedEffort]
      ? JSON.stringify(t.variants[selectedEffort], null, 2)
      : JSON.stringify({ reasoning_options: t.types, levels: t.levels }, null, 2);

    thinkingHtml = `
      <div class="inline-badges">
        ${t.types.map((tp) => `<span class="badge badge-accent">type: ${escapeHtml(tp)}</span>`).join('')}
        ${t.supports_reasoning_effort ? `<span class="badge">reasoning_effort param</span>` : ''}
        ${t.ai_sdk_provider ? `<span class="badge badge-mono">${escapeHtml(t.ai_sdk_provider)}</span>` : ''}
      </div>
      ${variantKeys.length ? `<div class="chip-group" role="group" aria-label="Reasoning variant">${variantChips}</div>` : ''}
      <div class="code-card">
        <div class="code-card-header">
          <span>Variant Config${selectedEffort ? ` (${escapeHtml(selectedEffort)})` : ''}</span>
          <button type="button" class="text-btn" data-copy-raw="${escapeHtml(variantPreview)}">${icon('copy', 'svg-icon-sm')}<span>Copy</span></button>
        </div>
        <pre class="code-pre">${escapeHtml(variantPreview)}</pre>
      </div>
    `;
  }

  // Benchmarks & safety
  let benchHtml = '';
  if (model.terminal_bench) {
    benchHtml += `
      <section class="drawer-section">
        <h3 class="drawer-section-title">TerminalBench</h3>
        <div class="metric-bar-row">
          <div class="metric-bar-head"><span>Overall Score</span><strong>${model.terminal_bench.overall_score.toFixed(2)}%</strong></div>
          <div class="metric-track"><div class="metric-fill success" style="width:${Math.min(100, Math.max(0, model.terminal_bench.overall_score))}%"></div></div>
        </div>
        <div class="kv-grid">
          <div class="kv-box"><span class="kv-label">Avg Attempt Cost</span><span class="kv-value">$${escapeHtml(model.terminal_bench.avg_attempt_cost_usd)}</span></div>
          <div class="kv-box"><span class="kv-label">Moderated</span><span class="kv-value">${model.is_moderated ? 'Yes' : 'No'}</span></div>
        </div>
      </section>
    `;
  }

  if (model.enkrypt) {
    const e = model.enkrypt;
    const riskClass = (e.risk_score || 0) >= 35 ? 'danger' : (e.risk_score || 0) >= 20 ? 'warning' : 'success';
    benchHtml += `
      <section class="drawer-section">
        <h3 class="drawer-section-title">Enkrypt Safety &amp; Risk</h3>
        <div class="metric-bar-row">
          <div class="metric-bar-head"><span>Risk Score (lower is safer)</span><strong>${e.risk_score !== null ? e.risk_score.toFixed(2) : '—'}</strong></div>
          <div class="metric-track"><div class="metric-fill ${riskClass}" style="width:${Math.min(100, Math.max(0, e.risk_score || 0))}%"></div></div>
        </div>
        <div class="kv-grid">
          <div class="kv-box"><span class="kv-label">Safety Score</span><span class="kv-value">${e.safety_score !== null ? e.safety_score.toFixed(1) : '—'}</span></div>
          <div class="kv-box"><span class="kv-label">NIST / OWASP</span><span class="kv-value">${e.nist_score ?? '—'} / ${e.owasp_score ?? '—'}</span></div>
          <div class="kv-box"><span class="kv-label">Jailbreak</span><span class="kv-value">${e.jailbreak_score !== null ? e.jailbreak_score.toFixed(1) : '—'}</span></div>
          <div class="kv-box"><span class="kv-label">Freshness</span><span class="kv-value">${escapeHtml(e.freshness || '—')}</span></div>
        </div>
      </section>
    `;
  }

  // Auto-routing sub-models
  let routingHtml = '';
  if (model.auto_routing?.models?.length) {
    routingHtml = `
      <section class="drawer-section">
        <h3 class="drawer-section-title">Auto-Routing Pool (${model.auto_routing.models.length} models)</h3>
        <div class="chip-group">
          ${model.auto_routing.models.map((subId) => {
            const exists = state.modelsById.has(subId);
            return exists
              ? `<button type="button" class="chip" data-open-detail="${escapeHtml(subId)}"><span class="mono">${escapeHtml(subId)}</span></button>`
              : `<span class="badge badge-mono">${escapeHtml(subId)}</span>`;
          }).join('')}
        </div>
      </section>
    `;
  }

  return `
    ${model.description ? `<section class="drawer-section"><p class="drawer-description">${renderSafeMarkdown(model.description)}</p></section>` : ''}

    <section class="drawer-section">
      <div class="kv-grid">
        <div class="kv-box"><span class="kv-label">Context Window</span><span class="kv-value">${formatTokens(model.context_length)} (${(model.context_length || 0).toLocaleString()})</span></div>
        <div class="kv-box"><span class="kv-label">Max Completion</span><span class="kv-value">${formatTokens(model.max_completion_tokens)}</span></div>
        <div class="kv-box"><span class="kv-label">Tokenizer</span><span class="kv-value">${escapeHtml(model.tokenizer)}</span></div>
        <div class="kv-box"><span class="kv-label">Added</span><span class="kv-value">${formatDate(model.created)}</span></div>
      </div>
    </section>

    <section class="drawer-section">
      <h3 class="drawer-section-title">Thinking &amp; Reasoning</h3>
      ${thinkingHtml}
    </section>

    <section class="drawer-section">
      <h3 class="drawer-section-title">Pricing Breakdown</h3>
      <table class="mini-table">
        <tbody>
          ${pricingRows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}
        </tbody>
      </table>
    </section>

    <section class="drawer-section">
      <h3 class="drawer-section-title">Interactive Cost Estimator</h3>
      <div class="calc-card">
        <div class="calc-grid">
          <div class="form-field">
            <label class="form-label" for="calc-input-tok">Input tokens / req</label>
            <input type="number" min="0" step="500" id="calc-input-tok" class="text-input text-input-sm tabular" data-cost-field="inputTokens" value="${cp.inputTokens}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="calc-output-tok">Output tokens / req</label>
            <input type="number" min="0" step="200" id="calc-output-tok" class="text-input text-input-sm tabular" data-cost-field="outputTokens" value="${cp.outputTokens}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="calc-cache-pct">Cache hit %</label>
            <input type="number" min="0" max="100" step="5" id="calc-cache-pct" class="text-input text-input-sm tabular" data-cost-field="cacheRatioPct" value="${Math.round(cp.cacheRatio * 100)}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="calc-requests">Requests</label>
            <input type="number" min="1" step="10" id="calc-requests" class="text-input text-input-sm tabular" data-cost-field="requests" value="${cp.requests}" />
          </div>
        </div>
        <div class="calc-result">
          <span>Estimated total cost</span>
          <span class="calc-total" id="drawer-calc-total">${est.dynamic ? 'Dynamic (routed)' : formatUsd(est.total)}</span>
        </div>
      </div>
    </section>

    ${routingHtml}
    ${benchHtml}

    <section class="drawer-section">
      <h3 class="drawer-section-title">Modalities</h3>
      <div class="kv-grid">
        <div class="kv-box">
          <span class="kv-label">Input</span>
          <div class="inline-badges" style="margin-top:4px;">${model.input_modalities.map((m) => `<span class="badge">${escapeHtml(m)}</span>`).join('')}</div>
        </div>
        <div class="kv-box">
          <span class="kv-label">Output</span>
          <div class="inline-badges" style="margin-top:4px;">${model.output_modalities.map((m) => `<span class="badge">${escapeHtml(m)}</span>`).join('')}</div>
        </div>
      </div>
    </section>

    <section class="drawer-section">
      <h3 class="drawer-section-title">Supported Parameters (${model.supported_parameters.length})</h3>
      <div class="inline-badges">
        ${model.supported_parameters.length
          ? model.supported_parameters.map((param) => `<span class="badge badge-mono">${escapeHtml(param)}</span>`).join('')
          : '<span class="sidebar-empty-hint">None listed</span>'}
      </div>
    </section>

    ${model.inference_provider_ids?.length ? `
      <section class="drawer-section">
        <h3 class="drawer-section-title">Upstream Inference Providers (${model.inference_provider_ids.length})</h3>
        <div class="inline-badges">
          ${model.inference_provider_ids.map((pid) => `<span class="badge badge-mono">${escapeHtml(pid)}</span>`).join('')}
        </div>
      </section>
    ` : ''}
  `;
}

function renderDrawerWorkspace(model, pref) {
  const tagsHtml = (pref.tags || []).map((tag) => `
    <span class="tag-pill">
      <span>#${escapeHtml(tag)}</span>
      <button type="button" data-remove-tag="${escapeHtml(tag)}" aria-label="Remove tag ${escapeHtml(tag)}">${icon('x', 'svg-icon-sm')}</button>
    </span>
  `).join('');

  const collectionsHtml = state.collections.length
    ? state.collections.map((col) => {
        const checked = (col.model_ids || []).includes(model.id);
        return `
          <label class="check-row">
            <span class="check-row-left">
              <input type="checkbox" data-drawer-toggle-col="${escapeHtml(col.id)}" ${checked ? 'checked' : ''} />
              <span class="color-dot ${escapeHtml(col.color || 'blue')}"></span>
              <span>${escapeHtml(col.name)}</span>
            </span>
            <span class="nav-count">${(col.model_ids || []).length}</span>
          </label>
        `;
      }).join('')
    : `<div class="sidebar-empty-hint">No collections created yet.</div>`;

  return `
    <section class="drawer-section">
      <div class="section-heading-row">
        <h3 class="drawer-section-title">Personal Notes</h3>
        ${pref.notes?.trim() ? `<button type="button" class="text-btn-muted" id="btn-clear-notes">Clear notes</button>` : ''}
      </div>
      <textarea id="drawer-notes-input" class="textarea-input" maxlength="4000" placeholder="Record benchmark observations, prompt tips, latency notes, or team decisions…">${escapeHtml(pref.notes || '')}</textarea>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <span class="sidebar-empty-hint" id="notes-save-hint">Saved automatically to SQLite</span>
        <button type="button" class="btn btn-primary btn-xs" id="btn-save-notes">Save note</button>
      </div>
      <p class="field-error" id="drawer-notes-error" hidden></p>
    </section>

    <section class="drawer-section">
      <h3 class="drawer-section-title">Tags</h3>
      <div class="tag-editor">
        <div class="inline-badges" id="drawer-tags-list">${tagsHtml || '<span class="sidebar-empty-hint">No tags added</span>'}</div>
        <form id="drawer-tag-form" class="tag-input-row" novalidate>
          <input type="text" id="drawer-tag-input" class="text-input text-input-sm" maxlength="32" placeholder="Add tag (e.g., coding, fast, prod)" />
          <button type="submit" class="btn btn-secondary btn-xs">Add</button>
        </form>
        <p class="field-error" id="drawer-tag-error" hidden></p>
      </div>
    </section>

    <section class="drawer-section">
      <div class="section-heading-row">
        <h3 class="drawer-section-title">Collections</h3>
        <button type="button" class="text-btn" id="btn-drawer-new-col">${icon('plus', 'svg-icon-sm')}<span>New collection</span></button>
      </div>
      <div class="provider-checklist" style="max-height:none;">${collectionsHtml}</div>
    </section>
  `;
}

function renderDrawerCode(model) {
  const effort = model.thinking?.levels?.includes('high')
    ? 'high'
    : (model.thinking?.levels?.[model.thinking.levels.length - 1] || null);
  const py = buildPythonSnippet(model, ENDPOINTS.gatewayBaseUrl, effort);
  const js = buildNodeSnippet(model, ENDPOINTS.gatewayBaseUrl, effort);
  const curl = buildCurlSnippet(model, ENDPOINTS.gatewayBaseUrl, effort);
  const jsonStr = JSON.stringify(model, null, 2);

  return `
    <section class="drawer-section">
      <div class="code-card">
        <div class="code-card-header">
          <span>Python (OpenAI SDK)</span>
          <button type="button" class="text-btn" data-copy-raw="${escapeHtml(py)}">${icon('copy', 'svg-icon-sm')}<span>Copy</span></button>
        </div>
        <pre class="code-pre">${escapeHtml(py)}</pre>
      </div>

      <div class="code-card">
        <div class="code-card-header">
          <span>Node.js (OpenAI SDK)</span>
          <button type="button" class="text-btn" data-copy-raw="${escapeHtml(js)}">${icon('copy', 'svg-icon-sm')}<span>Copy</span></button>
        </div>
        <pre class="code-pre">${escapeHtml(js)}</pre>
      </div>

      <div class="code-card">
        <div class="code-card-header">
          <span>cURL</span>
          <button type="button" class="text-btn" data-copy-raw="${escapeHtml(curl)}">${icon('copy', 'svg-icon-sm')}<span>Copy</span></button>
        </div>
        <pre class="code-pre">${escapeHtml(curl)}</pre>
      </div>

      <div class="code-card">
        <div class="code-card-header">
          <span>Normalized JSON Payload</span>
          <button type="button" class="text-btn" data-copy-raw="${escapeHtml(jsonStr)}">${icon('copy', 'svg-icon-sm')}<span>Copy</span></button>
        </div>
        <pre class="code-pre">${escapeHtml(jsonStr)}</pre>
      </div>
    </section>
  `;
}

export function renderCompareModal() {
  const ids = Array.from(state.selectedIds).slice(0, 4);
  const models = ids.map((id) => state.modelsById.get(id)).filter(Boolean);
  const cp = state.costParams;

  const validPromptPrices = models
    .map((m) => (!m.pricing.is_dynamic && m.pricing.prompt_per_m !== null ? m.pricing.prompt_per_m : null))
    .filter((v) => v !== null);
  const minPrompt = validPromptPrices.length ? Math.min(...validPromptPrices) : null;

  const validOutPrices = models
    .map((m) => (!m.pricing.is_dynamic && m.pricing.completion_per_m !== null ? m.pricing.completion_per_m : null))
    .filter((v) => v !== null);
  const minOut = validOutPrices.length ? Math.min(...validOutPrices) : null;

  const minCache = (() => {
    const vals = models.map((m) => m.pricing.cache_read_per_m).filter((v) => v !== null && v !== undefined);
    return vals.length ? Math.min(...vals) : null;
  })();

  const costs = models.map((m) => estimateCost(m, cp));
  const minCost = (() => {
    const vals = costs.filter((c) => !c.dynamic && c.total !== null).map((c) => c.total);
    return vals.length ? Math.min(...vals) : null;
  })();

  const maxCtx = Math.max(...models.map((m) => m.context_length || 0));
  const maxOut = Math.max(...models.map((m) => m.max_completion_tokens || 0));
  const validBench = models.map((m) => m.terminal_bench?.overall_score).filter((v) => v !== undefined);
  const maxBench = validBench.length ? Math.max(...validBench) : null;
  const validRisk = models.map((m) => m.enkrypt?.risk_score).filter((v) => v !== null && v !== undefined);
  const minRisk = validRisk.length ? Math.min(...validRisk) : null;

  const colHeaders = models.map((m) => `
    <th>
      <div style="display:flex;flex-direction:column;gap:2px;text-align:left;">
        <span style="font-size:13px;color:var(--text-primary);font-weight:600;">${escapeHtml(m.name)}</span>
        <code class="mono-id" style="font-weight:400;">${escapeHtml(m.id)}</code>
      </div>
    </th>
  `).join('');

  const rows = [
    ['Provider', models.map((m) => `<span class="badge">${escapeHtml(m.provider)}</span>`)],
    ['Prompt / 1M', models.map((m) => {
      const str = formatPricePerM(m.pricing.prompt_per_m, { isDynamic: m.pricing.is_dynamic, isFree: m.pricing.is_free });
      const best = minPrompt !== null && !m.pricing.is_dynamic && m.pricing.prompt_per_m === minPrompt;
      return `<span class="mono ${best ? 'compare-best' : ''}">${escapeHtml(str)}</span>`;
    })],
    ['Completion / 1M', models.map((m) => {
      const str = formatPricePerM(m.pricing.completion_per_m, { isDynamic: m.pricing.is_dynamic, isFree: m.pricing.is_free });
      const best = minOut !== null && !m.pricing.is_dynamic && m.pricing.completion_per_m === minOut;
      return `<span class="mono ${best ? 'compare-best' : ''}">${escapeHtml(str)}</span>`;
    })],
    ['Cache Read / 1M', models.map((m) => {
      const v = m.pricing.cache_read_per_m;
      const best = minCache !== null && v !== null && v !== undefined && v === minCache;
      return `<span class="mono ${best ? 'compare-best' : ''}">${escapeHtml(formatPricePerM(v))}</span>`;
    })],
    ['Est. Workload Cost', models.map((_, i) => {
      const e = costs[i];
      const best = minCost !== null && !e.dynamic && e.total === minCost;
      return `<span class="mono ${best ? 'compare-best' : ''}">${e.dynamic ? 'Dynamic' : formatUsd(e.total)}</span>`;
    })],
    ['Context Window', models.map((m) => `<span class="mono ${m.context_length === maxCtx && maxCtx > 0 ? 'compare-best' : ''}">${formatTokens(m.context_length)}</span>`)],
    ['Max Completion', models.map((m) => `<span class="mono ${maxOut > 0 && (m.max_completion_tokens || 0) === maxOut ? 'compare-best' : ''}">${formatTokens(m.max_completion_tokens)}</span>`)],
    ['Thinking Level', models.map((m) => renderThinkingBadges(m.thinking))],
    ['Input Modalities', models.map((m) => m.input_modalities.map((x) => `<span class="badge">${escapeHtml(x)}</span>`).join(' '))],
    ['Output Modalities', models.map((m) => m.output_modalities.map((x) => `<span class="badge">${escapeHtml(x)}</span>`).join(' '))],
    ['TerminalBench', models.map((m) => {
      if (!m.terminal_bench) return '<span style="color:var(--text-muted);">—</span>';
      const best = maxBench !== null && m.terminal_bench.overall_score === maxBench;
      return `<span class="mono ${best ? 'compare-best' : ''}">${m.terminal_bench.overall_score.toFixed(1)}% ($${m.terminal_bench.avg_attempt_cost_usd})</span>`;
    })],
    ['Enkrypt Risk', models.map((m) => {
      const r = m.enkrypt?.risk_score;
      if (r === null || r === undefined) return '—';
      const best = minRisk !== null && r === minRisk;
      return `<span class="mono ${best ? 'compare-best' : ''}">${r.toFixed(1)}</span>`;
    })],
    ['Privacy', models.map((m) => m.may_train_on_prompts ? `<span class="badge badge-danger">May train</span>` : `<span class="badge badge-success">No training</span>`)],
    ['Tokenizer', models.map((m) => `<span class="mono">${escapeHtml(m.tokenizer)}</span>`)],
    ['Parameters', models.map((m) => `${m.supported_parameters.length} supported`)],
  ];

  $('compare-modal-body').innerHTML = `
    <div style="margin-bottom:14px;font-size:12px;color:var(--text-muted);">
      Workload estimate uses ${cp.inputTokens.toLocaleString()} input tokens, ${cp.outputTokens.toLocaleString()} output tokens, ${Math.round(cp.cacheRatio * 100)}% cache hit × ${cp.requests.toLocaleString()} requests. Best values highlighted in green.
    </div>
    <div class="compare-scroll">
      <table class="compare-table">
        <thead>
          <tr><th class="row-label">Attribute</th>${colHeaders}</tr>
        </thead>
        <tbody>
          ${rows.map(([label, vals]) => `
            <tr>
              <th class="row-label">${escapeHtml(label)}</th>
              ${vals.map((v) => `<td>${v}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function renderAssignCollectionModal() {
  const count = state.selectedIds.size;
  const body = $('assign-collection-body');
  if (!state.collections.length) {
    body.innerHTML = `
      <div class="form-stack">
        <p class="form-help">You haven't created any collections yet. Create one to add your ${count} selected model${count === 1 ? '' : 's'}.</p>
        <button type="button" class="btn btn-primary btn-sm" id="btn-assign-create-col">${icon('plus', 'svg-icon-sm')}<span>Create Collection</span></button>
      </div>
    `;
    return;
  }

  body.innerHTML = `
    <div class="form-stack">
      <p class="form-help">Choose a collection to add ${count} selected model${count === 1 ? '' : 's'}:</p>
      <div class="collections-list">
        ${state.collections.map((col) => `
          <button type="button" class="nav-item" data-assign-to-col="${escapeHtml(col.id)}">
            <span class="nav-item-left">
              <span class="color-dot ${escapeHtml(col.color || 'blue')}"></span>
              <span>${escapeHtml(col.name)}</span>
            </span>
            <span class="nav-count">${(col.model_ids || []).length} models</span>
          </button>
        `).join('')}
      </div>
    </div>
  `;
}

export function renderAll() {
  renderThemeIcon();
  renderSyncStatus();
  renderKpis();
  renderSidebar();
  renderToolbarAndActiveBar();
  renderCatalog();
  renderBulkBar();
  renderDetailDrawer();
}
