/**
 * Main controller & event wiring for the Kilo Gateway Models Dashboard.
 */
import {
  buildCurlSnippet,
  buildMarkdownTable,
  buildModelMarkdown,
  buildPresetSummary,
  buildPythonSnippet,
  escapeHtml,
  estimateCost,
  formatUsd,
  triggerDownload,
} from './formatters.js';
import { hydrateIcons, icon } from './icons.js';
import {
  renderAll,
  renderAssignCollectionModal,
  renderBulkBar,
  renderCatalog,
  renderCompareModal,
  renderDetailDrawer,
  renderKpis,
  renderSidebar,
  renderSyncStatus,
  renderThemeIcon,
  renderToolbarAndActiveBar,
  showToast,
} from './render.js';
import {
  ENDPOINTS,
  apiFetch,
  applyFiltersAndSort,
  createDefaultFilters,
  getPref,
  persistFilters,
  persistUi,
  setModels,
  state,
} from './state.js';

const $ = (id) => document.getElementById(id);

let searchTimer = null;
let confirmCallback = null;
let collectionModalColor = 'blue';
let assignAfterCreate = false;
let openContextMenuAnchor = null;

async function copyText(text, successMsg = 'Copied to clipboard', btnEl = null) {
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch {
      ok = false;
    }
  }

  if (ok) {
    showToast(successMsg, { type: 'success', duration: 2200 });
    if (btnEl) {
      const prevHtml = btnEl.innerHTML;
      btnEl.classList.add('copied');
      btnEl.innerHTML = icon('check', 'svg-icon-sm');
      setTimeout(() => {
        btnEl.classList.remove('copied');
        btnEl.innerHTML = prevHtml;
      }, 1400);
    }
  } else {
    showToast('Clipboard access denied by browser', { type: 'error' });
  }
}

function updateAndRender() {
  applyFiltersAndSort();
  persistFilters();
  renderKpis();
  renderSidebar();
  renderToolbarAndActiveBar();
  renderCatalog();
  renderBulkBar();
}

/* ===========================
   Data Loading & Refreshing
   =========================== */

async function loadCatalog(forceRefresh = false) {
  if (forceRefresh) {
    state.refreshing = true;
    state.bannerDismissed = false;
  } else {
    state.loading = true;
  }
  renderSyncStatus();
  if (state.loading) renderCatalog();

  try {
    const res = forceRefresh
      ? await apiFetch(ENDPOINTS.refresh, { method: 'POST' })
      : await apiFetch(ENDPOINTS.models);
    const data = await res.json();

    if (!res.ok) {
      state.error = data.error || `Server responded with HTTP ${res.status}`;
      if (data.workspace) applyWorkspace(data.workspace);
      if (forceRefresh) {
        showToast(state.error, { type: 'error' });
      }
    } else {
      state.error = null;
      setModels(data.models, data.meta);
      if (data.workspace) applyWorkspace(data.workspace);
      // Drop stale collection filter if collection no longer exists
      if (state.filters.collectionId && !state.collections.some((c) => c.id === state.filters.collectionId)) {
        state.filters.collectionId = null;
      }
      if (forceRefresh) {
        showToast(`Synced ${data.models.length} models from Kilo Gateway`, { type: 'success' });
      }
    }
  } catch (err) {
    state.error = `Network error: ${err.message}`;
    if (forceRefresh) showToast(state.error, { type: 'error' });
  } finally {
    state.loading = false;
    state.refreshing = false;
    applyFiltersAndSort();
    renderAll();
  }
}

function applyWorkspace(ws) {
  state.preferences = ws.preferences || {};
  state.collections = ws.collections || [];
  state.presets = ws.presets || [];
}

/* ===========================
   Modals & Context Menus
   =========================== */

function openModal(modalId) {
  closeContextMenu();
  $('modal-backdrop').hidden = false;
  document.querySelectorAll('.modal').forEach((m) => {
    m.hidden = m.id !== modalId;
  });
}

function closeAllModals() {
  $('modal-backdrop').hidden = true;
  document.querySelectorAll('.modal').forEach((m) => { m.hidden = true; });
  confirmCallback = null;
}

function openConfirm({ title, message, confirmLabel = 'Delete', onConfirm }) {
  $('confirm-modal-title').textContent = title;
  $('confirm-modal-message').textContent = message;
  $('confirm-modal-accept').textContent = confirmLabel;
  confirmCallback = onConfirm;
  openModal('confirm-modal');
}

function openCollectionModal(col = null, assignSelected = false) {
  assignAfterCreate = assignSelected;
  $('collection-name-error').hidden = true;
  if (col) {
    $('collection-modal-title').textContent = 'Edit Collection';
    $('collection-submit-btn').textContent = 'Save Changes';
    $('collection-edit-id').value = col.id;
    $('collection-name-input').value = col.name;
    $('collection-desc-input').value = col.description || '';
    collectionModalColor = col.color || 'blue';
  } else {
    $('collection-modal-title').textContent = 'New Collection';
    $('collection-submit-btn').textContent = 'Create Collection';
    $('collection-edit-id').value = '';
    $('collection-name-input').value = '';
    $('collection-desc-input').value = '';
    collectionModalColor = 'blue';
  }
  document.querySelectorAll('#collection-color-swatches .swatch').forEach((s) => {
    s.classList.toggle('active', s.dataset.color === collectionModalColor);
  });
  openModal('collection-modal');
  setTimeout(() => $('collection-name-input').focus(), 40);
}

