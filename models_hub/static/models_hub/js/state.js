/**
 * Centralized reactive state store, filter/sort engine, localStorage sync, and Django API client.
 */
import { getCsrfToken } from './formatters.js';

const STORAGE_KEY_UI = 'kilo_dashboard_ui_v1';
const STORAGE_KEY_FILTERS = 'kilo_dashboard_filters_v1';

export const DEFAULT_COLUMNS = [
  { id: 'model', label: 'Model & ID', locked: true, defaultVisible: true },
  { id: 'provider', label: 'Provider', locked: false, defaultVisible: true },
  { id: 'pricing', label: 'Pricing (/1M)', locked: false, defaultVisible: true },
  { id: 'context', label: 'Context', locked: false, defaultVisible: true },
  { id: 'thinking', label: 'Thinking Level', locked: false, defaultVisible: true },
  { id: 'modalities', label: 'Modalities', locked: false, defaultVisible: true },
  { id: 'bench', label: 'Bench / Status', locked: false, defaultVisible: true },
];

export const EFFORT_RANK = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  toggle: 7,
};

export const CAPABILITY_FACETS = [
  { value: 'tools', label: 'Tools' },
  { value: 'structured_outputs', label: 'Structured outputs' },
  { value: 'reasoning_effort', label: 'Reasoning effort' },
  { value: 'response_format', label: 'JSON mode' },
  { value: 'logprobs', label: 'Logprobs' },
  { value: 'web_search_options', label: 'Web search' },
];

export function createDefaultFilters() {
  return {
    query: '',
    view: 'all', // all | bookmarked | benchmarked | retiring
    collectionId: null,
    providers: [],
    thinkingLevels: [],
    priceTier: 'all', // all | free | budget | mid | premium | dynamic
    minContext: 0,
    inputModalities: [],
    outputModalities: [],
    capabilities: [],
    noTraining: false,
    hideAliases: false,
    onlyRouters: false,
    onlyThinking: false,
  };
}

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const bodyEl = document.body;

export const ENDPOINTS = {
  models: bodyEl.dataset.apiModels,
  refresh: bodyEl.dataset.apiRefresh,
  exportCsv: bodyEl.dataset.apiExport,
  preferences: bodyEl.dataset.apiPreferences,
  collections: bodyEl.dataset.apiCollections,
  presets: bodyEl.dataset.apiPresets,
  gatewayBaseUrl: bodyEl.dataset.gatewayBaseUrl || 'https://ai-gateway.kilo.ai/api/v1',
  gatewayModelsUrl: bodyEl.dataset.gatewayModelsUrl || 'https://ai-gateway.kilo.ai/api/v1/models',
};

const savedUi = loadJsonStorage(STORAGE_KEY_UI, {});
const savedFilters = loadJsonStorage(STORAGE_KEY_FILTERS, {});

export const state = {
  models: [],
  modelsById: new Map(),
  filteredModels: [],
  meta: null,
  loading: true,
  refreshing: false,
  error: null,
  bannerDismissed: false,

  // Workspace persisted in Django SQLite
  preferences: {}, // model_id -> { model_id, is_bookmarked, notes, tags }
  collections: [], // [{ id, name, description, color, model_ids }]
  presets: [], // [{ id, name, state }]

  // Filters & sorting (persisted in localStorage)
  filters: {
    ...createDefaultFilters(),
    ...(savedFilters.filters || {}),
  },
  providerSearch: '',
  sort: savedFilters.sort || 'recommended',
  page: 1,
  pageSize: savedUi.pageSize || 50,

  // Selection & active overlays
  selectedIds: new Set(),
  drawerModelId: null,
  drawerTab: 'overview',
  drawerSelectedVariant: null,

  // Shared cost estimator params
  costParams: {
    inputTokens: 10000,
    outputTokens: 2000,
    cacheRatio: 0.25,
    requests: 100,
  },

  // UI preferences (persisted in localStorage)
  ui: {
    viewMode: savedUi.viewMode || 'table', // table | grid
    density: savedUi.density || 'comfortable', // comfortable | compact
    theme: document.documentElement.getAttribute('data-theme') || 'light',
    visibleColumns: {
      model: true,
      provider: true,
      pricing: true,
      context: true,
      thinking: true,
      modalities: true,
      bench: true,
      ...(savedUi.visibleColumns || {}),
    },
  },
};

