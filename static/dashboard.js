(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const themeKey = 'kilo-color-scheme';
  const themeMeta = document.querySelector('meta[name="color-scheme"]');
  const themeSelect = $('theme-select');
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  let theme = document.documentElement.dataset.theme || 'system';
  function applyTheme(value, save = false) {
    theme = value === 'dark' || value === 'light' ? value : 'system';
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    themeMeta.content = theme === 'system' ? 'light dark' : theme;
    themeSelect.value = theme;
    themeSelect.options[0].textContent = `System (currently ${systemTheme.matches ? 'dark' : 'light'})`;
    if (save) {
      try {
        if (theme === 'system') localStorage.removeItem(themeKey);
        else localStorage.setItem(themeKey, theme);
      } catch (_) { /* Theme still applies for this page when storage is unavailable. */ }
    }
  }
  themeSelect.addEventListener('change', () => applyTheme(themeSelect.value, true));
  window.addEventListener('storage', (event) => {
    if (event.key === themeKey || event.key === null) applyTheme(event.newValue);
  });
  if (systemTheme.addEventListener) systemTheme.addEventListener('change', () => applyTheme(theme));
  else if (systemTheme.addListener) systemTheme.addListener(() => applyTheme(theme));
  applyTheme(theme);
  const storageKey = 'kilo-catalog-v1';
  const pageSize = 24;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch (_) { saved = {}; }
  const state = {
    models: [], favorites: new Set(Array.isArray(saved.favorites) ? saved.favorites : []),
    query: typeof saved.query === 'string' ? saved.query : '',
    provider: typeof saved.provider === 'string' ? saved.provider : '',
    capability: typeof saved.capability === 'string' ? saved.capability : '',
    sort: typeof saved.sort === 'string' ? saved.sort : 'default',
    favoritesOnly: saved.favoritesOnly === true, visible: pageSize, selected: null,
    loading: false, fetchedAt: 0, stale: false,
  };
  const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const provider = (model) => String(model.id || '').split('/')[0] || 'Other';
  const displayProvider = (name) => name.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const params = (model) => Array.isArray(model.supported_parameters) ? model.supported_parameters : [];
  const modalities = (model) => Array.isArray(model.architecture?.input_modalities) ? model.architecture.input_modalities : [];
  const reasoning = (model) => params(model).some((p) => ['reasoning', 'reasoning_effort', 'include_reasoning'].includes(p)) || (Array.isArray(model.opencode?.reasoning_options) && model.opencode.reasoning_options.length > 0);
  const isFree = (model) => {
    if (typeof model.isFree === 'boolean') return model.isFree;
    const prices = model.pricing;
    return prices?.prompt != null && prices?.completion != null && Object.values(prices).every((value) => value !== '' && value != null && Number(value) === 0);
  };
  const priceNumber = (value) => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0 ? null : Number(value) * 1000000;
  const price = (value) => {
    const n = priceNumber(value);
    if (n === null) return Number(value) < 0 ? 'Variable' : '—';
    if (n === 0) return '$0';
    return n < 0.0001 ? `$${n.toPrecision(3)}` : `$${n.toLocaleString('en-US', {maximumFractionDigits: 4})}`;
  };
  const context = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '—';
    if (n >= 1000000) return `${(n / 1000000).toLocaleString('en-US', {maximumFractionDigits: 1})}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}K`;
    return n.toLocaleString('en-US');
  };
  const thinkingLevels = (model) => {
    const options = Array.isArray(model.opencode?.reasoning_options) ? model.opencode.reasoning_options : [];
    const levels = options.flatMap((option) => Array.isArray(option.values) ? option.values : []).filter((v) => typeof v === 'string' || typeof v === 'number');
    if (levels.length) return [...new Set(levels)].join(', ');
    const variants = model.opencode?.variants;
    if (variants && typeof variants === 'object' && !Array.isArray(variants)) return Object.keys(variants).join(', ') || 'Not specified';
    return reasoning(model) ? 'Supported; levels not specified' : 'Not specified';
  };
  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify({favorites: [...state.favorites], query: state.query, provider: state.provider, capability: state.capability, sort: state.sort, favoritesOnly: state.favoritesOnly})); } catch (_) { /* Browsing remains available if storage is blocked. */ }
  }
  function notify(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.remove('show'), 2500);
  }
  async function copyText(text, label) {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        const input = document.createElement('textarea');
        input.value = text;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        const copied = document.execCommand('copy');
        input.remove();
        if (!copied) throw new Error('Copy failed');
      }
      notify(`${label} copied to clipboard`);
    } catch (_) { notify('Could not copy. Please check clipboard permissions.'); }
  }
  function modelTags(model) {
    const tags = [];
    if (isFree(model)) tags.push('<span class="tag free">Free</span>');
    if (reasoning(model)) tags.push('<span class="tag">Reasoning</span>');
    if (modalities(model).includes('image')) tags.push('<span class="tag">Vision</span>');
    if (params(model).includes('tools')) tags.push('<span class="tag">Tool use</span>');
    return tags.join('');
  }
  function modelCard(model, index) {
    const id = String(model.id || '');
    const p = displayProvider(provider(model));
    const favorite = state.favorites.has(id);
    return `<article class="model-card">
      <div class="card-top"><div class="provider-icon" aria-hidden="true">${escapeHTML(p.charAt(0).toUpperCase())}</div><div class="card-title"><div class="provider-name">${escapeHTML(p)}</div><h3 title="${escapeHTML(model.name || id)}">${escapeHTML(model.name || id)}</h3></div><button class="icon-button favorite ${favorite ? 'active' : ''}" data-action="favorite" data-index="${index}" aria-label="${favorite ? 'Remove from' : 'Add to'} favorites" aria-pressed="${favorite}">${icon('star')}</button></div>
      <div class="card-id" title="${escapeHTML(id)}">${escapeHTML(id)}</div><p class="card-description">${escapeHTML(model.description || 'Explore this model on the Kilo Gateway.')}</p>
      <div class="tags">${modelTags(model)}</div>
      <div class="card-prices"><div><span class="price-label">INPUT / 1M</span><span class="price-value">${price(model.pricing?.prompt)}</span></div><div><span class="price-label">OUTPUT / 1M</span><span class="price-value">${price(model.pricing?.completion)}</span></div><div><span class="price-label">CONTEXT</span><span class="price-value">${context(model.context_length || model.top_provider?.context_length)}</span></div></div>
      <div class="card-footer"><button class="detail-button" data-action="details" data-index="${index}">View details ${icon('arrow')}</button><button class="copy-button" data-action="copy" data-index="${index}" aria-label="Copy model ID for ${escapeHTML(model.name || id)}">${icon('copy')} Copy ID</button></div></article>`;
  }
  function filteredModels() {
    const terms = state.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const result = state.models.filter((model) => {
      const haystack = [model.id, model.name, model.description, provider(model), ...params(model), ...modalities(model), thinkingLevels(model)].join(' ').toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) return false;
      if (state.favoritesOnly && !state.favorites.has(model.id)) return false;
      if (state.provider && provider(model) !== state.provider) return false;
      if (state.capability === 'free' && !isFree(model)) return false;
      if (state.capability === 'reasoning' && !reasoning(model)) return false;
      if (state.capability === 'tools' && !params(model).includes('tools')) return false;
      if (state.capability === 'image' && !modalities(model).includes('image')) return false;
      return true;
    });
    if (state.sort === 'name') result.sort ( (a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)) );
    if (state.sort === 'context') result.sort((a, b) => (Number(b.context_length || b.top_provider?.context_length) || 0) - (Number(a.context_length || a.top_provider?.context_length) || 0));
    if (state.sort === 'input' || state.sort === 'output') {
      const key = state.sort === 'input' ? 'prompt' : 'completion';
      result.sort((a, b) => (priceNumber(a.pricing?.[key]) ?? Infinity) - (priceNumber(b.pricing?.[key]) ?? Infinity));
    }
    return result;
  }
  function updateNavigation() {
    $('nav-all').classList.toggle('active', !state.favoritesOnly);
    $('nav-favorites').classList.toggle('active', state.favoritesOnly);
    $('nav-all').setAttribute('aria-pressed', String(!state.favoritesOnly));
    $('nav-favorites').setAttribute('aria-pressed', String(state.favoritesOnly));
    $('favorite-count').textContent = state.favorites.size;
  }
  function render() {
    updateNavigation();
    const matches = filteredModels();
    $('results-count').textContent = `${matches.length.toLocaleString()} ${matches.length === 1 ? 'model' : 'models'}`;
    $('results-suffix').textContent = state.favoritesOnly ? 'in favorites' : 'found';
    $('heading-count').textContent = matches.length.toLocaleString();
    $('directory-heading').firstChild.textContent = state.favoritesOnly ? 'Favorite models ' : 'Model directory ';
    $('clear-filters').hidden = !(state.query || state.provider || state.capability || state.sort !== 'default' || state.favoritesOnly);
    $('load-more').hidden = matches.length <= state.visible;
    $('load-more').textContent = `Show more models (${Math.min(pageSize, Math.max(0, matches.length - state.visible))} of ${Math.max(0, matches.length - state.visible)})`;
    const list = $('model-list');
    list.setAttribute('aria-busy', 'false');
    if (!matches.length) {
      const favoritesEmpty = state.favoritesOnly && !state.favorites.size;
      list.innerHTML = `<div class="empty-state">${icon(favoritesEmpty ? 'star' : 'search')}<h3>${favoritesEmpty ? 'Your favorites live here' : 'No models found'}</h3><p>${favoritesEmpty ? 'Save models with the star to find them again quickly.' : 'Try a different search or reset your filters.'}</p><button class="button button-secondary" data-action="clear">${favoritesEmpty ? 'Explore all models' : 'Clear filters'}</button></div>`;
      return;
    }
    list.innerHTML = matches.slice(0, state.visible).map((model) => modelCard(model, state.models.indexOf(model))).join('');
  }
  function updateStats() {
    $('stat-models').textContent = state.models.length.toLocaleString();
    $('nav-count').textContent = state.models.length.toLocaleString();
    $('stat-providers').textContent = new Set(state.models.map(provider)).size.toLocaleString();
    $('stat-free').textContent = state.models.filter(isFree).length.toLocaleString();
    const providers = [...new Set(state.models.map(provider))].sort((a, b) => a.localeCompare(b));
    $('provider').innerHTML = '<option value="">All providers</option>' + providers.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(displayProvider(name))}</option>`).join('');
    if (!providers.includes(state.provider)) state.provider = '';
    $('provider').value = state.provider;
  }
  function clearFilters() {
    Object.assign(state, {query: '', provider: '', capability: '', sort: 'default', favoritesOnly: false, visible: pageSize});
    $('search').value = ''; $('provider').value = ''; $('capability').value = ''; $('sort').value = 'default';
    persist(); render();
  }
  async function loadModels(force = false) {
    if (state.loading) return;
    state.loading = true;
    $('refresh').disabled = true;
    $('connection-status').textContent = 'Connecting to gateway';
    try {
      const response = await fetch(`/api/models/${force ? '?refresh=1' : ''}`, {headers: {'Accept': 'application/json'}});
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.data)) throw new Error(payload.error || 'Could not load models.');
      state.models = payload.data.filter((model) => model && typeof model.id === 'string' && model.id);
      state.fetchedAt = payload.fetched_at;
      state.stale = payload.stale;
      $('connection-status').textContent = state.stale ? 'Showing cached catalog' : 'Gateway connected';
      $('updated').textContent = state.fetchedAt ? `Updated ${new Date(state.fetchedAt * 1000).toLocaleString()}` : 'Update time unavailable';
      $('notice').hidden = !state.stale;
      $('notice').textContent = state.stale ? 'The gateway could not be reached. Showing the last available catalog; prices may be outdated.' : '';
      updateStats(); render();
      if (force && !state.stale) notify('Catalog refreshed');
    } catch (_) {
      $('connection-status').textContent = 'Gateway unavailable';
      $('notice').hidden = false;
      $('notice').textContent = state.models.length ? 'Could not refresh the catalog. Showing previously loaded models.' : 'Could not reach the gateway. Please try refreshing the catalog.';
      if (!state.models.length) {
        $('model-list').setAttribute('aria-busy', 'false');
        $('model-list').innerHTML = `<div class="empty-state">${icon('info')}<h3>Catalog unavailable</h3><p>We couldn’t load the model directory right now.</p><button class="button button-secondary" data-action="retry">Try again</button></div>`;
        $('results-count').textContent = 'Catalog unavailable';
      }
    } finally { state.loading = false; $('refresh').disabled = false; }
  }
  function openDetails(model) {
    state.selected = model;
    const id = String(model.id);
    const inputModalities = modalities(model).join(', ') || 'Not specified';
    const output = Array.isArray(model.architecture?.output_modalities) ? model.architecture.output_modalities.join(', ') : 'Not specified';
    const detailCell = (label, value) => `<div class="detail-cell"><span class="price-label">${label}</span><strong>${escapeHTML(value)}</strong></div>`;
    $('detail-content').innerHTML = `<div class="dialog-header"><div class="provider-name">${escapeHTML(displayProvider(provider(model)))}</div><h2 id="detail-name">${escapeHTML(model.name || id)}</h2><div class="dialog-id">${escapeHTML(id)}</div></div><p class="dialog-description">${escapeHTML(model.description || 'No description provided by the gateway.')}</p><div class="tags">${modelTags(model)}</div><div class="detail-grid">${detailCell('INPUT / 1M TOKENS', price(model.pricing?.prompt))}${detailCell('OUTPUT / 1M TOKENS', price(model.pricing?.completion))}${detailCell('CONTEXT WINDOW', context(model.context_length || model.top_provider?.context_length))}${detailCell('MAX OUTPUT TOKENS', context(model.top_provider?.max_completion_tokens))}${detailCell('CACHE READ / 1M', price(model.pricing?.input_cache_read))}${detailCell('CACHE WRITE / 1M', price(model.pricing?.input_cache_write))}</div><div class="detail-section"><h3>THINKING LEVELS</h3><p>${escapeHTML(thinkingLevels(model))}</p></div><div class="detail-section"><h3>MODALITIES</h3><p>Input: ${escapeHTML(inputModalities)} &nbsp; / &nbsp; Output: ${escapeHTML(output)}</p></div><div class="detail-section"><h3>SUPPORTED PARAMETERS</h3><p>${escapeHTML(params(model).join(', ') || 'Not specified')}</p></div><div class="detail-actions"><button class="button button-primary" data-detail-action="copy-id">${icon('copy')} Copy model ID</button><button class="button button-secondary" data-detail-action="copy-json">${icon('copy')} Copy model JSON</button></div>`;
    $('details-dialog').showModal();
  }
  $('search').value = state.query;
  $('capability').value = state.capability;
  if (!$('capability').value) state.capability = '';
  $('sort').value = state.sort;
  if (!$('sort').value) { state.sort = 'default'; $('sort').value = 'default'; }
  for (const [id, key] of [['search', 'query'], ['provider', 'provider'], ['capability', 'capability'], ['sort', 'sort']]) {
    $(id).addEventListener(id === 'search' ? 'input' : 'change', (event) => { state[key] = event.target.value; state.visible = pageSize; persist(); render(); });
  }
  $('nav-all').addEventListener('click', () => { state.favoritesOnly = false; state.visible = pageSize; persist(); render(); });
  $('nav-favorites').addEventListener('click', () => { state.favoritesOnly = true; state.visible = pageSize; persist(); render(); });
  $('clear-filters').addEventListener('click', clearFilters);
  $('refresh').addEventListener('click', () => loadModels(true));
  $('load-more').addEventListener('click', () => { state.visible += pageSize; render(); });
  $('model-list').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'clear') return clearFilters();
    if (action === 'retry') return loadModels(true);
    const model = state.models[Number(button.dataset.index)];
    if (!model) return;
    if (action === 'copy') copyText(model.id, 'Model ID');
    if (action === 'details') openDetails(model);
    if (action === 'favorite') {
      if (state.favorites.has(model.id)) { state.favorites.delete(model.id); notify('Removed from favorites'); }
      else { state.favorites.add(model.id); notify('Added to favorites'); }
      persist(); render();
    }
  });
  $('close-dialog').addEventListener('click', () => $('details-dialog').close());
  $('details-dialog').addEventListener('click', (event) => {
    const action = event.target.closest('[data-detail-action]')?.dataset.detailAction;
    if (action === 'copy-id') copyText(state.selected.id, 'Model ID');
    if (action === 'copy-json') copyText(JSON.stringify(state.selected, null, 2), 'Model JSON');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && !$('details-dialog').open) { event.preventDefault(); $('search').focus(); }
  });
  loadModels();
})();
