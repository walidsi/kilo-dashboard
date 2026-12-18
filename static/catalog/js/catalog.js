// @ts-check

import {
  CAPABILITY_LABELS,
  LEVEL_LABELS,
  LEVEL_ORDER,
  SIGNAL_CAPABILITIES,
  formatLevel,
  formatTokens,
  formatUsd,
  thinkingKeysForModel,
  thinkingSummary,
} from "./utils.js";

/** @typedef {import('./types.js').Catalog} Catalog */
/** @typedef {import('./types.js').Filters} Filters */
/** @typedef {import('./types.js').Layout} Layout */
/** @typedef {import('./types.js').Model} Model */
/** @typedef {import('./types.js').PersistedState} PersistedState */
/** @typedef {import('./types.js').SavedView} SavedView */
/** @typedef {import('./types.js').Scope} Scope */
/** @typedef {import('./types.js').SortKey} SortKey */

export const STORAGE_KEY = "kilo-atlas:v1";
export const STORAGE_VERSION = 1;
export const PAGE_SIZES = /** @type {const} */ ([12, 24, 48]);
export const MAX_COMPARE = 4;
export const MAX_SEARCH = 200;
export const MAX_NOTE = 1200;
export const MAX_VIEW_NAME = 40;
export const MIN_VIEW_NAME = 2;
export const MAX_SAVED_VIEWS = 50;

export const SORT_KEYS = /** @type {const} */ ([
  "newest",
  "name-asc",
  "name-desc",
  "context-desc",
  "context-asc",
  "input-asc",
  "input-desc",
  "output-asc",
  "output-desc",
  "providers-desc",
  "thinking-desc",
]);

export const SORT_LABELS = {
  newest: "Newest first",
  "name-asc": "Name A → Z",
  "name-desc": "Name Z → A",
  "context-desc": "Widest context first",
  "context-asc": "Smallest context first",
  "input-asc": "Lowest input price first",
  "input-desc": "Highest input price first",
  "output-asc": "Lowest output price first",
  "output-desc": "Highest output price first",
  "providers-desc": "Most inference providers first",
  "thinking-desc": "Most thinking levels first",
};

const PARAM_NAMES = new Set(["q", "providers", "thinking", "caps", "minContext", "maxInput", "maxOutput", "sort", "view", "page", "size", "scope"]);
const VALID_LAYOUTS = new Set(["table", "cards"]);
const VALID_SCOPES = new Set(["all", "watchlist"]);
const VALID_SORTS = new Set(SORT_KEYS);
const VALID_THINKING = new Set(LEVEL_ORDER);
const VALID_CAPABILITIES = new Set(Object.keys(CAPABILITY_LABELS));
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** @returns {Filters} */
export function defaultFilters() {
  return {
    query: "",
    providers: [],
    thinking: [],
    capabilities: [],
    minContext: 0,
    maxInput: null,
    maxOutput: null,
    sort: "newest",
    view: "table",
    page: 1,
    size: 12,
    scope: "all",
  };
}

/** @returns {PersistedState} */
export function defaultPersisted() {
  return {
    version: STORAGE_VERSION,
    theme: null,
    view: "table",
    size: 12,
    watchlist: [],
    notes: {},
    compare: [],
    savedViews: [],
    lastQuery: "",
  };
}