export function persistUi() {
  saveJsonStorage(STORAGE_KEY_UI, {
    viewMode: state.ui.viewMode,
    density: state.ui.density,
    pageSize: state.pageSize,
    visibleColumns: state.ui.visibleColumns,
  });
}

export function persistFilters() {
  saveJsonStorage(STORAGE_KEY_FILTERS, {
    filters: state.filters,
    sort: state.sort,
  });
}

export function setModels(models, meta) {
  state.models = Array.isArray(models) ? models : [];
  state.modelsById = new Map(state.models.map((m) => [m.id, m]));
  state.meta = meta || null;
  // Prune stale selections
  for (const id of Array.from(state.selectedIds)) {
    if (!state.modelsById.has(id)) {
      state.selectedIds.delete(id);
    }
  }
}

export function getPref(modelId) {
  return state.preferences[modelId] || {
    model_id: modelId,
    is_bookmarked: false,
    notes: '',
    tags: [],
  };
}

export function getActiveCollection() {
  if (!state.filters.collectionId) return null;
  return state.collections.find((c) => c.id === state.filters.collectionId) || null;
}

export function countActiveFilters() {
  const f = state.filters;
  let n = 0;
  if (f.query.trim()) n++;
  if (f.view !== 'all') n++;
  if (f.collectionId) n++;
  if (f.providers.length) n++;
  if (f.thinkingLevels.length) n++;
  if (f.priceTier !== 'all') n++;
  if (f.minContext > 0) n++;
  if (f.inputModalities.length) n++;
  if (f.outputModalities.length) n++;
  if (f.capabilities.length) n++;
  if (f.noTraining) n++;
  if (f.hideAliases) n++;
  if (f.onlyRouters) n++;
  if (f.onlyThinking) n++;
  return n;
}

