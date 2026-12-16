(() => {
  'use strict';

  const dataEl = document.getElementById('models-catalog-data');
  const initialFiltersEl = document.getElementById('initial-filters-data');
  if (!dataEl) return;

  let allModels = JSON.parse(dataEl.textContent || '[]');
  const initialFilters = initialFiltersEl ? JSON.parse(initialFiltersEl.textContent || '{}') : {};

  const els = {
    form: document.getElementById('filters-form'),
    q: document.getElementById('filter-q'),
    provider: document.getElementById('filter-provider'),
    pricing: document.getElementById('filter-pricing'),
    thinking: document.getElementById('filter-thinking'),
    level: document.getElementById('filter-level'),
    modality: document.getElementById('filter-modality'),
    capability: document.getElementById('filter-capability'),
    privacy: document.getElementById('filter-privacy'),
    minCtx: document.getElementById('filter-min-ctx'),
    sort: document.getElementById('filter-sort'),
    dir: document.getElementById('filter-dir'),
    viewInput: document.getElementById('filter-view'),
    viewTableBtn: document.getElementById('view-table-btn'),
    viewCardsBtn: document.getElementById('view-cards-btn'),
    resetBtn: document.getElementById('reset-filters-btn'),
    emptyResetBtn: document.getElementById('empty-reset-btn'),
    pillsRow: document.getElementById('thinking-pills-row'),
    tableView: document.getElementById('table-view'),
    cardsView: document.getElementById('cards-view'),
    emptyState: document.getElementById('empty-state'),
    tbody: document.getElementById('models-tbody'),
    visibleCount: document.getElementById('visible-count'),
    totalCount: document.getElementById('total-count'),
    fetchedAtLabel: document.getElementById('fetched-at-label'),
    statusBadge: document.getElementById('status-badge'),
    alertBanner: document.getElementById('alert-banner'),
    alertBannerText: document.getElementById('alert-banner-text'),
    refreshBtn: document.getElementById('refresh-catalog-btn'),
    retryBtn: document.getElementById('retry-fetch-btn'),
    themeBtn: document.getElementById('theme-toggle-btn'),
    exportCsvLink: document.getElementById('export-csv-link'),
    exportJsonLink: document.getElementById('export-json-link'),
    selectAllVisible: document.getElementById('select-all-visible'),
    selectedCount: document.getElementById('selected-count'),
    compareSelectedBtn: document.getElementById('compare-selected-btn'),
    copySelectedIdsBtn: document.getElementById('copy-selected-ids-btn'),
    clearSelectionBtn: document.getElementById('clear-selection-btn'),
    detailDialog: document.getElementById('model-detail-dialog'),
    detailTitle: document.getElementById('detail-dialog-title'),
    detailId: document.getElementById('detail-dialog-id'),
    detailCopyId: document.getElementById('detail-dialog-copy-id'),
    detailBody: document.getElementById('detail-dialog-body'),
    compareDialog: document.getElementById('compare-dialog'),
    compareBody: document.getElementById('compare-dialog-body'),
    kpiTotal: document.getElementById('kpi-total'),
    kpiProviders: document.getElementById('kpi-providers'),
    kpiFree: document.getElementById('kpi-free'),
    kpiReasoning: document.getElementById('kpi-reasoning'),
    kpiMultimodal: document.getElementById('kpi-multimodal'),
    kpiTools: document.getElementById('kpi-tools'),
    kpiNoTrain: document.getElementById('kpi-no-train'),
  };

  const selectedIds = new Set();
  let currentFiltered = [];

  const ESC_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  function esc(val) {
    return String(val ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  function copyIconSvg() {
    return (
      '<svg class="icon-copy" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
      '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>' +
      '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>' +
      '</svg>' +
      '<svg class="icon-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">' +
      '<polyline points="20 6 9 17 4 12"/>' +
      '</svg>'
    );
  }

  function renderCopyControl(text, ariaLabel) {
    return (
      `<span class="copy">` +
      `<button type="button" class="copy-button" data-copy="${esc(text)}" aria-label="${esc(ariaLabel)}">${copyIconSvg()}</button>` +
      `<span class="tip" role="status" aria-live="polite">Copied!</span>` +
      `</span>`
    );
  }

  async function writeClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (!ok) throw new Error('Copy command rejected');
  }

  function triggerCopyFeedback(btn, ok) {
    const tip = btn.nextElementSibling;
    clearTimeout(btn._copyTimer);
    btn.removeAttribute('data-copied');
    btn.removeAttribute('data-failed');
    if (ok) {
      btn.setAttribute('data-copied', '');
      if (tip) tip.textContent = 'Copied!';
    } else {
      btn.setAttribute('data-failed', '');
      if (tip) tip.textContent = 'Failed';
    }
    btn._copyTimer = setTimeout(() => {
      btn.removeAttribute('data-copied');
      btn.removeAttribute('data-failed');
    }, 1600);
  }

  document.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('.copy-button[data-copy]');
    if (copyBtn) {
      const value = copyBtn.getAttribute('data-copy') || '';
      try {
        await writeClipboard(value);
        triggerCopyFeedback(copyBtn, true);
      } catch {
        triggerCopyFeedback(copyBtn, false);
      }
      return;
    }

    const detailTrigger = e.target.closest('[data-detail-id]');
    if (detailTrigger) {
      const id = detailTrigger.getAttribute('data-detail-id');
      if (id) openDetailDialog(id);
      return;
    }

    const closeBtn = e.target.closest('[data-close-dialog]');
    if (closeBtn) {
      const dialog = document.getElementById(closeBtn.getAttribute('data-close-dialog'));
      if (dialog && typeof dialog.close === 'function') dialog.close();
    }
  });

  [els.detailDialog, els.compareDialog].forEach((dialog) => {
    if (!dialog) return;
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  });

  if (els.themeBtn) {
    els.themeBtn.addEventListener('click', () => {
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (!meta) return;
      const current = meta.getAttribute('content') || 'light dark';
      const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = current === 'dark' || (current === 'light dark' && systemDark);
      const next = isDark ? 'light' : 'dark';
      meta.setAttribute('content', next);
      try {
        localStorage.setItem('kilo-dashboard-theme', next);
      } catch {}
    });
  }

  function getFilters() {
    return {
      q: (els.q?.value || '').trim(),
      provider: (els.provider?.value || '').trim(),
      pricing: (els.pricing?.value || '').trim(),
      thinking: (els.thinking?.value || '').trim(),
      level: (els.level?.value || '').trim(),
      modality: (els.modality?.value || '').trim(),
      capability: (els.capability?.value || '').trim(),
      privacy: (els.privacy?.value || '').trim(),
      min_ctx: (els.minCtx?.value || '').trim(),
      sort: (els.sort?.value || 'featured').trim(),
      dir: (els.dir?.value || 'asc').trim(),
      view: (els.viewInput?.value || 'table').trim(),
    };
  }

  function filterAndSort(models, f) {
    const q = f.q.toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const provider = f.provider.toLowerCase();
    const pricing = f.pricing.toLowerCase();
    const thinking = f.thinking.toLowerCase();
    const level = f.level.toLowerCase();
    const modality = f.modality.toLowerCase();
    const capability = f.capability.toLowerCase();
    const privacy = f.privacy.toLowerCase();
    const minCtx = Number.parseInt(f.min_ctx, 10) || 0;

    let out = models.filter((m) => {
      if (terms.length) {
        const haystack = [
          m.id,
          m.name,
          m.provider,
          m.description_plain,
          ...(m.inference_provider_ids || []),
          ...(m.supported_parameters || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!terms.every((t) => haystack.includes(t))) return false;
      }

      if (provider && (m.provider || '').toLowerCase() !== provider) return false;

      if (pricing === 'free' && !m.is_free) return false;
      else if (pricing === 'paid' && (m.is_free || m.pricing?.is_dynamic)) return false;
      else if (pricing === 'dynamic' && !m.pricing?.is_dynamic) return false;
      else if (pricing === 'under1') {
        const p = m.pricing?.prompt_per_m;
        if (p == null || p > 1.0 || m.pricing?.is_dynamic) return false;
      } else if (pricing === 'under5') {
        const p = m.pricing?.prompt_per_m;
        if (p == null || p > 5.0 || m.pricing?.is_dynamic) return false;
      }

      if (thinking === 'yes' && !m.thinking?.supports_reasoning) return false;
      else if (thinking === 'no' && m.thinking?.supports_reasoning) return false;

      if (level && !(m.thinking?.levels || []).includes(level)) return false;

      if (modality) {
        const ins = m.architecture?.input_modalities || [];
        const outs = m.architecture?.output_modalities || [];
        if (!ins.includes(modality) && !outs.includes(modality)) return false;
      }

      if (capability) {
        const caps = m.capabilities || {};
        if (capability === 'tools' && !caps.tools) return false;
        else if (capability === 'structured_outputs' && !caps.structured_outputs) return false;
        else if (capability === 'web_search' && !caps.web_search) return false;
        else if (capability === 'logprobs' && !caps.logprobs) return false;
      }

      if (privacy === 'no_train' && m.may_train_on_prompts) return false;
      else if (privacy === 'moderated' && !m.is_moderated) return false;

      if (minCtx > 0 && (m.context_length || 0) < minCtx) return false;

      return true;
    });

    const sortBy = (f.sort || 'featured').toLowerCase();
    const desc = (f.dir || 'asc').toLowerCase() === 'desc';
    const mult = desc ? -1 : 1;

    if (sortBy === 'name') {
      out.sort((a, b) => mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    } else if (sortBy === 'id') {
      out.sort((a, b) => mult * a.id.toLowerCase().localeCompare(b.id.toLowerCase()));
    } else if (sortBy === 'prompt_price') {
      out.sort((a, b) => {
        const ap = a.pricing?.prompt_per_m;
        const bp = b.pricing?.prompt_per_m;
        const aMissing = ap == null ? 1 : 0;
        const bMissing = bp == null ? 1 : 0;
        if (aMissing !== bMissing) return mult * (aMissing - bMissing);
        if ((ap ?? Infinity) !== (bp ?? Infinity)) return mult * ((ap ?? Infinity) - (bp ?? Infinity));
        return mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    } else if (sortBy === 'completion_price') {
      out.sort((a, b) => {
        const ac = a.pricing?.completion_per_m;
        const bc = b.pricing?.completion_per_m;
        const aMissing = ac == null ? 1 : 0;
        const bMissing = bc == null ? 1 : 0;
        if (aMissing !== bMissing) return mult * (aMissing - bMissing);
        if ((ac ?? Infinity) !== (bc ?? Infinity)) return mult * ((ac ?? Infinity) - (bc ?? Infinity));
        return mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    } else if (sortBy === 'context') {
      out.sort((a, b) => {
        if (a.context_length !== b.context_length) return mult * (a.context_length - b.context_length);
        return mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    } else if (sortBy === 'thinking') {
      out.sort((a, b) => {
        const as = a.thinking?.max_level_score ?? -1;
        const bs = b.thinking?.max_level_score ?? -1;
        if (as !== bs) return mult * (as - bs);
        const al = (a.thinking?.levels || []).length;
        const bl = (b.thinking?.levels || []).length;
        if (al !== bl) return mult * (al - bl);
        return mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    } else if (sortBy === 'bench') {
      const withBench = out.filter((m) => m.terminal_bench != null);
      const withoutBench = out.filter((m) => m.terminal_bench == null);
      withBench.sort((a, b) => {
        const as = a.terminal_bench.score;
        const bs = b.terminal_bench.score;
        if (as !== bs) return mult * (as - bs);
        return mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
      out = [...withBench, ...withoutBench];
    } else if (sortBy === 'created') {
      out.sort((a, b) => {
        if (a.created !== b.created) return mult * (a.created - b.created);
        return mult * a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    } else if (desc) {
      out.reverse();
    }

    return out;
  }

  function renderBadges(m) {
    const parts = [`<span class="badge">${esc(m.provider)}</span>`];
    if (m.is_free) parts.push('<span class="badge badge-free">Free</span>');
    else if (m.pricing?.is_dynamic) parts.push('<span class="badge badge-dynamic">Dynamic</span>');
    if (m.thinking?.supports_reasoning) parts.push('<span class="badge badge-thinking">Thinking</span>');
    if (!m.may_train_on_prompts) parts.push('<span class="badge badge-privacy">No Train</span>');
    if (m.is_auto_router) parts.push('<span class="badge">Router</span>');
    return parts.join('');
  }

  function renderRow(m) {
    const checked = selectedIds.has(m.id) ? 'checked' : '';
    const cacheRead = m.pricing?.cache_read_display
      ? `<span class="price-sub">Cache read: ${esc(m.pricing.cache_read_display)}</span>`
      : '';
    const reasoningCost = m.pricing?.reasoning_display
      ? `<span class="price-sub">Reasoning: ${esc(m.pricing.reasoning_display)}</span>`
      : '';
    const levels = m.thinking?.levels || [];
    const thinkingHtml = levels.length
      ? `<div class="level-chips">${levels.map((lv) => `<span class="level-chip" data-level="${esc(lv)}">${esc(lv)}</span>`).join('')}</div>`
      : '<span class="price-sub">Standard</span>';
    const mods = (m.architecture?.input_modalities || []).map((mod) => `<span class="badge">${esc(mod)}</span>`);
    if (m.capabilities?.tools) mods.push('<span class="badge">tools</span>');
    if (m.capabilities?.structured_outputs) mods.push('<span class="badge">json</span>');
    const benchBadge = m.terminal_bench
      ? `<span class="badge badge-privacy num" title="Terminal-Bench score">${esc(m.terminal_bench.score)}%</span>`
      : '';

    return (
      `<tr data-model-id="${esc(m.id)}">` +
      `<td class="col-select"><input type="checkbox" class="row-select-cb" value="${esc(m.id)}" aria-label="Select ${esc(m.name)}" ${checked}></td>` +
      `<th scope="row"><div class="model-cell">` +
      `<div class="model-title-line"><button type="button" class="model-name-btn" data-detail-id="${esc(m.id)}">${esc(m.name)}</button></div>` +
      `<div class="model-id-line"><code class="model-id-code">${esc(m.id)}</code>${renderCopyControl(m.id, `Copy model ID ${m.id}`)}</div>` +
      `<div class="badge-row">${renderBadges(m)}</div>` +
      `</div></th>` +
      `<td><div class="price-cell num"><span class="price-main">${esc(m.pricing?.prompt_display)} / ${esc(m.pricing?.completion_display)}</span>${cacheRead}${reasoningCost}</div></td>` +
      `<td><div class="thinking-cell">${thinkingHtml}</div></td>` +
      `<td class="context-cell num"><div class="price-cell"><span class="price-main">${esc(m.context_formatted)} ctx</span><span class="price-sub">Max out: ${esc(m.max_completion_formatted)}</span></div></td>` +
      `<td><div class="modality-list">${mods.join('')}</div></td>` +
      `<td><div class="row-actions">${benchBadge}<button type="button" class="btn btn-sm" data-detail-id="${esc(m.id)}">Details</button></div></td>` +
      `</tr>`
    );
  }

  function renderCard(m) {
    const checked = selectedIds.has(m.id) ? 'checked' : '';
    const benchVal = m.terminal_bench ? `${esc(m.terminal_bench.score)}%` : '&mdash;';
    const cardBadges = [];
    if (m.is_free) cardBadges.push('<span class="badge badge-free">Free</span>');
    if (m.thinking?.supports_reasoning) cardBadges.push('<span class="badge badge-thinking">Thinking</span>');
    if (!m.may_train_on_prompts) cardBadges.push('<span class="badge badge-privacy">No Train</span>');

    return (
      `<article class="model-card" data-model-id="${esc(m.id)}">` +
      `<div class="card-header"><div class="model-cell">` +
      `<div class="model-title-line"><button type="button" class="model-name-btn" data-detail-id="${esc(m.id)}">${esc(m.name)}</button></div>` +
      `<div class="model-id-line"><code class="model-id-code">${esc(m.id)}</code>${renderCopyControl(m.id, `Copy model ID ${m.id}`)}</div>` +
      `</div><input type="checkbox" class="row-select-cb" value="${esc(m.id)}" aria-label="Select ${esc(m.name)}" ${checked}></div>` +
      `<p class="card-desc">${esc(m.description_plain || 'No description provided.')}</p>` +
      `<div class="card-metrics num">` +
      `<div><div class="card-metric-label">Prompt / Comp</div><div class="card-metric-val">${esc(m.pricing?.prompt_display)} / ${esc(m.pricing?.completion_display)}</div></div>` +
      `<div><div class="card-metric-label">Context / Out</div><div class="card-metric-val">${esc(m.context_formatted)} / ${esc(m.max_completion_formatted)}</div></div>` +
      `<div><div class="card-metric-label">Thinking</div><div class="card-metric-val">${esc(m.thinking?.display || 'Standard')}</div></div>` +
      `<div><div class="card-metric-label">Bench</div><div class="card-metric-val">${benchVal}</div></div>` +
      `</div>` +
      `<div class="card-footer"><div class="badge-row">${cardBadges.join('')}</div>` +
      `<button type="button" class="btn btn-sm" data-detail-id="${esc(m.id)}">Details</button></div>` +
      `</article>`
    );
  }

  function syncUrlAndExports(f) {
    const params = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => {
      if (!v) return;
      if (k === 'sort' && v === 'featured') return;
      if (k === 'dir' && v === 'asc') return;
      if (k === 'view' && v === 'table') return;
      params.set(k, v);
    });
    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);

    const exportParams = new URLSearchParams(params);
    exportParams.delete('view');
    if (els.exportCsvLink) {
      const csvParams = new URLSearchParams(exportParams);
      csvParams.set('format', 'csv');
      els.exportCsvLink.href = `${els.exportCsvLink.dataset.baseUrl}?${csvParams.toString()}`;
    }
    if (els.exportJsonLink) {
      const jsonParams = new URLSearchParams(exportParams);
      jsonParams.set('format', 'json');
      els.exportJsonLink.href = `${els.exportJsonLink.dataset.baseUrl}?${jsonParams.toString()}`;
    }
  }

  function updateSortHeaders(sortBy, sortDir) {
    document.querySelectorAll('th[data-sort-col]').forEach((th) => {
      const col = th.getAttribute('data-sort-col');
      if (col === sortBy) {
        th.setAttribute('aria-sort', sortDir === 'desc' ? 'descending' : 'ascending');
      } else {
        th.removeAttribute('aria-sort');
      }
    });
  }

  function updateSelectionUi() {
    const count = selectedIds.size;
    if (els.selectedCount) els.selectedCount.textContent = String(count);
    if (els.compareSelectedBtn) els.compareSelectedBtn.disabled = count < 2;
    if (els.copySelectedIdsBtn) els.copySelectedIdsBtn.disabled = count === 0;
    if (els.clearSelectionBtn) els.clearSelectionBtn.hidden = count === 0;

    if (els.selectAllVisible) {
      const visibleIds = currentFiltered.map((m) => m.id);
      const selectedVisible = visibleIds.filter((id) => selectedIds.has(id)).length;
      els.selectAllVisible.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
      els.selectAllVisible.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
    }

    document.querySelectorAll('.row-select-cb').forEach((cb) => {
      cb.checked = selectedIds.has(cb.value);
    });
  }

  function render() {
    const f = getFilters();
    currentFiltered = filterAndSort(allModels, f);

    if (els.visibleCount) els.visibleCount.textContent = String(currentFiltered.length);
    if (els.totalCount) els.totalCount.textContent = String(allModels.length);

    if (els.tbody) els.tbody.innerHTML = currentFiltered.map(renderRow).join('');
    if (els.cardsView) els.cardsView.innerHTML = currentFiltered.map(renderCard).join('');

    const isCards = f.view === 'cards';
    const isEmpty = currentFiltered.length === 0;
    if (els.tableView) els.tableView.hidden = isCards || isEmpty;
    if (els.cardsView) els.cardsView.hidden = !isCards || isEmpty;
    if (els.emptyState) els.emptyState.hidden = !isEmpty;

    if (els.viewTableBtn) els.viewTableBtn.setAttribute('aria-pressed', String(!isCards));
    if (els.viewCardsBtn) els.viewCardsBtn.setAttribute('aria-pressed', String(isCards));

    updateSortHeaders(f.sort, f.dir);
    syncUrlAndExports(f);
    updateSelectionUi();
  }

  function resetFilters() {
    if (els.q) els.q.value = '';
    if (els.provider) els.provider.value = '';
    if (els.pricing) els.pricing.value = '';
    if (els.thinking) els.thinking.value = '';
    if (els.level) els.level.value = '';
    if (els.modality) els.modality.value = '';
    if (els.capability) els.capability.value = '';
    if (els.privacy) els.privacy.value = '';
    if (els.minCtx) els.minCtx.value = '';
    if (els.sort) els.sort.value = 'featured';
    if (els.dir) els.dir.value = 'asc';
    document.querySelectorAll('#thinking-pills-row .pill-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.level === ''));
    });
    render();
  }

  function openDetailDialog(modelId) {
    const m = allModels.find((item) => item.id === modelId);
    if (!m || !els.detailDialog) return;

    els.detailTitle.textContent = m.name;
    els.detailId.textContent = m.id;
    if (els.detailCopyId) els.detailCopyId.setAttribute('data-copy', m.id);

    const snippets = {
      opencode: JSON.stringify(
        {
          provider: {
            kilo: {
              models: {
                [m.id]: {
                  name: m.name,
                  ...(m.thinking?.variants && Object.keys(m.thinking.variants).length
                    ? { variants: m.thinking.variants }
                    : {}),
                },
              },
            },
          },
        },
        null,
        2,
      ),
      curl:
        `curl https://ai-gateway.kilo.ai/api/v1/chat/completions \\\n` +
        `  -H "Authorization: Bearer $KILO_API_KEY" \\\n` +
        `  -H "Content-Type: application/json" \\\n` +
        `  -d '${JSON.stringify({
          model: m.id,
          messages: [{ role: 'user', content: 'Hello' }],
        })}'`,
      python:
        `import httpx\n\n` +
        `resp = httpx.post(\n` +
        `    "https://ai-gateway.kilo.ai/api/v1/chat/completions",\n` +
        `    headers={"Authorization": f"Bearer {api_key}"},\n` +
        `    json={"model": "${m.id}", "messages": [{"role": "user", "content": "Hello"}]},\n` +
        `)\nprint(resp.json())`,
      raw: JSON.stringify(m.raw || m, null, 2),
    };

    const routedHtml = m.routed_models?.length
      ? `<div><h3 class="dialog-section-title">Auto-Routed Models (${m.routed_models.length})</h3><div class="badge-row">${m.routed_models.map((id) => `<span class="badge mono">${esc(id)}</span>`).join('')}</div></div>`
      : '';

    const paramsHtml = m.supported_parameters?.length
      ? `<div><h3 class="dialog-section-title">Supported Parameters</h3><div class="badge-row">${m.supported_parameters.map((p) => `<span class="badge mono">${esc(p)}</span>`).join('')}</div></div>`
      : '';

    els.detailBody.innerHTML =
      `<p style="margin:0;color:var(--text-secondary)">${esc(m.description_plain || 'No description provided.')}</p>` +
      `<div class="detail-grid num">` +
      `<div class="detail-stat"><div class="card-metric-label">Prompt / Completion</div><div class="card-metric-val">${esc(m.pricing?.prompt_display)} / ${esc(m.pricing?.completion_display)}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Cache Read / Reasoning</div><div class="card-metric-val">${esc(m.pricing?.cache_read_display || '—')} / ${esc(m.pricing?.reasoning_display || '—')}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Context / Max Output</div><div class="card-metric-val">${esc(m.context_formatted)} / ${esc(m.max_completion_formatted)}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Thinking Levels</div><div class="card-metric-val">${esc(m.thinking?.display || 'Standard')}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Input Modalities</div><div class="card-metric-val">${esc((m.architecture?.input_modalities || []).join(', '))}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Output Modalities</div><div class="card-metric-val">${esc((m.architecture?.output_modalities || []).join(', '))}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Privacy &amp; Moderation</div><div class="card-metric-val">${m.may_train_on_prompts ? 'May train' : 'No training'}${m.is_moderated ? ' · Moderated' : ''}</div></div>` +
      `<div class="detail-stat"><div class="card-metric-label">Terminal-Bench / Created</div><div class="card-metric-val">${m.terminal_bench ? `${esc(m.terminal_bench.score)}%` : '—'} · ${esc(m.created_iso || '—')}</div></div>` +
      `</div>` +
      paramsHtml +
      routedHtml +
      `<div>` +
      `<h3 class="dialog-section-title">Integration Snippets</h3>` +
      `<div class="tab-strip" role="tablist">` +
      `<button type="button" class="btn btn-sm" data-snippet-tab="opencode" aria-pressed="true">OpenCode Config</button>` +
      `<button type="button" class="btn btn-sm" data-snippet-tab="curl" aria-pressed="false">cURL</button>` +
      `<button type="button" class="btn btn-sm" data-snippet-tab="python" aria-pressed="false">Python</button>` +
      `<button type="button" class="btn btn-sm" data-snippet-tab="raw" aria-pressed="false">Raw JSON</button>` +
      `</div>` +
      `<div class="code-block-wrap">` +
      renderCopyControl(snippets.opencode, 'Copy snippet') +
      `<pre><code id="detail-snippet-code">${esc(snippets.opencode)}</code></pre>` +
      `</div>` +
      `</div>`;

    els.detailBody.querySelectorAll('[data-snippet-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const key = tabBtn.getAttribute('data-snippet-tab');
        const text = snippets[key] || '';
        els.detailBody.querySelectorAll('[data-snippet-tab]').forEach((b) => {
          b.setAttribute('aria-pressed', String(b === tabBtn));
        });
        const codeEl = document.getElementById('detail-snippet-code');
        const copyBtn = els.detailBody.querySelector('.code-block-wrap .copy-button');
        if (codeEl) codeEl.textContent = text;
        if (copyBtn) copyBtn.setAttribute('data-copy', text);
      });
    });

    els.detailDialog.showModal();
  }

  function openCompareDialog() {
    const models = allModels.filter((m) => selectedIds.has(m.id));
    if (models.length < 2 || !els.compareDialog) return;

    const rows = [
      ['Model ID', (m) => `<code class="mono">${esc(m.id)}</code>`],
      ['Provider', (m) => esc(m.provider)],
      ['Prompt / 1M', (m) => esc(m.pricing?.prompt_display)],
      ['Completion / 1M', (m) => esc(m.pricing?.completion_display)],
      ['Context Length', (m) => esc(m.context_formatted)],
      ['Max Output', (m) => esc(m.max_completion_formatted)],
      ['Thinking', (m) => esc(m.thinking?.display || 'Standard')],
      ['Input Modalities', (m) => esc((m.architecture?.input_modalities || []).join(', '))],
      ['Capabilities', (m) => {
        const caps = [];
        if (m.capabilities?.tools) caps.push('tools');
        if (m.capabilities?.structured_outputs) caps.push('json');
        if (m.capabilities?.web_search) caps.push('web_search');
        if (m.capabilities?.logprobs) caps.push('logprobs');
        return esc(caps.join(', ') || '—');
      }],
      ['Terminal-Bench', (m) => (m.terminal_bench ? `${esc(m.terminal_bench.score)}%` : '—')],
      ['Prompt Training', (m) => (m.may_train_on_prompts ? 'May train' : 'No training')],
    ];

    els.compareBody.innerHTML =
      `<div class="compare-table-wrap"><table class="compare-table"><thead><tr><th>Attribute</th>` +
      models.map((m) => `<th>${esc(m.name)}</th>`).join('') +
      `</tr></thead><tbody>` +
      rows
        .map(
          ([label, fn]) =>
            `<tr><th>${esc(label)}</th>${models.map((m) => `<td class="num">${fn(m)}</td>`).join('')}</tr>`,
        )
        .join('') +
      `</tbody></table></div>`;

    els.compareDialog.showModal();
  }

  function updateFacetsUi(facets) {
    if (!facets) return;
    if (els.kpiTotal) els.kpiTotal.textContent = String(facets.total_count ?? 0);
    if (els.kpiProviders) els.kpiProviders.textContent = `${(facets.providers || []).length} providers`;
    if (els.kpiFree) els.kpiFree.textContent = String(facets.free_count ?? 0);
    if (els.kpiReasoning) els.kpiReasoning.textContent = String(facets.reasoning_count ?? 0);
    if (els.kpiMultimodal) els.kpiMultimodal.textContent = String(facets.multimodal_count ?? 0);
    if (els.kpiTools) els.kpiTools.textContent = String(facets.tools_count ?? 0);
    if (els.kpiNoTrain) els.kpiNoTrain.textContent = String(facets.no_train_count ?? 0);

    if (els.provider && facets.providers) {
      const cur = els.provider.value;
      els.provider.innerHTML =
        `<option value="">All providers (${facets.providers.length})</option>` +
        facets.providers.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${p.count})</option>`).join('');
      els.provider.value = cur;
    }

    if (els.modality && facets.input_modalities) {
      const cur = els.modality.value;
      els.modality.innerHTML =
        `<option value="">All modalities</option>` +
        facets.input_modalities.map((m) => `<option value="${esc(m.name)}">${esc(m.name)} (${m.count})</option>`).join('');
      els.modality.value = cur;
    }

    if (els.pillsRow && facets.thinking_levels) {
      const cur = els.level?.value || '';
      els.pillsRow.innerHTML =
        `<span class="pills-label">Thinking level:</span>` +
        `<button type="button" class="pill-btn" data-level="" aria-pressed="${cur === ''}">All</button>` +
        facets.thinking_levels
          .map(
            (lv) =>
              `<button type="button" class="pill-btn" data-level="${esc(lv.name)}" aria-pressed="${cur === lv.name}">${esc(lv.label)} (${lv.count})</button>`,
          )
          .join('');
    }
  }

  async function refreshCatalog() {
    if (!els.refreshBtn) return;
    const url = els.refreshBtn.dataset.refreshUrl;
    const csrfInput = document.querySelector('input[name="csrfmiddlewaretoken"]');
    const csrfToken = csrfInput ? csrfInput.value : '';

    els.refreshBtn.setAttribute('data-loading', 'true');
    els.refreshBtn.disabled = true;

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'X-CSRFToken': csrfToken,
          Accept: 'application/json',
        },
        credentials: 'same-origin',
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const payload = await resp.json();

      if (Array.isArray(payload.models)) {
        allModels = payload.models;
      }
      if (payload.facets) {
        updateFacetsUi(payload.facets);
      }
      if (els.statusBadge) {
        els.statusBadge.setAttribute('data-status', payload.status || 'live');
        els.statusBadge.textContent =
          payload.status === 'live' ? 'Live' : payload.status === 'stale' ? 'Cached (Stale)' : 'Offline';
      }
      if (els.fetchedAtLabel && payload.fetched_at) {
        els.fetchedAtLabel.textContent = `Updated ${payload.fetched_at.slice(0, 19)}Z`;
      }
      if (els.alertBanner) {
        if (payload.error) {
          els.alertBanner.hidden = false;
          els.alertBanner.setAttribute('data-kind', payload.status === 'error' ? 'error' : 'warn');
          if (els.alertBannerText) els.alertBannerText.textContent = payload.error;
        } else {
          els.alertBanner.hidden = true;
        }
      }
      render();
    } catch (err) {
      if (els.alertBanner) {
        els.alertBanner.hidden = false;
        els.alertBanner.setAttribute('data-kind', 'error');
        if (els.alertBannerText) els.alertBannerText.textContent = `Refresh failed: ${err.message}`;
      }
    } finally {
      els.refreshBtn.removeAttribute('data-loading');
      els.refreshBtn.disabled = false;
    }
  }

  if (els.form) {
    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      render();
    });
  }

  [els.provider, els.pricing, els.thinking, els.modality, els.capability, els.privacy, els.minCtx, els.sort, els.dir]
    .filter(Boolean)
    .forEach((select) => select.addEventListener('change', render));

  if (els.q) {
    els.q.addEventListener('input', render);
  }

  if (els.pillsRow) {
    els.pillsRow.addEventListener('click', (e) => {
      const btn = e.target.closest('.pill-btn');
      if (!btn || !els.level) return;
      const lvl = btn.dataset.level || '';
      els.level.value = lvl;
      els.pillsRow.querySelectorAll('.pill-btn').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      render();
    });
  }

  [els.viewTableBtn, els.viewCardsBtn].filter(Boolean).forEach((btn) => {
    btn.addEventListener('click', () => {
      if (els.viewInput) els.viewInput.value = btn.dataset.view || 'table';
      render();
    });
  });

  document.querySelectorAll('.sort-btn[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.getAttribute('data-sort');
      if (!col || !els.sort || !els.dir) return;
      if (els.sort.value === col) {
        els.dir.value = els.dir.value === 'asc' ? 'desc' : 'asc';
      } else {
        els.sort.value = col;
        els.dir.value = ['context', 'thinking', 'bench', 'created'].includes(col) ? 'desc' : 'asc';
      }
      render();
    });
  });

  if (els.resetBtn) els.resetBtn.addEventListener('click', resetFilters);
  if (els.emptyResetBtn) els.emptyResetBtn.addEventListener('click', resetFilters);
  if (els.refreshBtn) els.refreshBtn.addEventListener('click', refreshCatalog);
  if (els.retryBtn) els.retryBtn.addEventListener('click', refreshCatalog);

  document.addEventListener('change', (e) => {
    const cb = e.target.closest('.row-select-cb');
    if (cb) {
      if (cb.checked) selectedIds.add(cb.value);
      else selectedIds.delete(cb.value);
      updateSelectionUi();
    }
  });

  if (els.selectAllVisible) {
    els.selectAllVisible.addEventListener('change', () => {
      const check = els.selectAllVisible.checked;
      currentFiltered.forEach((m) => {
        if (check) selectedIds.add(m.id);
        else selectedIds.delete(m.id);
      });
      updateSelectionUi();
    });
  }

  if (els.compareSelectedBtn) {
    els.compareSelectedBtn.addEventListener('click', openCompareDialog);
  }

  if (els.clearSelectionBtn) {
    els.clearSelectionBtn.addEventListener('click', () => {
      selectedIds.clear();
      updateSelectionUi();
    });
  }

  if (els.copySelectedIdsBtn) {
    els.copySelectedIdsBtn.addEventListener('click', async () => {
      const text = Array.from(selectedIds).join('\n');
      if (!text) return;
      try {
        await writeClipboard(text);
        const orig = els.copySelectedIdsBtn.textContent;
        els.copySelectedIdsBtn.textContent = 'Copied!';
        setTimeout(() => {
          els.copySelectedIdsBtn.textContent = orig;
        }, 1500);
      } catch {}
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
        e.preventDefault();
        els.q?.focus();
      }
    }
  });

  if (initialFilters.sort && els.sort) els.sort.value = initialFilters.sort || 'featured';
  if (initialFilters.dir && els.dir) els.dir.value = initialFilters.dir || 'asc';
  render();
})();