/** @param {unknown} raw @returns {raw is Record<string, any>} */
function isRecord(raw) {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

/** @param {Model} model */
function buildSearchText(model) {
  const thinking = model.thinking;
  const parts = [
    model.id,
    model.name,
    model.provider_label,
    model.provider_slug,
    model.description,
    model.alias_target || "",
    model.tokenizer || "",
    model.modality || "",
    model.is_free ? "free zero cost" : "",
    model.is_new ? "new" : "",
    model.is_alias ? "alias latest" : "",
    model.is_routed ? "auto router routing" : "",
    model.is_moderated ? "moderated" : "",
    model.may_train_on_prompts ? "trains on prompts" : "does not train on prompts",
    ...model.capabilities,
    ...model.capabilities.map((item) => CAPABILITY_LABELS[item] || item),
    ...model.input_modalities,
    ...model.output_modalities,
    ...model.thinking.levels,
    ...model.thinking.levels.map(formatLevel),
    ...model.supported_parameters,
    ...model.inference_providers,
    ...model.routing_models,
  ];
  if (thinking.kind === "basic") {
    parts.push("reasoning basic");
  }
  if (thinking.kind === "none") {
    parts.push("no reasoning");
  }
  return parts.join(" ").toLowerCase();
}

/** @param {Model} model @returns {Model} */
function withSearch(model) {
  return { ...model, _search: buildSearchText(model) };
}

/** Validate the server payload and prepare client-side search text. @param {any} raw @returns {Catalog} */
export function prepareCatalog(raw) {
  if (!isRecord(raw) || !Array.isArray(raw.models) || !isRecord(raw.summary)) {
    throw new Error("The catalog payload is missing required fields.");
  }
  return {
    schema_version: Number(raw.schema_version) || 1,
    fetched_at: typeof raw.fetched_at === "string" ? raw.fetched_at : null,
    source_url: typeof raw.source_url === "string" ? raw.source_url : "",
    models: /** @type {Model[]} */ (raw.models.filter((item) => isRecord(item) && typeof item.id === "string").map(withSearch)),
    summary: raw.summary,
    stale: Boolean(raw.stale),
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

/** @param {unknown} value */
function finiteNonNegative(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** @param {unknown} value @param {readonly string[]} allowed */
function parseArrayParam(value, allowed) {
  if (typeof value !== "string") {
    return [];
  }
  const seen = new Set();
  for (const piece of value.split(",")) {
    const item = piece.trim();
    if (item && allowed.includes(item)) {
      seen.add(item);
    }
  }
  return Array.from(seen);
}

/** @param {string[]} values */
function uniqueStrings(values) {
  return Array.from(new Set(values.filter((item) => typeof item === "string" && item.length > 0)));
}

/** @param {unknown} raw @param {string[]} allowed */
function cleanStringArray(raw, allowed = []) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const values = raw.filter((item) => typeof item === "string" && item.length <= 200);
  return allowed.length ? uniqueStrings(values).filter((item) => allowed.includes(item)) : uniqueStrings(values);
}

/**
 * Parse URL/storage query parameters. When a param is absent, keep the value
 * from base. Unknown or malformed params fall back safely.
 * @param {URLSearchParams} params
 * @param {Catalog} catalog
 * @param {Filters} [base]
 * @returns {Filters}
 */
export function filtersFromParams(params, catalog, base = defaultFilters()) {
  const filters = {
    ...base,
    providers: [...base.providers],
    thinking: [...base.thinking],
    capabilities: [...base.capabilities],
  };
  const providerSlugs = Array.from(new Set(catalog.models.map((model) => model.provider_slug)));

  if (params.has("q")) {
    filters.query = (params.get("q") || "").trim().slice(0, MAX_SEARCH);
  }
  if (params.has("providers")) {
    filters.providers = parseArrayParam(params.get("providers") || "", providerSlugs);
  }
  if (params.has("thinking")) {
    filters.thinking = parseArrayParam(params.get("thinking") || "", LEVEL_ORDER);
  }
  if (params.has("caps")) {
    filters.capabilities = parseArrayParam(params.get("caps") || "", Object.keys(CAPABILITY_LABELS));
  }
  if (params.has("minContext")) {
    const raw = params.get("minContext");
    const number = raw === null || raw === "" ? 0 : Number(raw);
    filters.minContext = finiteNonNegative(number) ? Math.min(Math.round(number), 1_000_000_000_000) : 0;
  }
  if (params.has("maxInput")) {
    const raw = (params.get("maxInput") || "").trim();
    const number = raw === "" ? null : Number(raw);
    filters.maxInput = number !== null && finiteNonNegative(number) && number <= 1_000_000 ? number : null;
  }
  if (params.has("maxOutput")) {
    const raw = (params.get("maxOutput") || "").trim();
    const number = raw === "" ? null : Number(raw);
    filters.maxOutput = number !== null && finiteNonNegative(number) && number <= 1_000_000 ? number : null;
  }
  if (params.has("sort")) {
    const sort = params.get("sort");
    filters.sort = VALID_SORTS.has(sort || "") ? /** @type {SortKey} */ (sort) : "newest";
  }
  if (params.has("view")) {
    const view = params.get("view");
    filters.view = VALID_LAYOUTS.has(view || "") ? /** @type {Layout} */ (view) : base.view;
  }
  if (params.has("size")) {
    const size = Number(params.get("size"));
    filters.size = PAGE_SIZES.includes(/** @type {any} */ (size)) ? /** @type {12 | 24 | 48} */ (size) : 12;
  }
  if (params.has("page")) {
    const page = Number(params.get("page"));
    filters.page = Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1;
  }
  if (params.has("scope")) {
    const scope = params.get("scope");
    filters.scope = VALID_SCOPES.has(scope || "") ? /** @type {Scope} */ (scope) : "all";
  }
  return filters;
}

/** @param {Filters} filters @param {{ includePage?: boolean, includeViewSize?: boolean }} [options] */
export function filtersToParams(filters, options = {}) {
  const { includePage = true, includeViewSize = true } = options;
  const params = new URLSearchParams();
  if (filters.query) {
    params.set("q", filters.query);
  }
  if (filters.providers.length) {
    params.set("providers", filters.providers.join(","));
  }
  if (filters.thinking.length) {
    params.set("thinking", filters.thinking.join(","));
  }
  if (filters.capabilities.length) {
    params.set("caps", filters.capabilities.join(","));
  }
  if (filters.minContext > 0) {
    params.set("minContext", String(filters.minContext));
  }
  if (filters.maxInput !== null) {
    params.set("maxInput", String(filters.maxInput));
  }
  if (filters.maxOutput !== null) {
    params.set("maxOutput", String(filters.maxOutput));
  }
  if (filters.sort !== "newest") {
    params.set("sort", filters.sort);
  }
  if (filters.scope !== "all") {
    params.set("scope", filters.scope);
  }
  if (includeViewSize) {
    if (filters.view !== "table") {
      params.set("view", filters.view);
    }
    if (filters.size !== 12) {
      params.set("size", String(filters.size));
    }
  }
  if (includePage && filters.page > 1) {
    params.set("page", String(filters.page));
  }
  return params;
}

/** @param {string} search */
export function hasKnownParams(search) {
  const params = new URLSearchParams(search);
  for (const key of params.keys()) {
    if (PARAM_NAMES.has(key)) {
      return true;
    }
  }
  return false;
}

/** @param {Filters} filters @returns {Omit<Filters, "page">} */
export function snapshotFilters(filters) {
  return {
    query: filters.query,
    providers: [...filters.providers],
    thinking: [...filters.thinking],
    capabilities: [...filters.capabilities],
    minContext: filters.minContext,
    maxInput: filters.maxInput,
    maxOutput: filters.maxOutput,
    sort: filters.sort,
    view: filters.view,
    size: filters.size,
    scope: filters.scope,
  };
}

/** @param {Record<string, any>} raw @returns {Omit<Filters, "page">} */
function normalizeStoredFilters(raw) {
  const safe = defaultFilters();
  return {
    query: typeof raw.query === "string" ? raw.query.trim().slice(0, MAX_SEARCH) : "",
    providers: cleanStringArray(raw.providers).slice(0, 200),
    thinking: cleanStringArray(raw.thinking, LEVEL_ORDER),
    capabilities: cleanStringArray(raw.capabilities, Object.keys(CAPABILITY_LABELS)),
    minContext: finiteNonNegative(raw.minContext) ? Math.min(Math.round(raw.minContext), 1_000_000_000_000) : 0,
    maxInput: finiteNonNegative(raw.maxInput) && raw.maxInput <= 1_000_000 ? raw.maxInput : null,
    maxOutput: finiteNonNegative(raw.maxOutput) && raw.maxOutput <= 1_000_000 ? raw.maxOutput : null,
    sort: VALID_SORTS.has(raw.sort) ? raw.sort : safe.sort,
    view: VALID_LAYOUTS.has(raw.view) ? raw.view : safe.view,
    size: PAGE_SIZES.includes(raw.size) ? raw.size : safe.size,
    scope: VALID_SCOPES.has(raw.scope) ? raw.scope : safe.scope,
  };
}

/** @param {unknown} raw @param {Set<string>} [knownIds] @returns {PersistedState} */
export function sanitizePersisted(raw, knownIds) {
  const base = defaultPersisted();
  if (!isRecord(raw) || raw.version !== STORAGE_VERSION) {
    return base;
  }
  const known = (id) => typeof id === "string" && (!knownIds || knownIds.has(id));
  base.theme = raw.theme === "light" || raw.theme === "dark" ? raw.theme : null;
  base.view = VALID_LAYOUTS.has(raw.view) ? raw.view : "table";
  base.size = PAGE_SIZES.includes(raw.size) ? raw.size : 12;
  base.watchlist = uniqueStrings(cleanStringArray(raw.watchlist).filter(known));
  base.compare = uniqueStrings(cleanStringArray(raw.compare).filter(known)).slice(0, MAX_COMPARE);

  if (isRecord(raw.notes)) {
    for (const [id, text] of Object.entries(raw.notes)) {
      if (known(id) && typeof text === "string" && text.trim()) {
        base.notes[id] = text.trim().slice(0, MAX_NOTE);
      }
    }
  }

  if (Array.isArray(raw.savedViews)) {
    const names = new Set();
    for (const item of raw.savedViews.slice(0, MAX_SAVED_VIEWS)) {
      if (!isRecord(item) || typeof item.name !== "string" || typeof item.id !== "string" || !isRecord(item.filters)) {
        continue;
      }
      const name = item.name.trim();
      if (name.length < MIN_VIEW_NAME || name.length > MAX_VIEW_NAME || names.has(name.toLowerCase())) {
        continue;
      }
      names.add(name.toLowerCase());
      const now = new Date().toISOString();
      base.savedViews.push({
        id: item.id.slice(0, 100),
        name,
        filters: normalizeStoredFilters(item.filters),
        createdAt: typeof item.createdAt === "string" ? item.createdAt : now,
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now,
      });
    }
  }
  if (typeof raw.lastQuery === "string" && raw.lastQuery.length <= 2000) {
    base.lastQuery = raw.lastQuery.replace(/^\?/, "");
  }
  return base;
}

/** @param {Set<string>} [knownIds] @returns {PersistedState} */
export function loadPersisted(knownIds) {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
    return sanitizePersisted(raw, knownIds);
  } catch {
    return defaultPersisted();
  }
}

/** @param {PersistedState} prefs @returns {boolean} */
export function savePersisted(prefs) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

/** @param {Filters} filters */
export function hasActiveFilters(filters) {
  return Boolean(
    filters.query ||
    filters.providers.length ||
    filters.thinking.length ||
    filters.capabilities.length ||
    filters.minContext > 0 ||
    filters.maxInput !== null ||
    filters.maxOutput !== null ||
    filters.scope === "watchlist",
  );
}

/** @param {Model[]} models @returns {Map<string, {slug: string, label: string, count: number}>} */
export function providerCounts(models) {
  const counts = new Map();
  for (const model of models) {
    const current = counts.get(model.provider_slug);
    if (current) {
      current.count += 1;
    } else {
      counts.set(model.provider_slug, { slug: model.provider_slug, label: model.provider_label, count: 1 });
    }
  }
  return counts;
}

/** @param {Model[]} models @returns {Map<string, number>} */
export function thinkingCounts(models) {
  const counts = new Map();
  for (const model of models) {
    for (const key of thinkingKeysForModel(model)) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

/** @param {Model[]} models @returns {Map<string, number>} */
export function capabilityCounts(models) {
  const counts = new Map();
  for (const model of models) {
    for (const key of model.capabilities) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

/** @param {unknown} a @param {unknown} b @param {number} direction */
function nullAwareNumber(a, b, direction) {
  const aValid = typeof a === "number" && Number.isFinite(a);
  const bValid = typeof b === "number" && Number.isFinite(b);
  if (!aValid && !bValid) {
    return 0;
  }
  if (!aValid) {
    return 1;
  }
  if (!bValid) {
    return -1;
  }
  return (a - b) * direction;
}

/** @param {Model} a @param {Model} b */
function byName(a, b) {
  return COLLATOR.compare(a.name, b.name) || COLLATOR.compare(a.id, b.id);
}

/** @param {Model[]} models @param {SortKey} sort @returns {Model[]} */
export function sortModels(models, sort) {
  const list = [...models];
  list.sort((a, b) => {
    switch (sort) {
      case "name-asc":
        return byName(a, b);
      case "name-desc":
        return COLLATOR.compare(b.name, a.name) || COLLATOR.compare(b.id, a.id);
      case "context-desc":
        return nullAwareNumber(b.context_length, a.context_length, 1) || byName(a, b);
      case "context-asc":
        return nullAwareNumber(a.context_length, b.context_length, 1) || byName(a, b);
      case "input-asc":
        return nullAwareNumber(a.pricing.input, b.pricing.input, 1) || byName(a, b);
      case "input-desc":
        return nullAwareNumber(a.pricing.input, b.pricing.input, -1) || byName(a, b);
      case "output-asc":
        return nullAwareNumber(a.pricing.output, b.pricing.output, 1) || byName(a, b);
      case "output-desc":
        return nullAwareNumber(a.pricing.output, b.pricing.output, -1) || byName(a, b);
      case "providers-desc":
        return (b.inference_providers.length - a.inference_providers.length) || byName(a, b);
      case "thinking-desc":
        return (thinkingSummary(b.thinking).filled - thinkingSummary(a.thinking).filled) || ((b.thinking.effort_levels || []).length - (a.thinking.effort_levels || []).length) || byName(a, b);
      case "newest":
      default:
        return ((b.created || 0) - (a.created || 0)) || byName(a, b);
    }
  });
  return list;
}

/**
 * Search, filter and sort across the whole catalog.
 * @param {Model[]} models
 * @param {Filters} filters
 * @param {{ watchlistIds?: Set<string> }} [context]
 * @returns {Model[]}
 */
export function queryModels(models, filters, context = {}) {
  const terms = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const providerSet = new Set(filters.providers);
  const thinkingSet = new Set(filters.thinking);
  const capabilityList = filters.capabilities;
  const result = models.filter((model) => {
    if (filters.scope === "watchlist" && !context.watchlistIds?.has(model.id)) {
      return false;
    }
    if (providerSet.size && !providerSet.has(model.provider_slug)) {
      return false;
    }
    if (thinkingSet.size) {
      const keys = thinkingKeysForModel(model);
      let matched = false;
      for (const key of thinkingSet) {
        if (keys.has(key)) {
          matched = true;
          break;
        }
      }
      if (!matched) {
        return false;
      }
    }
    if (capabilityList.length) {
      for (const capability of capabilityList) {
        if (!model.capabilities.includes(capability)) {
          return false;
        }
      }
    }
    if (filters.minContext > 0 && (model.context_length === null || model.context_length < filters.minContext)) {
      return false;
    }
    if (filters.maxInput !== null) {
      if (model.pricing.input === null || model.pricing.input > filters.maxInput) {
        return false;
      }
    }
    if (filters.maxOutput !== null) {
      if (model.pricing.output === null || model.pricing.output > filters.maxOutput) {
        return false;
      }
    }
    if (terms.length) {
      for (const term of terms) {
        if (!model._search.includes(term)) {
          return false;
        }
      }
    }
    return true;
  });
  return sortModels(result, filters.sort);
}

/** @param {Model[]} sorted @param {number} requestedPage @param {number} size */
export function paginate(sorted, requestedPage, size) {
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.trunc(requestedPage) || 1), totalPages);
  const start = (page - 1) * size;
  const pageItems = sorted.slice(start, start + size);
  return {
    page,
    totalPages,
    total,
    pageItems,
    firstIndex: total ? start + 1 : 0,
    lastIndex: Math.min(start + size, total),
  };
}

/** Human-readable chips for the active filters strip. @param {Filters} filters @param {Catalog} catalog */
export function activeFilterChips(filters, catalog) {
  /** @type {{key: string, group: string, value: string, label: string, ariaLabel: string}[]} */
  const chips = [];
  if (filters.scope === "watchlist") {
    chips.push({ key: "scope", group: "scope", value: "watchlist", label: "Scope", ariaLabel: "Remove watchlist scope" });
  }
  if (filters.query) {
    chips.push({ key: "query", group: "query", value: filters.query, label: "Search", ariaLabel: `Clear search “${filters.query}”` });
  }
  const providerLabels = new Map(catalog.models.map((model) => [model.provider_slug, model.provider_label]));
  for (const provider of filters.providers) {
    chips.push({ key: "providers", group: "providers", value: provider, label: providerLabels.get(provider) || provider, ariaLabel: `Remove provider ${providerLabels.get(provider) || provider}` });
  }
  for (const level of filters.thinking) {
    chips.push({ key: "thinking", group: "thinking", value: level, label: `Thinking: ${LEVEL_LABELS[level] || level}`, ariaLabel: `Remove thinking filter ${LEVEL_LABELS[level] || level}` });
  }
  for (const capability of filters.capabilities) {
    chips.push({ key: "capabilities", group: "capabilities", value: capability, label: CAPABILITY_LABELS[capability] || capability, ariaLabel: `Remove capability filter ${CAPABILITY_LABELS[capability] || capability}` });
  }
  if (filters.minContext > 0) {
    chips.push({ key: "minContext", group: "minContext", value: String(filters.minContext), label: `Context ≥ ${formatTokens(filters.minContext)}`, ariaLabel: `Remove minimum context ${formatTokens(filters.minContext)}` });
  }
  if (filters.maxInput !== null) {
    chips.push({ key: "maxInput", group: "maxInput", value: String(filters.maxInput), label: `Input ≤ ${formatUsd(filters.maxInput)}`, ariaLabel: `Remove maximum input price ${formatUsd(filters.maxInput)}` });
  }
  if (filters.maxOutput !== null) {
    chips.push({ key: "maxOutput", group: "maxOutput", value: String(filters.maxOutput), label: `Output ≤ ${formatUsd(filters.maxOutput)}`, ariaLabel: `Remove maximum output price ${formatUsd(filters.maxOutput)}` });
  }
  return chips;
}

/** Describe a saved view's scope in one line. @param {Omit<Filters, "page">} filters @param {Catalog} catalog */
export function describeFilters(filters, catalog) {
  const parts = [];
  if (filters.scope === "watchlist") {
    parts.push("Watchlist");
  }
  if (filters.query) {
    parts.push(`Search “${filters.query}”`);
  }
  if (filters.providers.length) {
    const labels = new Map(catalog.models.map((model) => [model.provider_slug, model.provider_label]));
    const names = filters.providers.map((slug) => labels.get(slug) || slug);
    parts.push(names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", "));
  }
  if (filters.thinking.length) {
    parts.push(`Thinking: ${filters.thinking.map((key) => LEVEL_LABELS[key] || key).join(", ")}`);
  }
  if (filters.capabilities.length) {
    parts.push(filters.capabilities.map((key) => CAPABILITY_LABELS[key] || key).join(" + "));
  }
  if (filters.minContext > 0) {
    parts.push(`Context ≥ ${formatTokens(filters.minContext)}`);
  }
  if (filters.maxInput !== null) {
    parts.push(`Input ≤ ${formatUsd(filters.maxInput)}`);
  }
  if (filters.maxOutput !== null) {
    parts.push(`Output ≤ ${formatUsd(filters.maxOutput)}`);
  }
  if (filters.sort !== "newest") {
    parts.push(SORT_LABELS[filters.sort]);
  }
  return parts.length ? parts.join(" · ") : "All models · Newest first";
}

/** Capability labels used by table/card signal chips. */
export function signalCapabilities(model) {
  return SIGNAL_CAPABILITIES.filter((key) => model.capabilities.includes(key)).map((key) => ({
    key,
    label: CAPABILITY_LABELS[key] || key,
  }));
}