function openPresetModal() {
  $('preset-name-error').hidden = true;
  $('preset-name-input').value = '';
  $('preset-summary-box').textContent = buildPresetSummary(state.filters, state.sort);
  openModal('preset-modal');
  setTimeout(() => $('preset-name-input').focus(), 40);
}

function openContextMenu(anchorEl, items) {
  const menu = $('context-menu');
  if (openContextMenuAnchor === anchorEl && !menu.hidden) {
    closeContextMenu();
    return;
  }
  openContextMenuAnchor = anchorEl;
  menu.innerHTML = items.map((item) => {
    if (item.divider) return `<div class="context-menu-divider"></div>`;
    if (item.header) return `<div class="context-menu-label">${escapeHtml(item.header)}</div>`;
    return `
      <button type="button" class="context-menu-item ${item.danger ? 'danger' : ''}" role="menuitem" data-menu-idx="${item.idx}">
        ${icon(item.icon, 'svg-icon-sm')}
        <span>${escapeHtml(item.label)}</span>
      </button>
    `;
  }).join('');

  menu.hidden = false;
  const rect = anchorEl.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  let left = rect.right - menuRect.width;
  if (left < 8) left = rect.left;
  if (left + menuRect.width > window.innerWidth - 8) left = window.innerWidth - menuRect.width - 8;
  let top = rect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - 8) top = rect.top - menuRect.height - 6;
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;

  menu.querySelectorAll('[data-menu-idx]').forEach((btn) => {
    const idx = Number(btn.dataset.menuIdx);
    const entry = items.find((i) => i.idx === idx);
    btn.addEventListener('click', () => {
      closeContextMenu();
      entry?.action();
    });
  });
}

function closeContextMenu() {
  const menu = $('context-menu');
  if (menu) menu.hidden = true;
  openContextMenuAnchor = null;
}

function openModelCopyMenu(modelId, anchorEl) {
  const model = state.modelsById.get(modelId);
  if (!model) return;
  const effort = model.thinking?.levels?.includes('high')
    ? 'high'
    : (model.thinking?.levels?.[model.thinking.levels.length - 1] || null);
  const items = [
    { header: model.name },
    { idx: 1, icon: 'copy', label: 'Copy Model ID', action: () => copyText(model.id, `Copied ${model.id}`) },
    { idx: 2, icon: 'type', label: 'Copy Display Name', action: () => copyText(model.name, 'Copied model name') },
    { idx: 3, icon: 'file-text', label: 'Copy Markdown Summary', action: () => copyText(buildModelMarkdown(model), 'Copied Markdown summary') },
    { idx: 4, icon: 'braces', label: 'Copy JSON', action: () => copyText(JSON.stringify(model, null, 2), 'Copied model JSON') },
    { divider: true },
    { idx: 5, icon: 'code', label: 'Copy Python Snippet', action: () => copyText(buildPythonSnippet(model, ENDPOINTS.gatewayBaseUrl, effort), 'Copied Python snippet') },
    { idx: 6, icon: 'terminal', label: 'Copy cURL Command', action: () => copyText(buildCurlSnippet(model, ENDPOINTS.gatewayBaseUrl, effort), 'Copied cURL command') },
    { divider: true },
    { idx: 7, icon: 'info', label: 'Inspect Details', action: () => openDrawer(model.id) },
    { idx: 8, icon: 'folder-plus', label: 'Add to Collection…', action: () => { state.selectedIds.add(model.id); renderBulkBar(); renderAssignCollectionModal(); openModal('assign-collection-modal'); } },
  ];
  openContextMenu(anchorEl, items);
}

function openBulkCopyMenu(anchorEl) {
  const selected = Array.from(state.selectedIds).map((id) => state.modelsById.get(id)).filter(Boolean);
  if (!selected.length) return;
  const ids = selected.map((m) => m.id);
  openContextMenu(anchorEl, [
    { header: `Copy ${selected.length} selected` },
    { idx: 1, icon: 'list', label: 'IDs (one per line)', action: () => copyText(ids.join('\n'), `Copied ${ids.length} model IDs`) },
    { idx: 2, icon: 'hash', label: 'IDs (comma-separated)', action: () => copyText(ids.join(', '), `Copied ${ids.length} model IDs`) },
    { idx: 3, icon: 'braces', label: 'IDs (JSON array)', action: () => copyText(JSON.stringify(ids, null, 2), 'Copied JSON ID array') },
    { divider: true },
    { idx: 4, icon: 'table', label: 'Markdown Comparison Table', action: () => copyText(buildMarkdownTable(selected), 'Copied Markdown table') },
    { idx: 5, icon: 'code', label: 'Full Models JSON', action: () => copyText(JSON.stringify(selected, null, 2), `Copied JSON for ${selected.length} models`) },
  ]);
}