export function applyFiltersAndSort() {
  const f = state.filters;
  const queryTokens = f.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const providerSet = f.providers.length ? new Set(f.providers) : null;
  const activeCollection = getActiveCollection();
  const collectionSet = activeCollection ? new Set(activeCollection.model_ids || []) : null;

  const filtered = state.models.filter((m) => {
    const pref = state.preferences[m.id];

    // Collection scope
    if (collectionSet && !collectionSet.has(m.id)) return false;

    // Quick view scope
    if (f.view === 'bookmarked' && !(pref && pref.is_bookmarked)) return false;
    if (f.view === 'benchmarked' && !m.terminal_bench) return false;
    if (f.view === 'retiring' && !m.is_retiring) return false;

    // Provider facet
    if (providerSet && !providerSet.has(m.provider)) return false;

    // Thinking level facet (matches ANY selected level/toggle)
    if (f.thinkingLevels.length > 0) {
      const hasMatch = f.thinkingLevels.some((lvl) => {
        if (lvl === 'toggle') return m.thinking.has_toggle;
        return m.thinking.levels.includes(lvl);
      });
      if (!hasMatch) return false;
    }

    // Price tier
    if (f.priceTier !== 'all' && m.pricing.tier !== f.priceTier) return false;

    // Min context
    if (f.minContext > 0 && m.context_length < f.minContext) return false;

    // Input modalities (must support ALL selected)
    if (f.inputModalities.length > 0) {
      if (!f.inputModalities.every((mod) => m.input_modalities.includes(mod))) return false;
    }

    // Output modalities (must support ALL selected)
    if (f.outputModalities.length > 0) {
      if (!f.outputModalities.every((mod) => m.output_modalities.includes(mod))) return false;
    }

    // Capabilities (must support ALL selected)
    if (f.capabilities.length > 0) {
      if (!f.capabilities.every((cap) => m.supported_parameters.includes(cap))) return false;
    }

    // Toggles
    if (f.noTraining && m.may_train_on_prompts) return false;
    if (f.hideAliases && m.is_alias) return false;
    if (f.onlyRouters && !m.is_auto_router) return false;
    if (f.onlyThinking && !m.thinking.supported) return false;

    // Multi-token text search across key fields + personal notes/tags
    if (queryTokens.length > 0) {
      const haystack = [
        m.id,
        m.name,
        m.provider,
        m.tokenizer,
        m.description,
        m.alias_target || '',
        (m.inference_provider_ids || []).join(' '),
        (m.thinking.levels || []).join(' '),
        m.thinking.has_toggle ? 'toggle thinking' : '',
        pref ? pref.notes || '' : '',
        pref ? (pref.tags || []).join(' ') : '',
      ].join(' ').toLowerCase();

      if (!queryTokens.every((tok) => haystack.includes(tok))) return false;
    }

    return true;
  });

  // Sort
  const priceSortValue = (priceObj, field, dir) => {
    if (priceObj.is_dynamic) return dir === 'asc' ? Number.MAX_SAFE_INTEGER : -1;
    const v = priceObj[field];
    if (v === null || v === undefined) return dir === 'asc' ? Number.MAX_SAFE_INTEGER - 1 : -1;
    return v;
  };

  filtered.sort((a, b) => {
    switch (state.sort) {
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'provider_asc':
        return a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name);
      case 'prompt_asc':
        return priceSortValue(a.pricing, 'prompt_per_m', 'asc') - priceSortValue(b.pricing, 'prompt_per_m', 'asc')
          || a.name.localeCompare(b.name);
      case 'prompt_desc':
        return priceSortValue(b.pricing, 'prompt_per_m', 'desc') - priceSortValue(a.pricing, 'prompt_per_m', 'desc')
          || a.name.localeCompare(b.name);
      case 'completion_asc':
        return priceSortValue(a.pricing, 'completion_per_m', 'asc') - priceSortValue(b.pricing, 'completion_per_m', 'asc')
          || a.name.localeCompare(b.name);
      case 'completion_desc':
        return priceSortValue(b.pricing, 'completion_per_m', 'desc') - priceSortValue(a.pricing, 'completion_per_m', 'desc')
          || a.name.localeCompare(b.name);
      case 'context_desc':
        return (b.context_length - a.context_length) || a.name.localeCompare(b.name);
      case 'context_asc':
        return (a.context_length - b.context_length) || a.name.localeCompare(b.name);
      case 'max_output_desc':
        return ((b.max_completion_tokens || 0) - (a.max_completion_tokens || 0)) || a.name.localeCompare(b.name);
      case 'thinking_desc': {
        const ra = a.thinking.max_level ? (EFFORT_RANK[a.thinking.max_level] ?? 0) : -1;
        const rb = b.thinking.max_level ? (EFFORT_RANK[b.thinking.max_level] ?? 0) : -1;
        return (rb - ra) || (b.thinking.levels.length - a.thinking.levels.length) || a.name.localeCompare(b.name);
      }
      case 'created_desc':
        return ((b.created || 0) - (a.created || 0)) || a.name.localeCompare(b.name);
      case 'bench_desc': {
        const sa = a.terminal_bench ? a.terminal_bench.overall_score : -1;
        const sb = b.terminal_bench ? b.terminal_bench.overall_score : -1;
        return (sb - sa) || a.name.localeCompare(b.name);
      }
      case 'recommended':
      default: {
        const pa = a.preferred_index !== null && a.preferred_index !== undefined ? a.preferred_index : 999999;
        const pb = b.preferred_index !== null && b.preferred_index !== undefined ? b.preferred_index : 999999;
        return (pa - pb) || ((b.created || 0) - (a.created || 0)) || a.name.localeCompare(b.name);
      }
    }
  });

  state.filteredModels = filtered;
  const maxPage = Math.max(1, Math.ceil(filtered.length / state.pageSize));
  if (state.page > maxPage) state.page = maxPage;
  if (state.page < 1) state.page = 1;
}

export async function apiFetch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = {
    Accept: 'application/json',
    ...(options.headers || {}),
  };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['X-CSRFToken'] = getCsrfToken();
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
  }
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    method,
    headers,
  });
  return response;
}