/* ===========================
   Drawer Controls
   =========================== */

function openDrawer(modelId, tab = 'overview') {
  state.drawerModelId = modelId;
  state.drawerTab = tab;
  state.drawerSelectedVariant = null;
  renderDetailDrawer();
}

function closeDrawer() {
  state.drawerModelId = null;
  renderDetailDrawer();
}

/* ===========================
   Backend Persistence Mutations
   =========================== */

async function savePreference(modelId, patch) {
  const prev = getPref(modelId);
  const optimistic = { ...prev, ...patch, model_id: modelId };
  state.preferences[modelId] = optimistic;
  renderSidebar();
  renderCatalog();
  if (state.drawerModelId === modelId) renderDetailDrawer();

  try {
    const res = await apiFetch(ENDPOINTS.preferences, {
      method: 'PATCH',
      body: JSON.stringify({ model_id: modelId, ...patch }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save preference');
    if (data.preference) {
      if (!data.preference.is_bookmarked && !data.preference.notes && !(data.preference.tags || []).length) {
        delete state.preferences[modelId];
      } else {
        state.preferences[modelId] = data.preference;
      }
    }
    return data.preference;
  } catch (err) {
    state.preferences[modelId] = prev;
    renderSidebar();
    renderCatalog();
    if (state.drawerModelId === modelId) renderDetailDrawer();
    showToast(err.message, { type: 'error' });
    return null;
  }
}

async function handleCollectionSubmit(e) {
  e.preventDefault();
  const editId = $('collection-edit-id').value;
  const name = $('collection-name-input').value.trim();
  const description = $('collection-desc-input').value.trim();
  const errEl = $('collection-name-error');

  if (!name) {
    errEl.textContent = 'Please enter a collection name.';
    errEl.hidden = false;
    $('collection-name-input').focus();
    return;
  }
  errEl.hidden = true;

  const modelIds = assignAfterCreate ? Array.from(state.selectedIds) : undefined;
  try {
    const url = editId ? `${ENDPOINTS.collections}${editId}/` : ENDPOINTS.collections;
    const method = editId ? 'PATCH' : 'POST';
    const payload = { name, description, color: collectionModalColor };
    if (modelIds && !editId) payload.model_ids = modelIds;
    const res = await apiFetch(url, { method, body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || 'Could not save collection.';
      errEl.hidden = false;
      return;
    }
    if (editId) {
      const idx = state.collections.findIndex((c) => c.id === editId);
      if (idx !== -1) state.collections[idx] = data.collection;
      showToast(`Updated "${data.collection.name}"`);
    } else {
      state.collections.push(data.collection);
      state.collections.sort((a, b) => a.name.localeCompare(b.name));
      showToast(`Created collection "${data.collection.name}"`);
    }
    closeAllModals();
    updateAndRender();
    if (state.drawerModelId) renderDetailDrawer();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
}

async function deleteCollectionWithUndo(collectionId) {
  const col = state.collections.find((c) => c.id === collectionId);
  if (!col) return;
  openConfirm({
    title: 'Delete collection?',
    message: `Remove "${col.name}" (${(col.model_ids || []).length} models)? The models themselves remain in the catalog.`,
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        const res = await apiFetch(`${ENDPOINTS.collections}${col.id}/`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to delete collection.');
        const backup = { ...col };
        state.collections = state.collections.filter((c) => c.id !== col.id);
        if (state.filters.collectionId === col.id) state.filters.collectionId = null;
        closeAllModals();
        updateAndRender();
        if (state.drawerModelId) renderDetailDrawer();
        showToast(`Deleted "${backup.name}"`, {
          type: 'info',
          actionLabel: 'Undo',
          duration: 6000,
          onAction: async () => {
            const restore = await apiFetch(ENDPOINTS.collections, {
              method: 'POST',
              body: JSON.stringify({
                name: backup.name,
                description: backup.description,
                color: backup.color,
                model_ids: backup.model_ids,
              }),
            });
            const restored = await restore.json();
            if (restore.ok && restored.collection) {
              state.collections.push(restored.collection);
              state.collections.sort((a, b) => a.name.localeCompare(b.name));
              updateAndRender();
              showToast(`Restored "${restored.collection.name}"`);
            }
          },
        });
      } catch (err) {
        showToast(err.message, { type: 'error' });
      }
    },
  });
}

async function handlePresetSubmit(e) {
  e.preventDefault();
  const name = $('preset-name-input').value.trim();
  const errEl = $('preset-name-error');
  if (!name) {
    errEl.textContent = 'Please enter a name for this preset.';
    errEl.hidden = false;
    $('preset-name-input').focus();
    return;
  }
  errEl.hidden = true;
  try {
    const res = await apiFetch(ENDPOINTS.presets, {
      method: 'POST',
      body: JSON.stringify({
        name,
        state: { filters: state.filters, sort: state.sort },
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || 'Could not save preset.';
      errEl.hidden = false;
      return;
    }
    state.presets.push(data.preset);
    state.presets.sort((a, b) => a.name.localeCompare(b.name));
    closeAllModals();
    renderSidebar();
    showToast(`Saved preset "${data.preset.name}"`);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
}

async function deletePresetWithUndo(presetId) {
  const preset = state.presets.find((p) => p.id === presetId);
  if (!preset) return;
  try {
    const res = await apiFetch(`${ENDPOINTS.presets}${preset.id}/`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Failed to delete preset.');
    const backup = { ...preset };
    state.presets = state.presets.filter((p) => p.id !== preset.id);
    renderSidebar();
    showToast(`Deleted preset "${backup.name}"`, {
      type: 'info',
      actionLabel: 'Undo',
      duration: 6000,
      onAction: async () => {
        const restore = await apiFetch(ENDPOINTS.presets, {
          method: 'POST',
          body: JSON.stringify({ name: backup.name, state: backup.state }),
        });
        const data = await restore.json();
        if (restore.ok && data.preset) {
          state.presets.push(data.preset);
          state.presets.sort((a, b) => a.name.localeCompare(b.name));
          renderSidebar();
          showToast(`Restored preset "${data.preset.name}"`);
        }
      },
    });
  } catch (err) {
    showToast(err.message, { type: 'error' });
  }
}

async function exportCsv(modelIds) {
  try {
    const res = await apiFetch(ENDPOINTS.exportCsv, {
      method: 'POST',
      body: JSON.stringify({ model_ids: modelIds }),
    });
    if (!res.ok) throw new Error('CSV export failed.');
    const blob = await res.blob();
    triggerDownload(blob, 'kilo-gateway-models.csv');
    showToast(`Exported ${modelIds.length} models to CSV`);
  } catch (err) {
    showToast(err.message, { type: 'error' });
  }
}

function toggleArrayItem(arr, val) {
  const idx = arr.indexOf(val);
  if (idx === -1) arr.push(val);
  else arr.splice(idx, 1);
}

function resetAllFilters() {
  state.filters = createDefaultFilters();
  state.page = 1;
  updateAndRender();
}

/* ===========================
   Event Binding
   =========================== */

function bindEvents() {
  // Theme toggle
  $('btn-theme-toggle').addEventListener('click', () => {
    const next = state.ui.theme === 'dark' ? 'light' : 'dark';
    state.ui.theme = next;
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('kilo_theme', next); } catch {}
    renderThemeIcon();
  });

  // Sync / refresh
  $('btn-refresh-catalog').addEventListener('click', () => loadCatalog(true));
  $('btn-banner-retry').addEventListener('click', () => loadCatalog(true));
  $('btn-banner-dismiss').addEventListener('click', () => {
    state.bannerDismissed = true;
    $('status-banner').hidden = true;
  });

  // Export CSV (filtered)
  $('btn-export-csv').addEventListener('click', () => {
    const ids = state.filteredModels.map((m) => m.id);
    if (!ids.length) {
      showToast('No models to export', { type: 'info' });
      return;
    }
    exportCsv(ids);
  });

  // Copy all filtered IDs
  $('btn-copy-all-filtered').addEventListener('click', (e) => {
    const ids = state.filteredModels.map((m) => m.id);
    if (!ids.length) return showToast('No models match current filters', { type: 'info' });
    copyText(ids.join('\n'), `Copied ${ids.length} filtered model IDs`, e.currentTarget);
  });

  // Mobile sidebar drawer
  const sidebar = $('filter-sidebar');
  const sbBackdrop = $('sidebar-backdrop');
  const toggleMobileSidebar = (open) => {
    sidebar.classList.toggle('open', open);
    sbBackdrop.hidden = !open;
  };
  $('btn-mobile-filters').addEventListener('click', () => toggleMobileSidebar(true));
  $('btn-close-sidebar').addEventListener('click', () => toggleMobileSidebar(false));
  sbBackdrop.addEventListener('click', () => toggleMobileSidebar(false));

  // Search input (debounced)
  $('global-search').addEventListener('input', (e) => {
    const val = e.target.value;
    $('btn-clear-search').hidden = !val;
    $('search-kbd-hint').hidden = !!val;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filters.query = val;
      state.page = 1;
      updateAndRender();
    }, 90);
  });

  $('btn-clear-search').addEventListener('click', () => {
    state.filters.query = '';
    $('global-search').value = '';
    state.page = 1;
    updateAndRender();
    $('global-search').focus();
  });

  // Sort select
  $('sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    state.page = 1;
    updateAndRender();
  });

  // View mode & density
  $('btn-view-table').addEventListener('click', () => {
    state.ui.viewMode = 'table';
    persistUi();
    renderToolbarAndActiveBar();
    renderCatalog();
  });
  $('btn-view-grid').addEventListener('click', () => {
    state.ui.viewMode = 'grid';
    persistUi();
    renderToolbarAndActiveBar();
    renderCatalog();
  });
  $('btn-density-toggle').addEventListener('click', () => {
    state.ui.density = state.ui.density === 'compact' ? 'comfortable' : 'compact';
    persistUi();
    renderToolbarAndActiveBar();
    showToast(`Switched to ${state.ui.density} density`, { type: 'info', duration: 1600 });
  });

  // Columns popover
  $('btn-columns-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('columns-popover');
    const willOpen = pop.hidden;
    pop.hidden = !willOpen;
    e.currentTarget.setAttribute('aria-expanded', String(willOpen));
  });
  $('columns-popover').addEventListener('change', (e) => {
    const colId = e.target.dataset.toggleColumn;
    if (!colId) return;
    state.ui.visibleColumns[colId] = e.target.checked;
    persistUi();
    renderCatalog();
  });

  // Min context
  $('filter-min-context').addEventListener('change', (e) => {
    state.filters.minContext = Number(e.target.value) || 0;
    state.page = 1;
    updateAndRender();
  });

  // Provider search
  $('provider-filter-search').addEventListener('input', (e) => {
    state.providerSearch = e.target.value;
    renderSidebar();
  });

  // Sidebar toggles
  $('toggle-no-training').addEventListener('change', (e) => { state.filters.noTraining = e.target.checked; state.page = 1; updateAndRender(); });
  $('toggle-hide-aliases').addEventListener('change', (e) => { state.filters.hideAliases = e.target.checked; state.page = 1; updateAndRender(); });
  $('toggle-only-routers').addEventListener('change', (e) => { state.filters.onlyRouters = e.target.checked; state.page = 1; updateAndRender(); });
  $('toggle-only-thinking').addEventListener('change', (e) => { state.filters.onlyThinking = e.target.checked; state.page = 1; updateAndRender(); });

  // Reset & empty action buttons
  $('btn-reset-filters').addEventListener('click', resetAllFilters);
  $('btn-empty-reset').addEventListener('click', () => {
    if (state.error && state.models.length === 0) loadCatalog(true);
    else resetAllFilters();
  });

  // Select filtered
  $('btn-select-filtered').addEventListener('click', () => {
    const allSelected = state.filteredModels.every((m) => state.selectedIds.has(m.id));
    if (allSelected) {
      state.filteredModels.forEach((m) => state.selectedIds.delete(m.id));
    } else {
      state.filteredModels.forEach((m) => state.selectedIds.add(m.id));
    }
    renderToolbarAndActiveBar();
    renderCatalog();
    renderBulkBar();
  });

  // Pagination
  $('page-size-select').addEventListener('change', (e) => {
    state.pageSize = Number(e.target.value) || 50;
    state.page = 1;
    persistUi();
    renderCatalog();
  });
  $('btn-page-prev').addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      renderCatalog();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });
  $('btn-page-next').addEventListener('click', () => {
    const maxPage = Math.max(1, Math.ceil(state.filteredModels.length / state.pageSize));
    if (state.page < maxPage) {
      state.page += 1;
      renderCatalog();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  // Collections & Presets modal triggers
  $('btn-new-collection').addEventListener('click', () => openCollectionModal(null, false));
  $('btn-save-preset').addEventListener('click', openPresetModal);
  $('collection-form').addEventListener('submit', handleCollectionSubmit);
  $('preset-form').addEventListener('submit', handlePresetSubmit);

  document.querySelectorAll('#collection-color-swatches .swatch').forEach((swatch) => {
    swatch.addEventListener('click', () => {
      collectionModalColor = swatch.dataset.color;
      document.querySelectorAll('#collection-color-swatches .swatch').forEach((s) => {
        s.classList.toggle('active', s === swatch);
      });
    });
  });

  // Bulk bar & Top compare
  const openCompare = () => {
    if (state.selectedIds.size < 2 || state.selectedIds.size > 4) return;
    renderCompareModal();
    openModal('compare-modal');
  };
  $('btn-open-compare').addEventListener('click', openCompare);
  $('btn-bulk-compare').addEventListener('click', openCompare);
  $('btn-bulk-copy-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    openBulkCopyMenu(e.currentTarget);
  });
  $('btn-bulk-add-collection').addEventListener('click', () => {
    renderAssignCollectionModal();
    openModal('assign-collection-modal');
  });
  $('btn-bulk-export-csv').addEventListener('click', () => exportCsv(Array.from(state.selectedIds)));
  $('btn-bulk-clear').addEventListener('click', () => {
    state.selectedIds.clear();
    renderToolbarAndActiveBar();
    renderCatalog();
    renderBulkBar();
  });
  $('btn-compare-copy-md').addEventListener('click', () => {
    const models = Array.from(state.selectedIds).slice(0, 4).map((id) => state.modelsById.get(id)).filter(Boolean);
    copyText(buildMarkdownTable(models), 'Copied comparison Markdown table');
  });

  // Confirm modal
  $('confirm-modal-accept').addEventListener('click', () => {
    if (typeof confirmCallback === 'function') confirmCallback();
  });
  $('modal-backdrop').addEventListener('click', closeAllModals);

  // Drawer controls
  $('drawer-close-btn').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);
  $('drawer-copy-id').addEventListener('click', (e) => {
    if (state.drawerModelId) copyText(state.drawerModelId, `Copied ${state.drawerModelId}`, e.currentTarget);
  });
  $('drawer-star-btn').addEventListener('click', () => {
    if (!state.drawerModelId) return;
    const cur = getPref(state.drawerModelId).is_bookmarked;
    savePreference(state.drawerModelId, { is_bookmarked: !cur });
  });
  document.querySelectorAll('.drawer-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerTab = btn.dataset.drawerTab;
      renderDetailDrawer();
    });
  });

  // Global click delegation for dynamic items
  document.addEventListener('click', async (e) => {
    const target = e.target;

    // Close columns popover when clicking outside
    if (!target.closest('#columns-anchor')) {
      $('columns-popover').hidden = true;
      $('btn-columns-menu').setAttribute('aria-expanded', 'false');
    }
    // Close context menu when clicking outside
    if (!target.closest('#context-menu') && !target.closest('[data-open-copy-menu]') && !target.closest('#btn-bulk-copy-menu')) {
      closeContextMenu();
    }

    // Close modal button
    const closeBtn = target.closest('[data-close-modal]');
    if (closeBtn) {
      closeAllModals();
      return;
    }

    // KPI card quick filters
    const kpi = target.closest('[data-kpi-action]');
    if (kpi) {
      const act = kpi.dataset.kpiAction;
      if (act === 'all') resetAllFilters();
      else if (act === 'thinking') { state.filters.onlyThinking = !state.filters.onlyThinking; state.page = 1; updateAndRender(); }
      else if (act === 'free') { state.filters.priceTier = state.filters.priceTier === 'free' ? 'all' : 'free'; state.page = 1; updateAndRender(); }
      else if (act === 'no_train') { state.filters.noTraining = !state.filters.noTraining; state.page = 1; updateAndRender(); }
      return;
    }

    // Quick view nav
    const viewBtn = target.closest('[data-view-filter]');
    if (viewBtn) {
      state.filters.view = viewBtn.dataset.viewFilter;
      state.filters.collectionId = null;
      state.page = 1;
      toggleMobileSidebar(false);
      updateAndRender();
      return;
    }

    // Collections CRUD actions
    const selCol = target.closest('[data-select-collection]');
    if (selCol) {
      const cid = selCol.dataset.selectCollection;
      state.filters.collectionId = state.filters.collectionId === cid ? null : cid;
      state.filters.view = 'all';
      state.page = 1;
      toggleMobileSidebar(false);
      updateAndRender();
      return;
    }
    const editCol = target.closest('[data-edit-collection]');
    if (editCol) {
      const col = state.collections.find((c) => c.id === editCol.dataset.editCollection);
      if (col) openCollectionModal(col, false);
      return;
    }
    const delCol = target.closest('[data-delete-collection]');
    if (delCol) {
      deleteCollectionWithUndo(delCol.dataset.deleteCollection);
      return;
    }

    // Assign to collection modal actions
    if (target.closest('#btn-assign-create-col')) {
      openCollectionModal(null, true);
      return;
    }
    const assignBtn = target.closest('[data-assign-to-col]');
    if (assignBtn) {
      const cid = assignBtn.dataset.assignToCol;
      const ids = Array.from(state.selectedIds);
      const res = await apiFetch(`${ENDPOINTS.collections}${cid}/`, {
        method: 'PATCH',
        body: JSON.stringify({ add_model_ids: ids }),
      });
      const data = await res.json();
      if (res.ok && data.collection) {
        const idx = state.collections.findIndex((c) => c.id === cid);
        if (idx !== -1) state.collections[idx] = data.collection;
        closeAllModals();
        updateAndRender();
        showToast(`Added ${ids.length} model${ids.length === 1 ? '' : 's'} to "${data.collection.name}"`);
      } else {
        showToast(data.error || 'Could not update collection', { type: 'error' });
      }
      return;
    }

    // Presets apply / delete
    const applyPreset = target.closest('[data-apply-preset]');
    if (applyPreset) {
      const preset = state.presets.find((p) => p.id === applyPreset.dataset.applyPreset);
      if (preset && preset.state) {
        state.filters = { ...createDefaultFilters(), ...(preset.state.filters || {}) };
        state.sort = preset.state.sort || 'recommended';
        state.page = 1;
        toggleMobileSidebar(false);
        updateAndRender();
        showToast(`Applied preset "${preset.name}"`, { type: 'info', duration: 1800 });
      }
      return;
    }
    const delPreset = target.closest('[data-delete-preset]');
    if (delPreset) {
      deletePresetWithUndo(delPreset.dataset.deletePreset);
      return;
    }

    // Clear facet buttons
    const clearFacet = target.closest('[data-clear-facet]');
    if (clearFacet) {
      const facet = clearFacet.dataset.clearFacet;
      if (facet === 'thinking') state.filters.thinkingLevels = [];
      if (facet === 'input_modalities') state.filters.inputModalities = [];
      if (facet === 'output_modalities') state.filters.outputModalities = [];
      if (facet === 'capabilities') state.filters.capabilities = [];
      if (facet === 'providers') state.filters.providers = [];
      state.page = 1;
      updateAndRender();
      return;
    }

    // Facet chip toggles
    const tLvl = target.closest('[data-toggle-thinking]');
    if (tLvl) { toggleArrayItem(state.filters.thinkingLevels, tLvl.dataset.toggleThinking); state.page = 1; updateAndRender(); return; }
    const pTier = target.closest('[data-price-tier]');
    if (pTier) { state.filters.priceTier = pTier.dataset.priceTier; state.page = 1; updateAndRender(); return; }
    const inMod = target.closest('[data-toggle-in-mod]');
    if (inMod) { toggleArrayItem(state.filters.inputModalities, inMod.dataset.toggleInMod); state.page = 1; updateAndRender(); return; }
    const outMod = target.closest('[data-toggle-out-mod]');
    if (outMod) { toggleArrayItem(state.filters.outputModalities, outMod.dataset.toggleOutMod); state.page = 1; updateAndRender(); return; }
    const capBtn = target.closest('[data-toggle-cap]');
    if (capBtn) { toggleArrayItem(state.filters.capabilities, capBtn.dataset.toggleCap); state.page = 1; updateAndRender(); return; }

    // Remove active chip
    const remChip = target.closest('[data-remove-chip]');
    if (remChip) {
      const key = remChip.dataset.removeChip;
      if (key === 'collection') state.filters.collectionId = null;
      else if (key === 'view') state.filters.view = 'all';
      else if (key === 'query') state.filters.query = '';
      else if (key === 'priceTier') state.filters.priceTier = 'all';
      else if (key === 'minContext') state.filters.minContext = 0;
      else if (key === 'noTraining') state.filters.noTraining = false;
      else if (key === 'hideAliases') state.filters.hideAliases = false;
      else if (key === 'onlyRouters') state.filters.onlyRouters = false;
      else if (key === 'onlyThinking') state.filters.onlyThinking = false;
      else if (key.startsWith('thinking:')) state.filters.thinkingLevels = state.filters.thinkingLevels.filter((x) => x !== key.slice(9));
      else if (key.startsWith('inMod:')) state.filters.inputModalities = state.filters.inputModalities.filter((x) => x !== key.slice(6));
      else if (key.startsWith('outMod:')) state.filters.outputModalities = state.filters.outputModalities.filter((x) => x !== key.slice(7));
      else if (key.startsWith('cap:')) state.filters.capabilities = state.filters.capabilities.filter((x) => x !== key.slice(4));
      else if (key.startsWith('provider:')) state.filters.providers = state.filters.providers.filter((x) => x !== key.slice(9));
      state.page = 1;
      updateAndRender();
      return;
    }

    // Sort header click
    const sortBtn = target.closest('[data-sort-by]');
    if (sortBtn) {
      state.sort = sortBtn.dataset.sortBy;
      state.page = 1;
      updateAndRender();
      return;
    }

    // Copy ID inline button
    const copyIdBtn = target.closest('[data-copy-id]');
    if (copyIdBtn) {
      e.stopPropagation();
      const mid = copyIdBtn.dataset.copyId;
      copyText(mid, `Copied ${mid}`, copyIdBtn);
      return;
    }

    // Copy raw snippet / JSON inside drawer
    const copyRawBtn = target.closest('[data-copy-raw]');
    if (copyRawBtn) {
      copyText(copyRawBtn.dataset.copyRaw, 'Copied to clipboard');
      return;
    }

    // Open per-model copy menu
    const copyMenuBtn = target.closest('[data-open-copy-menu]');
    if (copyMenuBtn) {
      e.stopPropagation();
      openModelCopyMenu(copyMenuBtn.dataset.openCopyMenu, copyMenuBtn);
      return;
    }

    // Toggle bookmark star
    const starBtn = target.closest('[data-toggle-star]');
    if (starBtn) {
      e.stopPropagation();
      const mid = starBtn.dataset.toggleStar;
      const cur = getPref(mid).is_bookmarked;
      savePreference(mid, { is_bookmarked: !cur });
      return;
    }

    // Open detail drawer
    const detailBtn = target.closest('[data-open-detail]');
    if (detailBtn) {
      openDrawer(detailBtn.dataset.openDetail, 'overview');
      return;
    }

    // Drawer variant switch
    const variantBtn = target.closest('[data-select-variant]');
    if (variantBtn) {
      state.drawerSelectedVariant = variantBtn.dataset.selectVariant;
      renderDetailDrawer();
      return;
    }

    // Drawer workspace actions
    if (target.closest('#btn-save-notes') && state.drawerModelId) {
      const notes = $('drawer-notes-input').value;
      const res = await savePreference(state.drawerModelId, { notes });
      if (res !== null) {
        $('notes-save-hint').textContent = 'Saved just now';
        showToast('Saved personal note');
      }
      return;
    }
    if (target.closest('#btn-clear-notes') && state.drawerModelId) {
      const mid = state.drawerModelId;
      const prevNotes = getPref(mid).notes;
      await savePreference(mid, { notes: '' });
      showToast('Cleared personal note', {
        type: 'info',
        actionLabel: 'Undo',
        duration: 5000,
        onAction: () => savePreference(mid, { notes: prevNotes }),
      });
      return;
    }
    const remTag = target.closest('[data-remove-tag]');
    if (remTag && state.drawerModelId) {
      const tag = remTag.dataset.removeTag;
      const nextTags = (getPref(state.drawerModelId).tags || []).filter((t) => t !== tag);
      savePreference(state.drawerModelId, { tags: nextTags });
      return;
    }
    if (target.closest('#btn-drawer-new-col')) {
      openCollectionModal(null, false);
      return;
    }
  });

  // Delegated change events (checkboxes & cost inputs)
  document.addEventListener('change', async (e) => {
    const target = e.target;

    if (target.id === 'check-all-page') {
      const startIdx = (state.page - 1) * state.pageSize;
      const pageModels = state.filteredModels.slice(startIdx, startIdx + state.pageSize);
      if (target.checked) pageModels.forEach((m) => state.selectedIds.add(m.id));
      else pageModels.forEach((m) => state.selectedIds.delete(m.id));
      renderToolbarAndActiveBar();
      renderCatalog();
      renderBulkBar();
      return;
    }

    const selModel = target.dataset.selectModel;
    if (selModel) {
      if (target.checked) state.selectedIds.add(selModel);
      else state.selectedIds.delete(selModel);
      renderToolbarAndActiveBar();
      renderBulkBar();
      // Update highlight class without full rerender
      const row = target.closest('tr, article');
      if (row) row.classList.toggle('selected', target.checked);
      return;
    }

    const provToggle = target.dataset.toggleProvider;
    if (provToggle) {
      toggleArrayItem(state.filters.providers, provToggle);
      state.page = 1;
      updateAndRender();
      return;
    }

    const drawerColId = target.dataset.drawerToggleCol;
    if (drawerColId && state.drawerModelId) {
      const body = target.checked
        ? { add_model_ids: [state.drawerModelId] }
        : { remove_model_id: state.drawerModelId };
      const res = await apiFetch(`${ENDPOINTS.collections}${drawerColId}/`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok && data.collection) {
        const idx = state.collections.findIndex((c) => c.id === drawerColId);
        if (idx !== -1) state.collections[idx] = data.collection;
        renderSidebar();
        renderDetailDrawer();
        showToast(target.checked ? `Added to "${data.collection.name}"` : `Removed from "${data.collection.name}"`);
      }
      return;
    }
  });

  // Delegated input events for drawer cost calculator
  document.addEventListener('input', (e) => {
    const field = e.target.dataset.costField;
    if (!field || !state.drawerModelId) return;
    const rawVal = Number(e.target.value);
    if (!Number.isFinite(rawVal) || rawVal < 0) return;
    if (field === 'cacheRatioPct') {
      state.costParams.cacheRatio = Math.min(100, rawVal) / 100;
    } else if (field === 'requests') {
      state.costParams.requests = Math.max(1, Math.round(rawVal));
    } else {
      state.costParams[field] = Math.round(rawVal);
    }
    const model = state.modelsById.get(state.drawerModelId);
    const totalEl = $('drawer-calc-total');
    if (model && totalEl) {
      const est = estimateCost(model, state.costParams);
      totalEl.textContent = est.dynamic ? 'Dynamic (routed)' : formatUsd(est.total);
    }
  });

  // Delegated form submit for adding tags inside drawer
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'drawer-tag-form' || !state.drawerModelId) return;
    e.preventDefault();
    const input = $('drawer-tag-input');
    const errEl = $('drawer-tag-error');
    const tag = input.value.trim();
    if (!tag) {
      errEl.textContent = 'Enter a tag name.';
      errEl.hidden = false;
      return;
    }
    const curTags = getPref(state.drawerModelId).tags || [];
    if (curTags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      errEl.textContent = 'That tag is already added.';
      errEl.hidden = false;
      return;
    }
    if (curTags.length >= 20) {
      errEl.textContent = 'Maximum 20 tags per model.';
      errEl.hidden = false;
      return;
    }
    errEl.hidden = true;
    input.value = '';
    await savePreference(state.drawerModelId, { tags: [...curTags, tag] });
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('global-search').focus();
      $('global-search').select();
      return;
    }

    if (e.key === '/' && !typing) {
      e.preventDefault();
      $('global-search').focus();
      return;
    }

    if (e.key === 'Escape') {
      if (!$('context-menu').hidden) { closeContextMenu(); return; }
      if (!$('columns-popover').hidden) { $('columns-popover').hidden = true; return; }
      if (!$('modal-backdrop').hidden) { closeAllModals(); return; }
      if (!$('detail-drawer').hidden) { closeDrawer(); return; }
      if ($('filter-sidebar').classList.contains('open')) { toggleMobileSidebar(false); }
    }
  });
}

/* ===========================
   Bootstrap
   =========================== */

hydrateIcons();
renderThemeIcon();
bindEvents();
loadCatalog(false);
