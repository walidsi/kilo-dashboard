/*!
 * Kilo Atlas — model catalog dashboard
 * Vanilla JS, no build step. Upstream strings are escaped before entering HTML.
 */
(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Types (JSDoc) and constants
  // ---------------------------------------------------------------------------

  /**
   * @typedef {Object} Model
   * @property {string} id
   * @property {string} name
   * @property {string} short_name
   * @property {string} description
   * @property {string} provider_slug
   * @property {string} provider_name
   * @property {string|null} created
   * @property {number} created_ts
   * @property {number} context_length
   * @property {number} max_output_tokens
   * @property {string[]} input_modalities
   * @property {string[]} output_modalities
   * @property {string} tokenizer
   * @property {Object<string, number|null>} pricing
   * @property {"free"|"paid"|"variable"} pricing_mode
   * @property {"free"|"tokens"|"request"|"variable"} pricing_basis
   * @property {boolean} is_free
   * @property {Object<string, boolean>} capabilities
   * @property {boolean} reasoning
   * @property {string[]} thinking_levels
   * @property {string[]} thinking_toggles
   * @property {string[]} supported_parameters
   * @property {string[]} inference_providers
   * @property {number} provider_count
   * @property {boolean} is_moderated
   * @property {boolean} may_train_on_prompts
   * @property {string|null} retirement_date
   * @property {string|null} expiration_date
   * @property {string|null} retires_on
   * @property {string|null} alias_target
   * @property {boolean} is_alias
   * @property {string[]} auto_routing_models
   * @property {boolean} is_router
   * @property {string|null} canonical_slug
   * @property {Object<string, number>} signals
   * @property {number} index
   */

  /**
   * @typedef {Object} AppState
   * @property {string} q
   * @property {string} provider
   * @property {string} pricing
   * @property {boolean} favoritesOnly
   * @property {string[]} inputs
   * @property {string[]} capabilities
   * @property {string[]} thinkingLevels
   * @property {string} context
   * @property {string} sort
   * @property {"grid"|"list"} view
   * @property {string[]} favorites
   * @property {string[]} compare
   * @property {string[]} recent
   * @property {"light"|"dark"} theme
   */

  /**
   * @typedef {Object} ToastAction
   * @property {string} label
   * @property {() => void} onClick
   */

  const STORAGE_KEY = "kilo-atlas:v1";
  const MAX_COMPARE = 4;
  const MAX_RECENT = 6;
  const PAGE_SIZE = Object.freeze({ grid: 18, list: 25 });
  const CSRF_META = document.querySelector('meta[name="csrf-token"]');

  const EFFORT_LEVELS = Object.freeze(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
  const EFFORT_LABELS = Object.freeze({
    none: "None",
    minimal: "Minimal",
    low: "Low",
    medium: "Medium",
    high: "High",
    xhigh: "Extra high",
    max: "Max",
  });
  const TOGGLE_LABELS = Object.freeze({ instant: "Instant", thinking: "Thinking" });

  const INPUT_OPTIONS = Object.freeze(["text", "image", "pdf", "file", "audio", "video"]);
  const INPUT_LABELS = Object.freeze({
    text: "Text",
    image: "Image",
    pdf: "PDF",
    file: "File",
    audio: "Audio",
    video: "Video",
  });

  const CAPABILITY_OPTIONS = Object.freeze([
    { key: "reasoning", label: "Reasoning" },
    { key: "tools", label: "Tools & functions" },
    { key: "structured_outputs", label: "Structured outputs" },
    { key: "web_search", label: "Web search" },
    { key: "prompt_caching", label: "Prompt caching" },
    { key: "vision", label: "Vision" },
    { key: "parallel_tools", label: "Parallel tools" },
  ]);
  const CAPABILITY_LABELS = Object.freeze({
    reasoning: "Reasoning",
    tools: "Tools",
    structured_outputs: "Structured",
    web_search: "Web search",
    prompt_caching: "Caching",
    vision: "Vision",
    parallel_tools: "Parallel",
  });
  const CARD_TAG_ORDER = Object.freeze([
    "tools",
    "vision",
    "structured_outputs",
    "web_search",
    "prompt_caching",
    "parallel_tools",
  ]);

  const PRICING_OPTIONS = Object.freeze([
    { value: "free", label: "Free" },
    { value: "paid", label: "Paid" },
    { value: "variable", label: "Variable" },
  ]);
  const PRICING_VALUES = new Set(["all", ...PRICING_OPTIONS.map((item) => item.value)]);

  const CONTEXT_OPTIONS = Object.freeze([
    { value: "any", label: "Any context", min: 0 },
    { value: "32k", label: "32K or more", min: 32000 },
    { value: "128k", label: "128K or more", min: 128000 },
    { value: "500k", label: "500K or more", min: 500000 },
    { value: "1m", label: "1M or more", min: 1000000 },
  ]);

  const SORT_LABELS = Object.freeze({
    recommended: "Recommended",
    newest: "Newest first",
    "name-asc": "Name A–Z",
    "name-desc": "Name Z–A",
    "price-asc": "Input price: low to high",
    "price-desc": "Input price: high to low",
    "context-desc": "Largest context",
    "providers-desc": "Most providers",
  });
  const SORT_VALUES = new Set(Object.keys(SORT_LABELS));
  const PROVIDER_PREVIEW_COUNT = 8;
  const MAX_TOASTS = 3;

  // ---------------------------------------------------------------------------
  // Runtime state
  // ---------------------------------------------------------------------------

  /** @type {AppState} */
  let state = defaultState();
  /** @type {number} */
  let visibleCount = PAGE_SIZE.grid;
  /** @type {{models: Model[], payload: any, loading: boolean, refreshing: boolean, error: string|null}} */
  let catalog = { models: [], payload: null, loading: true, refreshing: false, error: null };
  /** @type {Map<string, Model>} */
  let modelById = new Map();
  /** @type {Map<string, string>} */
  let searchIndex = new Map();
  /** @type {Map<string, string>} */
  let providerNameBySlug = new Map();
  /** @type {string[]} */
  let providerOrder = [];
  let providerExpanded = false;
  /** @type {string|null} */
  let activeDetailId = null;
  /** @type {Model[]} */
  let currentFiltered = [];
  /** @type {Model[]} */
  let currentVisible = [];
  /** @type {null | (() => void)} */
  let pendingConfirmAction = null;
  const copyFeedback = new WeakMap();

  // ---------------------------------------------------------------------------
  // Small DOM and text helpers
  // ---------------------------------------------------------------------------

  /**
   * @template {HTMLElement} T
   * @param {string} id
   * @returns {T}
   */
  function byId(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing element #${id}`);
    return /** @type {T} */ (element);
  }

  /** @param {unknown} value */
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => {
      switch (character) {
        case "&": return "&amp;";
        case "<": return "&lt;";
        case ">": return "&gt;";
        case '"': return "&quot;";
        case "'": return "&#39;";
        default: return character;
      }
    });
  }

  /** @param {string} name @param {string} [extraClass] */
  function icon(name, extraClass) {
    return `<svg class="icon${extraClass ? ` ${extraClass}` : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  /** @param {unknown} value */
  function normalizeText(value) {
    return String(value == null ? "" : value)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  /** @param {unknown} value */
  function uniqueStrings(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const output = [];
    for (const item of value) {
      if (typeof item === "string" && item && !seen.has(item)) {
        seen.add(item);
        output.push(item);
      }
    }
    return output;
  }

  /** @param {unknown} value @param {number} [fallback] */
  function numberOr(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  // ---------------------------------------------------------------------------
  // Formatting helpers
  // ---------------------------------------------------------------------------

  /** @param {number|null|undefined} value */
  function formatMoney(value) {
    if (value == null || !Number.isFinite(value)) return "—";
    const absolute = Math.abs(value);
    if (absolute === 0) return "$0";
    /** @type {Intl.NumberFormatOptions} */
    let options;
    if (absolute >= 1) {
      options = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
    } else if (absolute >= 0.01) {
      options = { minimumFractionDigits: 2, maximumFractionDigits: 4 };
    } else if (absolute >= 0.001) {
      options = { minimumFractionDigits: 0, maximumFractionDigits: 5 };
    } else {
      options = { minimumFractionDigits: 0, maximumFractionDigits: 6 };
    }
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      ...options,
    }).format(value);
  }

  /** @param {number} value */
  function formatInt(value) {
    return new Intl.NumberFormat("en-US").format(Math.round(numberOr(value)));
  }

  /** @param {number} value */
  function formatCompact(value) {
    const number = numberOr(value);
    if (number <= 0) return "—";
    if (number >= 1_000_000_000) return `${trimZeros(number / 1_000_000_000, 2)}B`;
    if (number >= 1_000_000) return `${trimZeros(number / 1_000_000, 2)}M`;
    if (number >= 1000) return `${Math.round(number / 1000)}K`;
    return String(Math.round(number));
  }

  /** @param {number} value @param {number} digits */
  function trimZeros(value, digits) {
    return value.toFixed(digits).replace(/\.?0+$/, "");
  }

  /** @param {string|null|undefined} iso */
  function parseDateSafe(iso) {
    if (!iso || typeof iso !== "string") return null;
    const candidate = iso.length <= 10 ? `${iso}T00:00:00Z` : iso;
    const date = new Date(candidate);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  /** @param {string|null|undefined} iso */
  function formatDate(iso) {
    const date = parseDateSafe(iso);
    if (!date) return "—";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  }

  /** @param {string|null|undefined} iso */
  function formatDateTime(iso) {
    const date = parseDateSafe(iso);
    if (!date) return "—";
    const parts = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "UTC",
    }).formatToParts(date);
    /** @param {string} type */
    const part = (type) => (parts.find((item) => item.type === type) || {}).value || "";
    return `${part("month")} ${part("day")}, ${part("year")} · ${part("hour")}:${part("minute")} UTC`;
  }

  /** @param {string} level */
  function effortLabel(level) {
    return EFFORT_LABELS[level] || String(level || "").replace(/^\w/, (c) => c.toUpperCase());
  }

  /** @param {string} toggle */
  function toggleLabel(toggle) {
    return TOGGLE_LABELS[toggle] || String(toggle || "").replace(/^\w/, (c) => c.toUpperCase());
  }

  /** @param {string} modality */
  function modalityLabel(modality) {
    return INPUT_LABELS[modality] || String(modality || "").replace(/^\w/, (c) => c.toUpperCase());
  }

  /** @param {string[]} modalities */
  function modalitiesText(modalities) {
    const list = Array.isArray(modalities) ? modalities : [];
    return list.length ? list.map(modalityLabel).join(" · ") : "Not listed";
  }

  /** @param {Model} model */
  function descriptionText(model) {
    return model.description || "No description was published for this model.";
  }

  /** @param {string} providerName */
  function providerGlyph(providerName) {
    const match = String(providerName || "").match(/[A-Za-z0-9]/);
    return match ? match[0].toUpperCase() : "·";
  }

  /** @param {string} slug */
  function providerLabel(slug) {
    return providerNameBySlug.get(slug) || slug.replace(/^\w/, (c) => c.toUpperCase());
  }

  /** @param {number} count */
  function providerCountText(count) {
    const number = numberOr(count);
    if (number <= 0) return "Provider routing unlisted";
    if (number === 1) return "1 inference provider";
    return `${formatInt(number)} inference providers`;
  }

  // ---------------------------------------------------------------------------
  // Model value helpers
  // ---------------------------------------------------------------------------

  /** @param {Model} model @param {string} key */
  function hasCapability(model, key) {
    if (key === "vision") {
      return Boolean((model.capabilities && model.capabilities.vision) || (model.input_modalities || []).includes("image"));
    }
    return Boolean(model.capabilities && model.capabilities[key]);
  }

  /** @param {Model} model */
  function capabilityCount(model) {
    return CAPABILITY_OPTIONS.reduce((total, option) => total + (hasCapability(model, option.key) ? 1 : 0), 0);
  }

  /** @param {Model} model */
  function cardTags(model) {
    const labels = CARD_TAG_ORDER.filter((key) => hasCapability(model, key)).map((key) => CAPABILITY_LABELS[key]);
    if (!labels.length) return `<span class="tag">Standard</span>`;
    const shown = labels.slice(0, 4).map((label) => `<span class="tag">${escapeHtml(label)}</span>`).join("");
    const rest = labels.length - 4;
    return `${shown}${rest > 0 ? `<span class="tag">+${rest}</span>` : ""}`;
  }

  /** @param {Model} model */
  function pricingBadge(model) {
    if (model.pricing_mode === "free") return `<span class="badge badge--free">Free</span>`;
    if (model.pricing_mode === "variable") return `<span class="badge badge--variable">Variable</span>`;
    if (model.pricing_basis === "request") return `<span class="badge badge--request">Per request</span>`;
    return `<span class="badge badge--paid">Paid</span>`;
  }

  /** @param {Model} model */
  function pricingModeText(model) {
    if (model.pricing_mode === "free") return "Free";
    if (model.pricing_mode === "variable") return "Variable routing";
    if (model.pricing_basis === "request") return "Paid · per request";
    return "Paid · per 1M tokens";
  }

  /** @param {Model} model */
  function thinkingSummary(model) {
    const levels = Array.isArray(model.thinking_levels) ? model.thinking_levels : [];
    const toggles = Array.isArray(model.thinking_toggles) ? model.thinking_toggles : [];
    const parts = [];
    if (levels.length) {
      parts.push(levels.length === 1 ? effortLabel(levels[0]) : `${effortLabel(levels[0])}–${effortLabel(levels[levels.length - 1])}`);
    }
    if (toggles.length) {
      parts.push(toggles.length === 1 ? toggleLabel(toggles[0]) : "Variant toggle");
    }
    return parts.length ? parts.join(" · ") : "Not listed";
  }

  /** @param {Model} model */
  function thinkingFullText(model) {
    const levels = Array.isArray(model.thinking_levels) ? model.thinking_levels : [];
    const toggles = Array.isArray(model.thinking_toggles) ? model.thinking_toggles : [];
    const parts = [];
    if (levels.length) parts.push(levels.map(effortLabel).join(" · "));
    if (toggles.length) parts.push(toggles.map(toggleLabel).join(" · "));
    return parts.length ? parts.join(" · ") : "—";
  }

  /** @param {Model} model */
  function inputPriceValue(model) {
    if (model.pricing_mode === "free") return 0;
    if (model.pricing_mode === "variable") return null;
    const prompt = model.pricing ? model.pricing.prompt : null;
    return typeof prompt === "number" && Number.isFinite(prompt) ? prompt : null;
  }

  /** @param {Model} model */
  function outputPriceValue(model) {
    if (model.pricing_mode === "free") return 0;
    if (model.pricing_mode === "variable") return null;
    const completion = model.pricing ? model.pricing.completion : null;
    return typeof completion === "number" && Number.isFinite(completion) ? completion : null;
  }

  /** @param {Model} model */
  function cardPriceHtml(model) {
    const pricing = model.pricing || {};
    if (model.pricing_mode === "free") {
      return `
        <div class="price-block price-block--free">
          <div class="price-main"><span class="price-value">Free</span><span class="price-unit">$0 / 1M tokens</span></div>
          <div class="price-sub">No token charges</div>
        </div>`;
    }
    if (model.pricing_mode === "variable") {
      return `
        <div class="price-block price-block--variable">
          <div class="price-main"><span class="price-value">Variable</span></div>
          <div class="price-sub">Routed pricing</div>
        </div>`;
    }
    if (model.pricing_basis === "request") {
      return `
        <div class="price-block price-block--request">
          <div class="price-main"><span class="price-value">${escapeHtml(formatMoney(pricing.request))}</span><span class="price-unit">/ request</span></div>
          <div class="price-sub">Per-request billing</div>
        </div>`;
    }
    const input = pricing.prompt;
    const output = pricing.completion;
    const mainValue = input != null ? formatMoney(input) : output != null ? formatMoney(output) : "—";
    const mainUnit = input != null ? "/ 1M input" : output != null ? "/ 1M output" : "";
    const sub = output != null
      ? `Output <strong>${escapeHtml(formatMoney(output))}</strong> / 1M`
      : input != null
        ? `Input <strong>${escapeHtml(formatMoney(input))}</strong> / 1M`
        : "Rate not published";
    return `
      <div class="price-block price-block--tokens">
        <div class="price-main"><span class="price-value">${escapeHtml(mainValue)}</span><span class="price-unit">${escapeHtml(mainUnit)}</span></div>
        <div class="price-sub">${sub}</div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // State persistence
  // ---------------------------------------------------------------------------

  /** @returns {AppState} */
  function defaultState() {
    return {
      q: "",
      provider: "all",
      pricing: "all",
      favoritesOnly: false,
      inputs: [],
      capabilities: [],
      thinkingLevels: [],
      context: "any",
      sort: "recommended",
      view: "grid",
      favorites: [],
      compare: [],
      recent: [],
      theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
    };
  }

  /** @returns {AppState} */
  function loadState() {
    const next = defaultState();
    /** @type {any} */
    let saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
    } catch (error) {
      saved = null;
    }
    if (!saved || typeof saved !== "object") return next;

    if (typeof saved.q === "string") next.q = saved.q.slice(0, 160);
    if (typeof saved.provider === "string" && saved.provider) next.provider = saved.provider;
    if (PRICING_VALUES.has(saved.pricing)) next.pricing = saved.pricing;
    next.favoritesOnly = saved.favoritesOnly === true;
    next.inputs = uniqueStrings(saved.inputs).filter((value) => Object.prototype.hasOwnProperty.call(INPUT_LABELS, value));
    next.capabilities = uniqueStrings(saved.capabilities).filter((value) => Object.prototype.hasOwnProperty.call(CAPABILITY_LABELS, value));
    next.thinkingLevels = uniqueStrings(saved.thinkingLevels).filter((value) => EFFORT_LEVELS.includes(value));
    if (CONTEXT_OPTIONS.some((option) => option.value === saved.context)) next.context = saved.context;
    if (SORT_VALUES.has(saved.sort)) next.sort = saved.sort;
    if (saved.view === "list" || saved.view === "grid") next.view = saved.view;
    next.favorites = uniqueStrings(saved.favorites);
    next.compare = uniqueStrings(saved.compare).slice(0, MAX_COMPARE);
    next.recent = uniqueStrings(saved.recent).slice(0, MAX_RECENT);
    if (saved.theme === "dark" || saved.theme === "light") next.theme = saved.theme;
    return next;
  }

  function saveState() {
    const payload = {
      q: state.q,
      provider: state.provider,
      pricing: state.pricing,
      favoritesOnly: state.favoritesOnly,
      inputs: state.inputs,
      capabilities: state.capabilities,
      thinkingLevels: state.thinkingLevels,
      context: state.context,
      sort: state.sort,
      view: state.view,
      favorites: state.favorites,
      compare: state.compare,
      recent: state.recent,
      theme: state.theme,
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
      // Storage can be unavailable in private or restricted contexts; the app still works in-memory.
    }
  }

  function resetVisibleCount() {
    visibleCount = PAGE_SIZE[state.view] || PAGE_SIZE.grid;
  }

  // ---------------------------------------------------------------------------
  // Catalog indices
  // ---------------------------------------------------------------------------

  function rebuildIndices() {
    modelById = new Map();
    searchIndex = new Map();
    providerNameBySlug = new Map();
    /** @type {Map<string, number>} */
    const providerTotals = new Map();

    for (const model of catalog.models) {
      modelById.set(model.id, model);
      const haystack = [
        model.name,
        model.short_name,
        model.id,
        model.provider_slug,
        model.provider_name,
        model.description,
        model.tokenizer,
        model.alias_target || "",
        model.canonical_slug || "",
        ...(model.auto_routing_models || []),
        ...(model.input_modalities || []),
        ...(model.output_modalities || []),
        ...(model.supported_parameters || []),
      ].join(" ");
      searchIndex.set(model.id, normalizeText(haystack));
      providerNameBySlug.set(model.provider_slug, model.provider_name);
      providerTotals.set(model.provider_slug, (providerTotals.get(model.provider_slug) || 0) + 1);
    }

    providerOrder = Array.from(providerTotals.keys()).sort((a, b) => {
      const difference = (providerTotals.get(b) || 0) - (providerTotals.get(a) || 0);
      return difference !== 0 ? difference : providerLabel(a).localeCompare(providerLabel(b), "en", { sensitivity: "base" });
    });
  }

  function sanitizeLibrary() {
    const known = (id) => modelById.has(id);
    const previous = JSON.stringify([state.favorites, state.compare, state.recent]);
    state.favorites = uniqueStrings(state.favorites).filter(known);
    state.compare = uniqueStrings(state.compare).filter(known).slice(0, MAX_COMPARE);
    state.recent = uniqueStrings(state.recent).filter(known).slice(0, MAX_RECENT);
    if (state.provider !== "all" && !providerNameBySlug.has(state.provider)) state.provider = "all";
    if (previous !== JSON.stringify([state.favorites, state.compare, state.recent])) saveState();
  }

  // ---------------------------------------------------------------------------
  // Filtering and sorting
  // ---------------------------------------------------------------------------

  /**
   * @param {Model[]} models
   * @param {AppState} viewState
   * @returns {Model[]}
   */
  function filterModels(models, viewState) {
    const tokens = normalizeText(viewState.q).split(/\s+/).filter(Boolean);
    const contextOption = CONTEXT_OPTIONS.find((option) => option.value === viewState.context) || CONTEXT_OPTIONS[0];
    const favorites = new Set(viewState.favorites);

    return models.filter((model) => {
      if (viewState.provider !== "all" && model.provider_slug !== viewState.provider) return false;
      if (viewState.pricing !== "all" && model.pricing_mode !== viewState.pricing) return false;
      if (viewState.favoritesOnly && !favorites.has(model.id)) return false;
      if (viewState.inputs.length) {
        const inputs = model.input_modalities || [];
        if (!viewState.inputs.every((value) => inputs.includes(value))) return false;
      }
      if (viewState.capabilities.length) {
        if (!viewState.capabilities.every((key) => hasCapability(model, key))) return false;
      }
      if (viewState.thinkingLevels.length) {
        const levels = model.thinking_levels || [];
        if (!viewState.thinkingLevels.every((level) => levels.includes(level))) return false;
      }
      if (contextOption.min > 0 && numberOr(model.context_length) < contextOption.min) return false;
      if (tokens.length) {
        const haystack = searchIndex.get(model.id) || "";
        for (const token of tokens) {
          if (!haystack.includes(token)) return false;
        }
      }
      return true;
    });
  }

  /**
   * @param {Model[]} models
   * @param {string} sort
   * @returns {Model[]}
   */
  function sortModels(models, sort) {
    const list = models.slice();
    const byIndex = (a, b) => a.index - b.index;
    const compareName = (a, b) => a.short_name.localeCompare(b.short_name, "en", { sensitivity: "base", numeric: true });

    switch (sort) {
      case "newest":
        return list.sort((a, b) => (numberOr(b.created_ts) - numberOr(a.created_ts)) || byIndex(a, b));
      case "name-asc":
        return list.sort((a, b) => compareName(a, b) || byIndex(a, b));
      case "name-desc":
        return list.sort((a, b) => compareName(b, a) || byIndex(a, b));
      case "price-asc":
        return list.sort((a, b) => {
          const aPrice = inputPriceValue(a);
          const bPrice = inputPriceValue(b);
          if (aPrice == null && bPrice == null) return byIndex(a, b);
          if (aPrice == null) return 1;
          if (bPrice == null) return -1;
          return (aPrice - bPrice) || byIndex(a, b);
        });
      case "price-desc":
        return list.sort((a, b) => {
          const aPrice = inputPriceValue(a);
          const bPrice = inputPriceValue(b);
          if (aPrice == null && bPrice == null) return byIndex(a, b);
          if (aPrice == null) return 1;
          if (bPrice == null) return -1;
          return (bPrice - aPrice) || byIndex(a, b);
        });
      case "context-desc":
        return list.sort((a, b) => (numberOr(b.context_length) - numberOr(a.context_length)) || byIndex(a, b));
      case "providers-desc":
        return list.sort((a, b) => (numberOr(b.provider_count) - numberOr(a.provider_count)) || byIndex(a, b));
      case "recommended":
      default:
        return list.sort(byIndex);
    }
  }

  function countActiveFilters() {
    return (
      (state.favoritesOnly ? 1 : 0) +
      (state.provider !== "all" ? 1 : 0) +
      (state.pricing !== "all" ? 1 : 0) +
      state.inputs.length +
      state.capabilities.length +
      state.thinkingLevels.length +
      (state.context !== "any" ? 1 : 0)
    );
  }

  /** @param {string} group @param {string} key */
  function findByFocusKey(root, key) {
    if (!root || !key) return null;
    const nodes = root.querySelectorAll("[data-focus-key]");
    for (const node of nodes) {
      if (/** @type {HTMLElement} */ (node).dataset.focusKey === key) return /** @type {HTMLElement} */ (node);
    }
    return null;
  }

  function captureFocusToken() {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.dataset.focusKey) return null;
    const root = active.closest("dialog[open], #filter-panel, #results-region, #compare-tray");
    return { key: active.dataset.focusKey, rootId: root ? root.id : null };
  }

  /** @param {{key: string, rootId: string|null}|null} token */
  function restoreFocusToken(token) {
    if (!token) return false;
    const root = token.rootId ? document.getElementById(token.rootId) : document;
    const target = findByFocusKey(root, token.key);
    if (target) {
      target.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  /** @param {() => void} mutate */
  function withPreservedFocus(mutate) {
    const token = captureFocusToken();
    mutate();
    const restored = restoreFocusToken(token);
    if (!restored) {
      const region = byId("results-region");
      const dialogOpen = Boolean(document.querySelector("dialog[open]"));
      if (!dialogOpen && !region.hidden) region.focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------------------
  // Filter panel rendering
  // ---------------------------------------------------------------------------

  /**
   * @param {Object} config
   * @param {"checkbox"|"radio"} [config.type]
   * @param {string} [config.name]
   * @param {string} config.group
   * @param {string} config.value
   * @param {string} config.label
   * @param {number} config.count
   * @param {boolean} config.checked
   * @param {string} config.focusKey
   */
  function filterOptionHtml(config) {
    const type = config.type === "radio" ? "radio" : "checkbox";
    return `
      <label class="filter-option">
        <input type="${type}"${config.name ? ` name="${escapeHtml(config.name)}"` : ""} data-filter-group="${escapeHtml(config.group)}" value="${escapeHtml(config.value)}" data-focus-key="${escapeHtml(config.focusKey)}"${config.checked ? " checked" : ""}>
        <span class="check-mark" aria-hidden="true">${icon("check")}</span>
        <span class="filter-option__label">${escapeHtml(config.label)}</span>
        <span class="filter-option__count" aria-hidden="true">${formatInt(config.count)}</span>
      </label>`;
  }

  function renderFilterControls() {
    const panel = byId("filter-panel");
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement && panel.contains(active) ? active.dataset.focusKey || null : null;
    const base = catalog.models;

    const providerBase = filterModels(base, { ...state, provider: "all" });
    const pricingBase = filterModels(base, { ...state, pricing: "all" });
    const capabilityBase = filterModels(base, { ...state, capabilities: [] });
    const inputBase = filterModels(base, { ...state, inputs: [] });
    const thinkingBase = filterModels(base, { ...state, thinkingLevels: [] });
    const contextBase = filterModels(base, { ...state, context: "any" });
    const libraryBase = filterModels(base, { ...state, favoritesOnly: false });

    // Library controls
    const libraryCount = libraryBase.filter((model) => state.favorites.includes(model.id)).length;
    let libraryHtml = filterOptionHtml({
      group: "favoritesOnly",
      value: "only",
      label: "Favorites only",
      count: libraryCount,
      checked: state.favoritesOnly,
      focusKey: "library:favorites",
    });
    const recentModels = state.recent.map((id) => modelById.get(id)).filter(Boolean);
    if (state.favorites.length > 0 || recentModels.length > 0) {
      libraryHtml += `<div class="library-actions">`;
      if (state.favorites.length > 0) {
        libraryHtml += `<button type="button" class="text-btn danger-link" data-filter-action="clear-library" data-focus-key="library:clear">Clear saved library (${formatInt(state.favorites.length)})</button>`;
      }
      if (recentModels.length > 0) {
        libraryHtml += `<span class="library-recent-label">Recently viewed</span><div class="recent-list">`;
        for (const model of recentModels) {
          const safeTitle = escapeHtml(model.short_name);
          const safeId = escapeHtml(model.id);
          libraryHtml += `<button type="button" class="recent-chip" data-action="open-recent" data-model-id="${safeId}" data-focus-key="recent:${safeId}" title="${safeTitle}">${safeTitle}</button>`;
        }
        libraryHtml += `</div>`;
      }
      libraryHtml += `</div>`;
    }
    byId("library-controls").innerHTML = libraryHtml;

    // Provider facets
    /** @type {Map<string, number>} */
    const providerCounts = new Map();
    for (const model of providerBase) {
      providerCounts.set(model.provider_slug, (providerCounts.get(model.provider_slug) || 0) + 1);
    }
    const visibleProviders = providerOrder.slice(0, PROVIDER_PREVIEW_COUNT);
    if (!providerExpanded && state.provider !== "all" && !visibleProviders.includes(state.provider) && providerOrder.includes(state.provider)) {
      visibleProviders.push(state.provider);
    }
    const providersToRender = providerExpanded ? providerOrder : visibleProviders;
    let providerHtml = filterOptionHtml({
      type: "radio",
      name: "provider-filter",
      group: "provider",
      value: "all",
      label: "All providers",
      count: providerBase.length,
      checked: state.provider === "all",
      focusKey: "provider:all",
    });
    for (const slug of providersToRender) {
      providerHtml += filterOptionHtml({
        type: "radio",
        name: "provider-filter",
        group: "provider",
        value: slug,
        label: providerLabel(slug),
        count: providerCounts.get(slug) || 0,
        checked: state.provider === slug,
        focusKey: `provider:${slug}`,
      });
    }
    if (providerOrder.length > PROVIDER_PREVIEW_COUNT) {
      providerHtml += `
        <button type="button" class="filter-more-btn" data-filter-action="toggle-providers" data-focus-key="provider:more" aria-expanded="${providerExpanded}">
          ${icon(providerExpanded ? "chevron-down" : "chevron-down")}
          <span>${providerExpanded ? "Show fewer providers" : `Show all ${formatInt(providerOrder.length)} providers`}</span>
        </button>`;
    }
    byId("filter-provider").innerHTML = providerHtml;

    // Pricing facets
    let pricingHtml = filterOptionHtml({
      type: "radio",
      name: "pricing-filter",
      group: "pricing",
      value: "all",
      label: "All pricing",
      count: pricingBase.length,
      checked: state.pricing === "all",
      focusKey: "pricing:all",
    });
    for (const option of PRICING_OPTIONS) {
      const count = pricingBase.filter((model) => model.pricing_mode === option.value).length;
      pricingHtml += filterOptionHtml({
        type: "radio",
        name: "pricing-filter",
        group: "pricing",
        value: option.value,
        label: option.label,
        count,
        checked: state.pricing === option.value,
        focusKey: `pricing:${option.value}`,
      });
    }
    byId("filter-pricing").innerHTML = pricingHtml;

    // Capability facets
    let capabilityHtml = "";
    for (const option of CAPABILITY_OPTIONS) {
      const count = capabilityBase.filter((model) => hasCapability(model, option.key)).length;
      capabilityHtml += filterOptionHtml({
        group: "capabilities",
        value: option.key,
        label: option.label,
        count,
        checked: state.capabilities.includes(option.key),
        focusKey: `capability:${option.key}`,
      });
    }
    byId("filter-capabilities").innerHTML = capabilityHtml;

    // Thinking effort facets
    let thinkingHtml = "";
    for (const level of EFFORT_LEVELS) {
      const count = thinkingBase.filter((model) => (model.thinking_levels || []).includes(level)).length;
      thinkingHtml += filterOptionHtml({
        group: "thinkingLevels",
        value: level,
        label: effortLabel(level),
        count,
        checked: state.thinkingLevels.includes(level),
        focusKey: `thinking:${level}`,
      });
    }
    byId("filter-thinking").innerHTML = thinkingHtml;

    // Input modality facets
    let inputsHtml = "";
    for (const modality of INPUT_OPTIONS) {
      const count = inputBase.filter((model) => (model.input_modalities || []).includes(modality)).length;
      inputsHtml += filterOptionHtml({
        group: "inputs",
        value: modality,
        label: modalityLabel(modality),
        count,
        checked: state.inputs.includes(modality),
        focusKey: `input:${modality}`,
      });
    }
    byId("filter-inputs").innerHTML = inputsHtml;

    // Context window facets
    let contextHtml = "";
    for (const option of CONTEXT_OPTIONS) {
      const count = option.min === 0 ? contextBase.length : contextBase.filter((model) => numberOr(model.context_length) >= option.min).length;
      contextHtml += filterOptionHtml({
        type: "radio",
        name: "context-filter",
        group: "context",
        value: option.value,
        label: option.label,
        count,
        checked: state.context === option.value,
        focusKey: `context:${option.value}`,
      });
    }
    byId("filter-context").innerHTML = contextHtml;

    // The filter panel rebuilds its own controls; return focus to the matching control.
    if (focusKey) {
      const target = findByFocusKey(panel, focusKey);
      if (target) target.focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------------------
  // Result cards and rows
  // ---------------------------------------------------------------------------

  /** @param {Model} model */
  function renderCard(model) {
    const id = escapeHtml(model.id);
    const title = escapeHtml(model.short_name);
    const provider = escapeHtml(model.provider_name);
    const saved = state.favorites.includes(model.id);
    const compared = state.compare.includes(model.id);
    const freeClass = model.pricing_mode === "free" ? " model-card--free" : "";
    return `
      <article class="model-card${freeClass}" data-model-id="${id}">
        <header class="model-card__head">
          <div class="model-card__top">
            <span class="provider-chip" title="${provider}"><span class="provider-glyph" aria-hidden="true">${escapeHtml(providerGlyph(model.provider_name))}</span><span class="provider-chip__name">${provider}</span></span>
            ${pricingBadge(model)}
          </div>
          <button type="button" class="icon-btn icon-btn--tiny favorite-btn" data-action="favorite" data-model-id="${id}" data-focus-key="fav:${id}" aria-pressed="${saved}" aria-label="${saved ? "Remove" : "Save"} ${title} ${saved ? "from" : "to"} your library" title="${saved ? "Remove from library" : "Save to library"}">${icon("star")}</button>
          <h3 class="model-card__title"><button type="button" class="model-link" data-action="open" data-model-id="${id}" data-focus-key="open:${id}"><span class="model-link__text">${title}</span></button></h3>
          <div class="model-id-row">
            <code class="model-id" title="${id}">${id}</code>
            <button type="button" class="icon-btn icon-btn--tiny copy-btn" data-action="copy-id" data-model-id="${id}" data-focus-key="copy:${id}" aria-label="Copy model ID ${id}" title="Copy model ID">${icon("copy")}</button>
          </div>
        </header>
        <p class="model-desc">${escapeHtml(descriptionText(model))}</p>
        <dl class="spec-row">
          <div class="spec"><dt>Context</dt><dd title="${formatInt(model.context_length)} tokens">${escapeHtml(formatCompact(model.context_length))}</dd></div>
          <div class="spec"><dt>Max output</dt><dd title="${formatInt(model.max_output_tokens)} tokens">${escapeHtml(formatCompact(model.max_output_tokens))}</dd></div>
          <div class="spec"><dt>Thinking</dt><dd title="${escapeHtml(thinkingFullText(model))}">${escapeHtml(thinkingSummary(model))}</dd></div>
          <div class="spec"><dt>Input</dt><dd title="${escapeHtml(modalitiesText(model.input_modalities))}">${escapeHtml(modalitiesText(model.input_modalities))}</dd></div>
        </dl>
        ${cardPriceHtml(model)}
        <div class="tag-row">${cardTags(model)}</div>
        <footer class="model-card__foot">
          <span class="provider-count">${escapeHtml(providerCountText(model.provider_count))}</span>
          <button type="button" class="compare-btn" data-action="compare" data-model-id="${id}" data-focus-key="cmp:${id}" aria-pressed="${compared}" aria-label="${compared ? "Remove" : "Add"} ${title} ${compared ? "from" : "to"} comparison">${icon(compared ? "check" : "plus")}<span class="compare-label">${compared ? "Added" : "Compare"}</span></button>
        </footer>
      </article>`;
  }

  /** @param {Model} model */
  function tableInputPrice(model) {
    if (model.pricing_mode === "free") return "Free";
    if (model.pricing_mode === "variable") return "Variable";
    if (model.pricing_basis === "request") {
      const request = model.pricing ? model.pricing.request : null;
      return request == null ? "Per request" : `${formatMoney(request)} / req`;
    }
    const prompt = model.pricing ? model.pricing.prompt : null;
    return prompt == null ? "—" : formatMoney(prompt);
  }

  /** @param {Model} model */
  function tableOutputPrice(model) {
    if (model.pricing_mode === "free") return "Free";
    if (model.pricing_mode === "variable") return "Variable";
    if (model.pricing_basis === "request") return "—";
    const completion = model.pricing ? model.pricing.completion : null;
    return completion == null ? "—" : formatMoney(completion);
  }

  /** @param {Model} model */
  function renderTableRow(model) {
    const id = escapeHtml(model.id);
    const title = escapeHtml(model.short_name);
    const provider = escapeHtml(model.provider_name);
    const saved = state.favorites.includes(model.id);
    const compared = state.compare.includes(model.id);
    return `
      <tr data-model-id="${id}">
        <td class="table-model">
          <button type="button" class="table-model__name" data-action="open" data-model-id="${id}" data-focus-key="open:${id}">${title}</button>
          <div class="table-id-row">
            <code class="table-id" title="${id}">${id}</code>
            <button type="button" class="icon-btn icon-btn--tiny copy-btn" data-action="copy-id" data-model-id="${id}" data-focus-key="copy:${id}" aria-label="Copy model ID ${id}" title="Copy model ID">${icon("copy")}</button>
          </div>
        </td>
        <td><span class="provider-chip" title="${provider}"><span class="provider-glyph" aria-hidden="true">${escapeHtml(providerGlyph(model.provider_name))}</span><span class="provider-chip__name">${provider}</span></span></td>
        <td class="num table-num" title="${formatInt(model.context_length)} tokens">${escapeHtml(formatCompact(model.context_length))}</td>
        <td><span class="table-thinking" title="${escapeHtml(thinkingFullText(model))}">${escapeHtml(thinkingSummary(model))}</span></td>
        <td class="num table-num">${escapeHtml(tableInputPrice(model))}</td>
        <td class="num table-num">${escapeHtml(tableOutputPrice(model))}</td>
        <td><div class="table-tags">${cardTags(model)}</div></td>
        <td>
          <div class="table-actions">
            <button type="button" class="icon-btn favorite-btn" data-action="favorite" data-model-id="${id}" data-focus-key="fav:${id}" aria-pressed="${saved}" aria-label="${saved ? "Remove" : "Save"} ${title} ${saved ? "from" : "to"} your library" title="${saved ? "Remove from library" : "Save to library"}">${icon("star")}</button>
            <button type="button" class="compare-btn" data-action="compare" data-model-id="${id}" data-focus-key="cmp:${id}" aria-pressed="${compared}" aria-label="${compared ? "Remove" : "Add"} ${title} ${compared ? "from" : "to"} comparison">${icon(compared ? "check" : "plus")}<span class="compare-label">Compare</span></button>
          </div>
        </td>
      </tr>`;
  }

  // ---------------------------------------------------------------------------
  // Active filter chips and results chrome
  // ---------------------------------------------------------------------------

  function activeChipDefinitions() {
    /** @type {{key: string, label: string}[]} */
    const chips = [];
    if (state.provider !== "all") chips.push({ key: "provider", label: `Provider: ${providerLabel(state.provider)}` });
    if (state.pricing !== "all") {
      const pricing = PRICING_OPTIONS.find((option) => option.value === state.pricing);
      chips.push({ key: "pricing", label: `Pricing: ${pricing ? pricing.label : state.pricing}` });
    }
    if (state.favoritesOnly) chips.push({ key: "favoritesOnly", label: "Favorites only" });
    for (const key of state.capabilities) chips.push({ key: `capability:${key}`, label: `Capability: ${CAPABILITY_LABELS[key] || key}` });
    for (const value of state.inputs) chips.push({ key: `input:${value}`, label: `Input: ${modalityLabel(value)}` });
    for (const level of state.thinkingLevels) chips.push({ key: `thinking:${level}`, label: `Thinking: ${effortLabel(level)}` });
    if (state.context !== "any") {
      const context = CONTEXT_OPTIONS.find((option) => option.value === state.context);
      chips.push({ key: "context", label: `Context: ${context ? context.label : state.context}` });
    }
    return chips;
  }

  function renderActiveChips() {
    const container = byId("active-filters");
    const chips = activeChipDefinitions();
    if (!chips.length) {
      container.innerHTML = "";
      return;
    }
    let html = "";
    for (const chip of chips) {
      html += `
        <span class="filter-chip">
          <span class="filter-chip__label">${escapeHtml(chip.label)}</span>
          <button type="button" class="filter-chip__x" data-chip-remove="${escapeHtml(chip.key)}" data-focus-key="chip:${escapeHtml(chip.key)}" aria-label="Remove filter ${escapeHtml(chip.label)}" title="Remove filter">${icon("x")}</button>
        </span>`;
    }
    html += `<button type="button" class="chip-clear-all" data-chip-clear-all data-focus-key="chip:clear-all">Clear all</button>`;
    container.innerHTML = html;
  }

  function summaryText(matching, shown) {
    const total = catalog.models.length;
    if (matching === 0) return `0 of ${formatInt(total)} models match`;
    if (matching === total) return `Showing ${formatInt(shown)} of ${formatInt(total)} models`;
    return `Showing ${formatInt(shown)} of ${formatInt(matching)} matching models · ${formatInt(total)} total`;
  }

  /** @type {"clear-all"|"show-all"} */
  let emptyPrimaryMode = "clear-all";

  function configureEmptyState() {
    const title = byId("empty-title");
    const message = byId("empty-message");
    const primary = byId("empty-primary-btn");
    const secondary = byId("empty-secondary-btn");
    const otherFiltersActive = countActiveFilters() > 0;

    if (state.favoritesOnly && state.favorites.length === 0) {
      title.textContent = "Your library is empty";
      message.textContent = "Star any model to keep it here. Saved favorites stay in this browser.";
      primary.textContent = "Show all models";
      emptyPrimaryMode = "show-all";
      secondary.hidden = true;
      return;
    }

    title.textContent = "No models match";
    if (state.q) {
      message.textContent = `Nothing matches “${state.q}”${otherFiltersActive ? " with the current filters" : ""}. Try a shorter search or loosen a filter.`;
    } else {
      message.textContent = "Try removing a filter or widening the context window.";
    }
    primary.textContent = "Clear all filters";
    emptyPrimaryMode = "clear-all";
    secondary.hidden = !(state.q && otherFiltersActive);
    secondary.textContent = "Clear search";
  }

  function updateFilterChrome() {
    const activeCount = countActiveFilters();
    for (const id of ["active-filter-count", "mobile-filter-count"]) {
      const badge = byId(id);
      badge.textContent = String(activeCount);
      badge.hidden = activeCount === 0;
    }
    byId("filter-reset-btn").disabled = !(state.q || activeCount > 0);

    const exportButton = byId("export-btn");
    const hasResults = currentFiltered.length > 0;
    exportButton.disabled = !hasResults;
    exportButton.title = hasResults ? "Copy or download matching models" : "No matching models to export";
    if (!hasResults) closeExportMenu(false);
    updateExportHints();
  }

  function renderResults() {
    const total = catalog.models.length;
    const region = byId("results-region");
    const grid = byId("results-grid");
    const tableWrap = byId("results-table-wrap");
    const tbody = byId("results-tbody");
    const loadMoreWrap = byId("load-more-wrap");
    const emptyState = byId("empty-state");

    if (!total) {
      currentFiltered = [];
      currentVisible = [];
      emptyState.hidden = true;
      renderActiveChips();
      updateFilterChrome();
      return;
    }

    const filtered = sortModels(filterModels(catalog.models, state), state.sort);
    if (visibleCount <= 0) resetVisibleCount();
    if (visibleCount < filtered.length) {
      // Keep a user's "show more" progress if they toggle a favorite, but clamp to valid page sizes on view changes.
      const page = PAGE_SIZE[state.view];
      if (visibleCount < page) visibleCount = page;
    }
    const visible = filtered.slice(0, visibleCount);
    currentFiltered = filtered;
    currentVisible = visible;

    byId("error-state").hidden = true;
    byId("skeleton-grid").hidden = true;

    if (!filtered.length) {
      region.hidden = true;
      region.setAttribute("aria-busy", "false");
      grid.hidden = true;
      grid.innerHTML = "";
      tableWrap.hidden = true;
      tbody.innerHTML = "";
      loadMoreWrap.hidden = true;
      emptyState.hidden = false;
      configureEmptyState();
      byId("results-summary").textContent = summaryText(0, 0);
      renderActiveChips();
      updateFilterChrome();
      return;
    }

    emptyState.hidden = true;
    region.hidden = false;
    region.setAttribute("aria-busy", "false");
    grid.hidden = state.view !== "grid";
    tableWrap.hidden = state.view !== "list";

    if (state.view === "grid") {
      grid.innerHTML = visible.map(renderCard).join("");
    } else {
      grid.innerHTML = "";
      tbody.innerHTML = visible.map(renderTableRow).join("");
    }

    const remaining = filtered.length - visible.length;
    if (remaining > 0) {
      loadMoreWrap.hidden = false;
      byId("load-more-btn").disabled = false;
      byId("load-more-hint").textContent = `${formatInt(visible.length)} of ${formatInt(filtered.length)} shown · ${formatInt(remaining)} more`;
    } else {
      loadMoreWrap.hidden = true;
    }

    byId("results-summary").textContent = summaryText(filtered.length, visible.length);
    byId("table-caption").textContent = `Models matching the current filters (${formatInt(filtered.length)})`;
    renderActiveChips();
    updateFilterChrome();
  }

  function renderAll() {
    renderFilterControls();
    renderResults();
  }

  // ---------------------------------------------------------------------------
  // Model dossier (detail drawer)
  // ---------------------------------------------------------------------------

  /** @param {string} label @param {string} valueHtml */
  function metaRowHtml(label, valueHtml) {
    return `<div class="meta-row"><dt>${escapeHtml(label)}</dt><dd>${valueHtml}</dd></div>`;
  }

  /** @param {boolean} value */
  function yesNo(value) {
    return value ? "Yes" : "No";
  }

  /** @param {Model} model */
  function detailPricingCallout(model) {
    if (model.pricing_mode === "variable") {
      return `<div class="callout callout--warn">${icon("alert-triangle")}<span><strong>Variable pricing.</strong> The gateway routes each request to a compatible model and bills that model’s going rate. Rates below are not fixed until a route is chosen.</span></div>`;
    }
    if (model.pricing_mode === "free") {
      return `<div class="callout callout--accent">${icon("sparkles")}<span><strong>Free to use.</strong> No token charges are listed for this model${(model.pricing && model.pricing.request) ? " beyond any listed per-request rate" : ""}.</span></div>`;
    }
    if (model.pricing_basis === "request") {
      return `<div class="callout">${icon("info")}<span><strong>Per-request billing.</strong> This model is charged for each request rather than per token, so token columns are not applicable.</span></div>`;
    }
    return `<div class="callout">${icon("info")}<span>Prices are in USD. Token rates are shown per 1M tokens; request and web-search rates are per unit.</span></div>`;
  }

  /** @param {Model} model */
  function detailRatesHtml(model) {
    const pricing = model.pricing || {};
    const variable = model.pricing_mode === "variable";
    const rates = [
      { label: "Input", value: pricing.prompt, unit: "/ 1M tokens" },
      { label: "Output", value: pricing.completion, unit: "/ 1M tokens" },
      { label: "Cache read", value: pricing.cache_read, unit: "/ 1M tokens" },
      { label: "Cache write", value: pricing.cache_write, unit: "/ 1M tokens" },
      { label: "Internal reasoning", value: pricing.internal_reasoning, unit: "/ 1M tokens" },
      { label: "Image input", value: pricing.image, unit: "/ 1M tokens" },
      { label: "Request", value: pricing.request, unit: "/ request" },
      { label: "Web search", value: pricing.web_search, unit: "/ search" },
    ];
    return rates.map((rate) => {
      const available = !variable && rate.value != null && Number.isFinite(rate.value);
      if (!available) {
        return `<div class="rate"><dt>${escapeHtml(rate.label)}</dt><dd class="is-empty">—</dd></div>`;
      }
      return `<div class="rate"><dt>${escapeHtml(rate.label)}</dt><dd>${escapeHtml(formatMoney(rate.value))}<span class="rate-unit">${escapeHtml(rate.unit)}</span></dd></div>`;
    }).join("");
  }

  /** @param {Model} model */
  function detailThinkingHtml(model) {
    const levels = Array.isArray(model.thinking_levels) ? model.thinking_levels : [];
    const toggles = Array.isArray(model.thinking_toggles) ? model.thinking_toggles : [];
    let html = "";
    if (levels.length) {
      const steps = EFFORT_LEVELS.map((level) => {
        const supported = levels.includes(level);
        return `<span class="ladder-step${supported ? " is-on" : ""}" role="listitem" aria-label="${escapeHtml(effortLabel(level))}${supported ? " supported" : " not supported"}"><span class="ladder-step__dot" aria-hidden="true"></span>${escapeHtml(effortLabel(level))}</span>`;
      }).join("");
      html += `<div class="ladder" role="list" aria-label="Thinking effort levels">${steps}</div>`;
    }
    if (toggles.length) {
      const toggleChips = toggles.map((toggle) => `<span class="tag tag--accent">${escapeHtml(toggleLabel(toggle))}</span>`).join("");
      html += `<div class="subhead">${levels.length ? "Variant toggles" : "Thinking modes"}</div><div class="pill-row">${toggleChips}</div>`;
    }
    if (!html) {
      html = `<p class="detail-empty">${model.reasoning ? "Reasoning is supported, but no explicit effort levels or variant toggles are published." : "No reasoning controls are advertised for this model."}</p>`;
    }
    return html;
  }

  /** @param {Model} model */
  function detailCapabilitiesHtml(model) {
    const items = [
      ["Reasoning", Boolean(model.reasoning)],
      ["Tools & functions", hasCapability(model, "tools")],
      ["Structured outputs", hasCapability(model, "structured_outputs")],
      ["Web search", hasCapability(model, "web_search")],
      ["Prompt caching", hasCapability(model, "prompt_caching")],
      ["Vision (image input)", hasCapability(model, "vision")],
      ["Parallel tools", hasCapability(model, "parallel_tools")],
    ];
    let html = `<div class="cap-list">${items.map(([label, active]) => `
      <div class="cap-item ${active ? "is-on" : "is-off"}">
        <span class="cap-item__icon" aria-hidden="true">${icon(active ? "check" : "minus")}</span>
        <span>${escapeHtml(label)}</span>
        <span class="cap-item__state">${active ? "Yes" : "No"}</span>
      </div>`).join("")}</div>`;
    const parameters = Array.isArray(model.supported_parameters) ? model.supported_parameters : [];
    html += `<div class="subhead">Supported parameters</div>`;
    html += parameters.length
      ? `<div class="pill-row">${parameters.map((parameter) => `<span class="param-chip">${escapeHtml(parameter)}</span>`).join("")}</div>`
      : `<p class="detail-empty">No supported parameters are published.</p>`;
    return html;
  }

  /** @param {Model} model */
  function detailSignalsHtml(model) {
    const signals = model.signals || {};
    const chips = [];
    if (typeof signals.terminal_bench_score === "number") {
      chips.push(`<span class="param-chip">Terminal-Bench: ${escapeHtml(trimZeros(signals.terminal_bench_score, 2))}</span>`);
    }
    if (typeof signals.terminal_bench_avg_cost_usd === "number") {
      chips.push(`<span class="param-chip">Avg. attempt cost: ${escapeHtml(formatMoney(signals.terminal_bench_avg_cost_usd))}</span>`);
    }
    if (typeof signals.enkrypt_risk_score === "number") {
      chips.push(`<span class="param-chip">Enkrypt risk score: ${escapeHtml(trimZeros(signals.enkrypt_risk_score, 2))}</span>`);
    }
    return chips.length ? chips.join("") : `<span class="detail-empty">No benchmark signals are published.</span>`;
  }

  /** @param {Model} model */
  function detailMetadataHtml(model) {
    const rows = [];
    if (model.canonical_slug) rows.push(metaRowHtml("Canonical slug", `<code>${escapeHtml(model.canonical_slug)}</code>`));
    if (model.alias_target) rows.push(metaRowHtml("Alias target", `<code>${escapeHtml(model.alias_target)}</code>`));
    if (model.auto_routing_models && model.auto_routing_models.length) {
      rows.push(metaRowHtml("Auto-routing pool", `<div class="pill-row">${model.auto_routing_models.map((item) => `<span class="param-chip">${escapeHtml(item)}</span>`).join("")}</div>`));
    }
    const providers = Array.isArray(model.inference_providers) ? model.inference_providers : [];
    rows.push(metaRowHtml("Inference providers", providers.length
      ? `<div class="pill-row">${providers.map((provider) => `<span class="param-chip">${escapeHtml(provider)}</span>`).join("")}</div>`
      : `<span class="detail-empty">Not published.</span>`));
    rows.push(metaRowHtml("Benchmark signals", detailSignalsHtml(model)));
    rows.push(metaRowHtml("Moderation flag", model.is_moderated ? "Moderated" : "Not flagged as moderated"));
    rows.push(metaRowHtml("Prompt training", model.may_train_on_prompts ? "May train on prompts" : "Not flagged for training on prompts"));
    if (model.expiration_date && model.expiration_date !== model.retirement_date) {
      rows.push(metaRowHtml("Expiration date", escapeHtml(formatDate(model.expiration_date))));
    }
    if (model.retires_on && model.retires_on !== model.retirement_date) {
      rows.push(metaRowHtml("Retires on", escapeHtml(formatDate(model.retires_on))));
    }
    return `<dl class="meta-list">${rows.join("")}</dl>`;
  }

  /** @param {Model} model */
  function detailRawExtrasHtml(model) {
    let html = "";
    if (model.default_parameters && typeof model.default_parameters === "object" && Object.keys(model.default_parameters).length) {
      html += `<details class="raw-details"><summary>Default parameters</summary><pre>${escapeHtml(JSON.stringify(model.default_parameters, null, 2))}</pre></details>`;
    }
    if (model.per_request_limits && typeof model.per_request_limits === "object" && Object.keys(model.per_request_limits).length) {
      html += `<details class="raw-details"><summary>Per-request limits</summary><pre>${escapeHtml(JSON.stringify(model.per_request_limits, null, 2))}</pre></details>`;
    }
    return html;
  }

  /** @param {string} id */
  function renderDetail(id) {
    const model = modelById.get(id);
    if (!model) return false;
    const idAttr = escapeHtml(model.id);
    const title = escapeHtml(model.short_name);
    const provider = escapeHtml(model.provider_name);
    const saved = state.favorites.includes(model.id);
    const compared = state.compare.includes(model.id);
    const retirement = model.retirement_date
      ? `<span class="badge">Retires ${escapeHtml(formatDate(model.retirement_date))}</span>`
      : "";
    const overviewFacts = [
      ["Context window", `${escapeHtml(formatCompact(model.context_length))} <small>${escapeHtml(formatInt(model.context_length))} tokens</small>`],
      ["Max output", `${escapeHtml(formatCompact(model.max_output_tokens))} <small>${escapeHtml(formatInt(model.max_output_tokens))} tokens</small>`],
      ["Input modalities", escapeHtml(modalitiesText(model.input_modalities))],
      ["Output modalities", escapeHtml(modalitiesText(model.output_modalities))],
      ["Released", escapeHtml(formatDate(model.created))],
      ["Retirement", escapeHtml(model.retirement_date ? formatDate(model.retirement_date) : "Not scheduled")],
      ["Tokenizer", escapeHtml(model.tokenizer || "Not listed")],
      ["Inference providers", escapeHtml(providerCountText(model.provider_count))],
    ];

    const body = byId("detail-body");
    body.innerHTML = `
      <div class="detail-topline">
        <span class="provider-chip" title="${provider}"><span class="provider-glyph" aria-hidden="true">${escapeHtml(providerGlyph(model.provider_name))}</span><span class="provider-chip__name">${provider}</span></span>
        ${pricingBadge(model)}
        ${retirement}
      </div>
      <h2 class="detail-title" id="model-dialog-title">${title}</h2>
      <div class="detail-id-row">
        <code class="detail-id">${idAttr}</code>
        <button type="button" class="icon-btn icon-btn--tiny copy-btn" data-action="copy-id" data-model-id="${idAttr}" data-focus-key="detail:copy-id" aria-label="Copy model ID ${idAttr}" title="Copy model ID">${icon("copy")}</button>
      </div>
      <p class="detail-desc">${escapeHtml(descriptionText(model))}</p>
      <div class="detail-actions">
        <button type="button" class="btn btn-outline" data-action="favorite" data-model-id="${idAttr}" data-focus-key="fav:${idAttr}" aria-pressed="${saved}">${icon("star")} <span>${saved ? "Saved to library" : "Save to library"}</span></button>
      </div>

      <section class="detail-section" aria-labelledby="detail-overview-title">
        <h3 class="detail-section__title" id="detail-overview-title">${icon("layers")} Overview</h3>
        <dl class="fact-grid">
          ${overviewFacts.map(([label, value]) => `<div class="fact"><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`).join("")}
        </dl>
      </section>

      <section class="detail-section" aria-labelledby="detail-pricing-title">
        <h3 class="detail-section__title" id="detail-pricing-title">${icon("braces")} Pricing <span class="detail-section__note">USD</span></h3>
        ${detailPricingCallout(model)}
        <dl class="rate-grid">${detailRatesHtml(model)}</dl>
      </section>

      <section class="detail-section" aria-labelledby="detail-thinking-title">
        <h3 class="detail-section__title" id="detail-thinking-title">${icon("sparkles")} Thinking</h3>
        ${detailThinkingHtml(model)}
      </section>

      <section class="detail-section" aria-labelledby="detail-capabilities-title">
        <h3 class="detail-section__title" id="detail-capabilities-title">${icon("wrench")} Capabilities</h3>
        ${detailCapabilitiesHtml(model)}
      </section>

      <section class="detail-section" aria-labelledby="detail-metadata-title">
        <h3 class="detail-section__title" id="detail-metadata-title">${icon("server")} Routing &amp; metadata</h3>
        ${detailMetadataHtml(model)}
        ${detailRawExtrasHtml(model)}
      </section>`;

    byId("detail-footer").innerHTML = `
      <button type="button" class="btn btn-outline" data-action="copy-json" data-model-id="${idAttr}" data-focus-key="detail:copy-json">${icon("braces")} <span>Copy JSON</span></button>
      <button type="button" class="btn btn-accent" data-action="compare" data-model-id="${idAttr}" data-focus-key="cmp:${idAttr}" aria-pressed="${compared}">${icon(compared ? "check" : "columns")} <span>${compared ? "In comparison" : "Compare"}</span></button>`;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Comparison dialog
  // ---------------------------------------------------------------------------

  /** @param {Model} model */
  function compareColumnHead(model) {
    const id = escapeHtml(model.id);
    const title = escapeHtml(model.short_name);
    const provider = escapeHtml(model.provider_name);
    return `
      <div class="compare-head">
        <div class="compare-head__top">
          <span class="provider-chip" title="${provider}"><span class="provider-glyph" aria-hidden="true">${escapeHtml(providerGlyph(model.provider_name))}</span><span class="provider-chip__name">${provider}</span></span>
          <button type="button" class="icon-btn icon-btn--tiny compare-remove" data-action="compare-remove" data-model-id="${id}" data-focus-key="compare:remove:${id}" aria-label="Remove ${title} from comparison" title="Remove from comparison">${icon("x")}</button>
        </div>
        <div class="compare-head__title">${title}</div>
        <div class="compare-head__idrow">
          <code class="compare-head__id" title="${id}">${id}</code>
          <button type="button" class="icon-btn icon-btn--tiny copy-btn" data-action="copy-id" data-model-id="${id}" data-focus-key="compare:copy:${id}" aria-label="Copy model ID ${id}" title="Copy model ID">${icon("copy")}</button>
        </div>
        <div>${pricingBadge(model)}</div>
      </div>`;
  }

  /** @param {boolean} value */
  function flagHtml(value) {
    return value
      ? `<span class="cell-flag cell-flag--yes">${icon("check")}Yes</span>`
      : `<span class="cell-flag cell-flag--no">${icon("minus")}No</span>`;
  }

  /**
   * @param {string} label
   * @param {string[]} cells
   * @param {{numeric?: boolean, values?: (number|null)[], mode?: "min"|"max", badge?: string}} [options]
   */
  function compareRowHtml(label, cells, options) {
    const config = options || {};
    /** @type {Set<number>} */
    let best = new Set();
    if (config.mode && Array.isArray(config.values)) {
      const valid = config.values
        .map((value, index) => ({ value, index }))
        .filter((item) => item.value != null && Number.isFinite(item.value));
      if (valid.length >= 2) {
        const numbers = valid.map((item) => /** @type {number} */ (item.value));
        const bestValue = config.mode === "min" ? Math.min(...numbers) : Math.max(...numbers);
        const worstValue = config.mode === "min" ? Math.max(...numbers) : Math.min(...numbers);
        if (bestValue !== worstValue) {
          best = new Set(valid.filter((item) => item.value === bestValue).map((item) => item.index));
        }
      }
    }
    const cellsHtml = cells.map((cell, index) => {
      const classes = ["compare-cell"];
      if (config.numeric) classes.push("is-number");
      if (best.has(index)) classes.push("is-best");
      const badge = best.has(index) && config.badge ? `<span class="best-badge">${escapeHtml(config.badge)}</span>` : "";
      return `<td class="${classes.join(" ")}">${cell}${badge}</td>`;
    }).join("");
    return `<tr><th scope="row" class="row-label">${escapeHtml(label)}</th>${cellsHtml}</tr>`;
  }

  function renderCompareDialog() {
    const body = byId("compare-body");
    const subtitle = byId("compare-dialog-subtitle");
    const models = state.compare.map((id) => modelById.get(id)).filter(Boolean);
    if (models.length < 2) {
      subtitle.textContent = "Pick at least two models to see them side by side.";
      body.innerHTML = `<p class="detail-empty">Add one more model from the catalog to start a comparison.</p>`;
      return;
    }
    subtitle.textContent = `Comparing ${formatInt(models.length)} models side by side. Best values are highlighted.`;
    const inputValues = models.map(inputPriceValue);
    const outputValues = models.map(outputPriceValue);
    const requestValues = models.map((model) => (model.pricing && typeof model.pricing.request === "number" ? model.pricing.request : null));
    const contextValues = models.map((model) => numberOr(model.context_length, 0));
    const outputTokenValues = models.map((model) => numberOr(model.max_output_tokens, 0));
    const providerValues = models.map((model) => numberOr(model.provider_count, 0));

    const priceDisplay = (model, value, variableText) => {
      if (value != null) return escapeHtml(formatMoney(value));
      return model.pricing_mode === "variable" ? escapeHtml(variableText) : "—";
    };

    const rows = [];
    rows.push(compareRowHtml("Pricing", models.map((model) => pricingBadge(model))));
    rows.push(compareRowHtml("Input price", models.map((model, index) => priceDisplay(model, inputValues[index], "Variable")), { numeric: true, values: inputValues, mode: "min", badge: "Lowest" }));
    rows.push(compareRowHtml("Output price", models.map((model, index) => priceDisplay(model, outputValues[index], "Variable")), { numeric: true, values: outputValues, mode: "min", badge: "Lowest" }));
    rows.push(compareRowHtml("Request price", models.map((model, index) => priceDisplay(model, requestValues[index], "—")), { numeric: true, values: requestValues, mode: "min", badge: "Lowest" }));
    rows.push(compareRowHtml("Context window", models.map((model) => escapeHtml(formatCompact(model.context_length))), { numeric: true, values: contextValues.map((value) => (value > 0 ? value : null)), mode: "max", badge: "Largest" }));
    rows.push(compareRowHtml("Max output", models.map((model) => escapeHtml(formatCompact(model.max_output_tokens))), { numeric: true, values: outputTokenValues.map((value) => (value > 0 ? value : null)), mode: "max", badge: "Largest" }));
    rows.push(compareRowHtml("Thinking levels", models.map((model) => escapeHtml((model.thinking_levels || []).length ? (model.thinking_levels || []).map(effortLabel).join(" · ") : "—"))));
    rows.push(compareRowHtml("Thinking toggles", models.map((model) => escapeHtml((model.thinking_toggles || []).length ? (model.thinking_toggles || []).map(toggleLabel).join(" · ") : "—"))));
    rows.push(compareRowHtml("Reasoning", models.map((model) => flagHtml(Boolean(model.reasoning)))));
    rows.push(compareRowHtml("Tools", models.map((model) => flagHtml(hasCapability(model, "tools")))));
    rows.push(compareRowHtml("Structured outputs", models.map((model) => flagHtml(hasCapability(model, "structured_outputs")))));
    rows.push(compareRowHtml("Web search", models.map((model) => flagHtml(hasCapability(model, "web_search")))));
    rows.push(compareRowHtml("Prompt caching", models.map((model) => flagHtml(hasCapability(model, "prompt_caching")))));
    rows.push(compareRowHtml("Vision", models.map((model) => flagHtml(hasCapability(model, "vision")))));
    rows.push(compareRowHtml("Parallel tools", models.map((model) => flagHtml(hasCapability(model, "parallel_tools")))));
    rows.push(compareRowHtml("Input modalities", models.map((model) => escapeHtml(modalitiesText(model.input_modalities)))));
    rows.push(compareRowHtml("Output modalities", models.map((model) => escapeHtml(modalitiesText(model.output_modalities)))));
    rows.push(compareRowHtml("Inference providers", models.map((model) => escapeHtml(formatInt(model.provider_count))), { numeric: true, values: providerValues.map((value) => (value > 0 ? value : null)), mode: "max", badge: "Most" }));
    rows.push(compareRowHtml("Released", models.map((model) => escapeHtml(formatDate(model.created)))));
    rows.push(compareRowHtml("Retirement", models.map((model) => escapeHtml(model.retirement_date ? formatDate(model.retirement_date) : "—"))));

    const minWidth = 156 + models.length * 222;
    body.innerHTML = `
      <div class="compare-scroll">
        <table class="compare-table" style="min-width: ${minWidth}px">
          <caption class="visually-hidden">Side-by-side comparison of selected models</caption>
          <thead>
            <tr>
              <th scope="col" class="row-label">Model</th>
              ${models.map((model) => `<th scope="col" class="compare-col">${compareColumnHead(model)}</th>`).join("")}
            </tr>
          </thead>
          <tbody>${rows.join("")}</tbody>
        </table>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Announcements, toasts, and clipboard
  // ---------------------------------------------------------------------------

  let announceTimer = 0;

  /**
   * Move the toast region into the top-most open dialog so notifications render
   * in the top layer above the modal and its backdrop.
   */
  function syncToastLayer() {
    const region = byId("toast-region");
    const openDialogs = Array.from(document.querySelectorAll("dialog[open]"));
    const topDialog = openDialogs.length ? openDialogs[openDialogs.length - 1] : null;
    const target = topDialog || document.body;
    if (region.parentElement !== target) target.appendChild(region);
  }

  /** @param {string} message */
  function announce(message) {
    const openDialogs = Array.from(document.querySelectorAll("dialog[open]"));
    const topDialog = openDialogs.length ? openDialogs[openDialogs.length - 1] : null;
    const localRegion = topDialog ? topDialog.querySelector('[id$="-status"]') : null;
    const region = localRegion || byId("live-region");
    window.clearTimeout(announceTimer);
    region.textContent = "";
    announceTimer = window.setTimeout(() => {
      region.textContent = message;
    }, 40);
  }

  /** @param {number} count @param {string} singular @param {string} plural */
  function pluralize(count, singular, plural) {
    return count === 1 ? singular : plural;
  }

  /**
   * @param {string} message
   * @param {"info"|"success"|"warning"|"error"} [type]
   * @param {number} [duration]
   * @param {ToastAction|null} [action]
   */
  function toast(message, type, duration, action) {
    syncToastLayer();
    const region = byId("toast-region");
    const kind = type || "info";
    const element = document.createElement("div");
    element.className = `toast toast--${kind}`;
    const iconName = kind === "success" ? "check-circle" : kind === "error" ? "alert-circle" : kind === "warning" ? "alert-triangle" : "info";
    element.innerHTML = `
      <span class="toast__icon" aria-hidden="true">${icon(iconName)}</span>
      <p class="toast__msg"></p>
      <button type="button" class="toast__close" aria-label="Dismiss notification">${icon("x")}</button>`;
    const messageNode = element.querySelector(".toast__msg");
    if (messageNode) messageNode.textContent = message;

    while (region.children.length >= MAX_TOASTS) {
      if (region.firstElementChild) region.firstElementChild.remove();
    }

    let timer = 0;
    const dismiss = () => {
      window.clearTimeout(timer);
      if (!element.isConnected) return;
      element.classList.add("is-leaving");
      window.setTimeout(() => element.remove(), 180);
    };
    const closeButton = element.querySelector(".toast__close");
    if (closeButton) closeButton.addEventListener("click", dismiss);

    if (action && typeof action.onClick === "function") {
      const actionButton = document.createElement("button");
      actionButton.type = "button";
      actionButton.className = "toast__action";
      actionButton.textContent = action.label;
      actionButton.addEventListener("click", () => {
        window.clearTimeout(timer);
        element.remove();
        action.onClick();
      });
      const closeNode = element.querySelector(".toast__close");
      if (closeNode) element.insertBefore(actionButton, closeNode);
      else element.appendChild(actionButton);
    }

    region.appendChild(element);
    timer = window.setTimeout(dismiss, Math.max(1500, duration || 3600));
    return element;
  }

  /** @param {string} text */
  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      // Permission denied or insecure context: try the legacy path below.
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1200px";
      area.style.left = "-1200px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.focus();
      area.select();
      area.setSelectionRange(0, area.value.length);
      const succeeded = document.execCommand("copy");
      area.remove();
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
      return succeeded;
    } catch (error) {
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
      return false;
    }
  }

  /**
   * Short-lived icon/label swap. The toast and live region carry the real confirmation.
   * @param {HTMLElement|null} button
   * @param {string} [label]
   */
  function flashCopied(button, label) {
    if (!(button instanceof HTMLElement)) return;
    const existing = copyFeedback.get(button);
    if (existing) {
      window.clearTimeout(existing.timer);
      button.innerHTML = existing.html;
      button.classList.remove("is-copied");
    }
    const originalHtml = existing ? existing.html : button.innerHTML;
    const timer = window.setTimeout(() => {
      if (button.isConnected) {
        button.innerHTML = originalHtml;
        button.classList.remove("is-copied");
      }
      copyFeedback.delete(button);
    }, 1600);
    copyFeedback.set(button, { html: originalHtml, timer });
    button.innerHTML = `${icon("check")}${label ? `<span>${escapeHtml(label)}</span>` : ""}`;
    button.classList.add("is-copied");
  }

  /** @param {string} id @param {HTMLElement|null} button */
  async function copyModelId(id, button) {
    const model = modelById.get(id);
    const succeeded = await copyTextToClipboard(id);
    if (!succeeded) {
      toast("Couldn’t copy — your browser blocked clipboard access.", "error", 4200);
      return;
    }
    flashCopied(button);
    toast(`Copied model ID${model ? ` for ${model.short_name}` : ""}.`, "success", 2200);
  }

  /** @param {string} id @param {HTMLElement|null} button */
  async function copyModelJson(id, button) {
    const model = modelById.get(id);
    if (!model) return;
    const succeeded = await copyTextToClipboard(JSON.stringify(model, null, 2));
    if (!succeeded) {
      toast("Couldn’t copy — your browser blocked clipboard access.", "error", 4200);
      return;
    }
    flashCopied(button, "Copied");
    toast(`Copied JSON for ${model.short_name}.`, "success", 2400);
  }

  // ---------------------------------------------------------------------------
  // Export menu, clipboard exports, downloads
  // ---------------------------------------------------------------------------

  function updateExportHints() {
    const filteredCount = currentFiltered.length;
    const visibleCountNow = currentVisible.length;
    const hints = {
      "copy-json": `${formatInt(filteredCount)} matching ${pluralize(filteredCount, "record", "records")}`,
      "copy-ids": `${formatInt(visibleCountNow)} visible ${pluralize(visibleCountNow, "ID", "IDs")} · one per line`,
      "download-json": `kilo-models.json · ${formatInt(filteredCount)} ${pluralize(filteredCount, "record", "records")}`,
      "download-csv": `kilo-models.csv · ${formatInt(filteredCount)} ${pluralize(filteredCount, "row", "rows")}`,
    };
    document.querySelectorAll("[data-export-hint]").forEach((node) => {
      const key = /** @type {HTMLElement} */ (node).dataset.exportHint || "";
      node.textContent = hints[key] || "";
    });
  }

  function exportMenuItems() {
    return Array.from(byId("export-menu").querySelectorAll(".menu-item:not(:disabled)"));
  }

  function openExportMenu() {
    const button = byId("export-btn");
    const menu = byId("export-menu");
    if (button.disabled || !menu.hidden) return;
    updateExportHints();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const items = exportMenuItems();
    if (items.length) /** @type {HTMLElement} */ (items[0]).focus({ preventScroll: true });
  }

  /** @param {boolean} [returnFocus] */
  function closeExportMenu(returnFocus) {
    const button = byId("export-btn");
    const menu = byId("export-menu");
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (returnFocus) button.focus({ preventScroll: true });
  }

  function toggleExportMenu() {
    if (byId("export-menu").hidden) openExportMenu();
    else closeExportMenu(true);
  }

  /** @param {unknown} value */
  function csvCell(value) {
    let text = value == null ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  /** @param {Model[]} models */
  function buildCsv(models) {
    const columns = [
      "id", "name", "short_name", "provider_slug", "provider_name", "pricing_mode", "pricing_basis",
      "prompt_usd_per_1m", "completion_usd_per_1m", "cache_read_usd_per_1m", "cache_write_usd_per_1m",
      "internal_reasoning_usd_per_1m", "image_usd_per_1m", "request_usd", "web_search_usd",
      "context_length", "max_output_tokens", "reasoning", "thinking_levels", "thinking_toggles",
      "input_modalities", "output_modalities", "tools", "structured_outputs", "web_search",
      "prompt_caching", "vision", "parallel_tools", "provider_count", "created", "retirement_date",
    ];
    const lines = [columns.join(",")];
    for (const model of models) {
      const pricing = model.pricing || {};
      const flag = (key) => (hasCapability(model, key) ? "yes" : "no");
      const rate = (key) => (model.pricing_mode === "variable" ? "" : pricing[key] == null ? "" : pricing[key]);
      const row = [
        model.id,
        model.name,
        model.short_name,
        model.provider_slug,
        model.provider_name,
        model.pricing_mode,
        model.pricing_basis,
        rate("prompt"),
        rate("completion"),
        rate("cache_read"),
        rate("cache_write"),
        rate("internal_reasoning"),
        rate("image"),
        rate("request"),
        rate("web_search"),
        model.context_length,
        model.max_output_tokens,
        model.reasoning ? "yes" : "no",
        (model.thinking_levels || []).join("; "),
        (model.thinking_toggles || []).join("; "),
        (model.input_modalities || []).join("; "),
        (model.output_modalities || []).join("; "),
        flag("tools"),
        flag("structured_outputs"),
        flag("web_search"),
        flag("prompt_caching"),
        flag("vision"),
        flag("parallel_tools"),
        model.provider_count,
        model.created || "",
        model.retirement_date || "",
      ];
      lines.push(row.map(csvCell).join(","));
    }
    return `\uFEFF${lines.join("\r\n")}\r\n`;
  }

  /** @param {string} filename @param {string} content @param {string} mime */
  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /** @param {string} action */
  async function runExport(action) {
    const filtered = currentFiltered.slice();
    const visible = currentVisible.slice();
    if (!filtered.length) {
      toast("No matching models to export.", "info", 2600);
      return;
    }
    if (action === "copy-json") {
      const succeeded = await copyTextToClipboard(JSON.stringify(filtered, null, 2));
      toast(succeeded ? `Copied JSON for ${formatInt(filtered.length)} ${pluralize(filtered.length, "model", "models")}.` : "Couldn’t copy — your browser blocked clipboard access.", succeeded ? "success" : "error", succeeded ? 2800 : 4200);
    } else if (action === "copy-ids") {
      if (!visible.length) {
        toast("No visible model IDs to copy.", "info", 2600);
        return;
      }
      const succeeded = await copyTextToClipboard(visible.map((model) => model.id).join("\n"));
      toast(succeeded ? `Copied ${formatInt(visible.length)} visible ${pluralize(visible.length, "ID", "IDs")}.` : "Couldn’t copy — your browser blocked clipboard access.", succeeded ? "success" : "error", succeeded ? 2600 : 4200);
    } else if (action === "download-json") {
      downloadFile("kilo-models.json", JSON.stringify(filtered, null, 2), "application/json");
      toast(`Downloaded JSON for ${formatInt(filtered.length)} ${pluralize(filtered.length, "model", "models")}.`, "success", 2800);
    } else if (action === "download-csv") {
      downloadFile("kilo-models.csv", buildCsv(filtered), "text/csv;charset=utf-8");
      toast(`Downloaded CSV for ${formatInt(filtered.length)} ${pluralize(filtered.length, "model", "models")}.`, "success", 2800);
    }
  }

  // ---------------------------------------------------------------------------
  // Theme, search field sync, view toggle
  // ---------------------------------------------------------------------------

  /**
   * @param {"light"|"dark"} theme
   * @param {boolean} [announceChange]
   */
  function applyTheme(theme, announceChange) {
    const chosen = theme === "dark" ? "dark" : "light";
    state.theme = chosen;
    document.documentElement.dataset.theme = chosen;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", chosen === "dark" ? "#0f110d" : "#f2f1ec");
    const button = byId("theme-toggle");
    const label = chosen === "dark" ? "Switch to light theme" : "Switch to dark theme";
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    if (announceChange) announce(chosen === "dark" ? "Dark theme on." : "Light theme on.");
  }

  function syncSearchInput() {
    const input = /** @type {HTMLInputElement} */ (byId("search-input"));
    const field = input.closest(".search-field");
    if (input.value !== state.q) input.value = state.q;
    byId("search-clear-btn").hidden = state.q.length === 0;
    if (field) field.classList.toggle("has-clear", state.q.length > 0);
  }

  function syncViewButtons() {
    byId("view-grid-btn").setAttribute("aria-pressed", String(state.view === "grid"));
    byId("view-list-btn").setAttribute("aria-pressed", String(state.view === "list"));
  }

  /** @param {string} query */
  function setQuery(query) {
    const next = String(query || "").slice(0, 160);
    if (state.q === next) return;
    state.q = next;
    resetVisibleCount();
    syncSearchInput();
    saveState();
    renderResults();
  }

  function clearSearchOnly() {
    if (!state.q) return;
    state.q = "";
    resetVisibleCount();
    syncSearchInput();
    saveState();
    renderFilterControls();
    renderResults();
  }

  function clearAllFilters() {
    state.q = "";
    state.provider = "all";
    state.pricing = "all";
    state.favoritesOnly = false;
    state.inputs = [];
    state.capabilities = [];
    state.thinkingLevels = [];
    state.context = "any";
    resetVisibleCount();
    syncSearchInput();
    saveState();
    renderAll();
    announce("Search and filters cleared.");
  }

  function focusResultsRegion() {
    const region = byId("results-region");
    if (!region.hidden) region.focus({ preventScroll: true });
    else {
      const search = byId("search-input");
      if (search) search.focus({ preventScroll: true });
    }
  }

  /** @param {string} key */
  function removeFilterByKey(key) {
    if (key === "favoritesOnly") state.favoritesOnly = false;
    else if (key === "provider") state.provider = "all";
    else if (key === "pricing") state.pricing = "all";
    else if (key === "context") state.context = "any";
    else if (key.startsWith("capability:")) {
      const value = key.slice("capability:".length);
      state.capabilities = state.capabilities.filter((item) => item !== value);
    } else if (key.startsWith("input:")) {
      const value = key.slice("input:".length);
      state.inputs = state.inputs.filter((item) => item !== value);
    } else if (key.startsWith("thinking:")) {
      const value = key.slice("thinking:".length);
      state.thinkingLevels = state.thinkingLevels.filter((item) => item !== value);
    }
    resetVisibleCount();
    saveState();
    renderAll();
  }

  /** @param {"grid"|"list"} view */
  function setView(view) {
    if (view !== "grid" && view !== "list") return;
    if (state.view === view) return;
    state.view = view;
    resetVisibleCount();
    syncViewButtons();
    saveState();
    renderResults();
    announce(view === "grid" ? "Grid view on." : "Table view on.");
  }

  // ---------------------------------------------------------------------------
  // Mobile filter panel
  // ---------------------------------------------------------------------------

  function isMobileFiltersOpen() {
    return byId("filter-panel").classList.contains("is-open");
  }

  function openMobileFilters() {
    const panel = byId("filter-panel");
    panel.classList.add("is-open");
    byId("filter-scrim").hidden = false;
    byId("mobile-filter-btn").setAttribute("aria-expanded", "true");
    const closeButton = byId("filter-close-btn");
    closeButton.focus({ preventScroll: true });
  }

  /** @param {boolean} [restoreFocus] */
  function closeMobileFilters(restoreFocus) {
    const panel = byId("filter-panel");
    if (!panel.classList.contains("is-open")) return;
    panel.classList.remove("is-open");
    byId("filter-scrim").hidden = true;
    byId("mobile-filter-btn").setAttribute("aria-expanded", "false");
    if (restoreFocus !== false) byId("mobile-filter-btn").focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------------
  // Dialogs, deep links, and drawer lifecycle
  // ---------------------------------------------------------------------------

  /** @param {HTMLDialogElement} dialog */
  function openDialog(dialog) {
    document.querySelectorAll("dialog[open]").forEach((other) => {
      if (other !== dialog) /** @type {HTMLDialogElement} */ (other).close("replaced");
    });
    if (!dialog.open) dialog.showModal();
    syncToastLayer();
  }

  function isModelHash(hash) {
    return typeof hash === "string" && hash.startsWith("#model=");
  }

  /** @returns {string|null} */
  function readModelIdFromHash() {
    const hash = window.location.hash || "";
    if (!isModelHash(hash)) return null;
    const encoded = hash.slice("#model=".length);
    if (!encoded) return null;
    try {
      return decodeURIComponent(encoded);
    } catch (error) {
      return null;
    }
  }

  /** @param {string} id */
  function writeModelHash(id) {
    const next = `#model=${encodeURIComponent(id)}`;
    if (window.location.hash === next) return;
    try {
      window.history.replaceState(null, "", next);
    } catch (error) {
      // History updates can be blocked in sandboxed frames; the dialog still works without the deep link.
    }
  }

  function clearModelHash() {
    if (!isModelHash(window.location.hash)) return;
    try {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    } catch (error) {
      // Ignore history restrictions.
    }
  }

  /**
   * @param {string} id
   * @param {{fromHash?: boolean}} [options]
   */
  function openDetail(id, options) {
    const opts = options || {};
    const model = modelById.get(id);
    if (!model) {
      toast("That model isn’t in the current catalog.", "warning", 3600);
      return;
    }
    if (isMobileFiltersOpen()) closeMobileFilters(false);
    state.recent = [id, ...state.recent.filter((item) => item !== id)].slice(0, MAX_RECENT);
    saveState();
    activeDetailId = id;
    renderFilterControls();
    renderDetail(id);
    const dialog = byId("model-dialog");
    openDialog(dialog);
    if (!dialog.contains(document.activeElement)) {
      byId("detail-close-btn").focus({ preventScroll: true });
    }
    if (!opts.fromHash) writeModelHash(id);
  }

  function handleHashChange() {
    const id = readModelIdFromHash();
    const dialog = byId("model-dialog");
    if (!id) {
      if (dialog.open) dialog.close("hash");
      return;
    }
    if (!catalog.models.length) return;
    if (!modelById.has(id)) {
      toast("That model isn’t in the current catalog.", "warning", 3600);
      clearModelHash();
      return;
    }
    if (dialog.open && activeDetailId === id) return;
    openDetail(id, { fromHash: true });
  }

  function openCompareDialog() {
    const models = state.compare.map((id) => modelById.get(id)).filter(Boolean);
    if (models.length < 2) {
      toast("Select at least two models to compare.", "info", 3000);
      return;
    }
    renderCompareDialog();
    const dialog = byId("compare-dialog");
    openDialog(dialog);
    if (!dialog.contains(document.activeElement)) {
      byId("compare-close-btn").focus({ preventScroll: true });
    }
  }

  function syncDialogAfterCatalogChange() {
    const modelDialog = byId("model-dialog");
    if (modelDialog.open) {
      if (activeDetailId && modelById.has(activeDetailId)) {
        renderDetail(activeDetailId);
      } else {
        modelDialog.close("missing");
        toast("The model you were viewing is no longer in the catalog.", "warning", 4200);
      }
    }
    const compareDialog = byId("compare-dialog");
    if (compareDialog.open) {
      if (state.compare.length >= 2) renderCompareDialog();
      else {
        compareDialog.close("underflow");
        toast("Not enough compared models remain in the refreshed catalog.", "info", 3600);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Compare tray
  // ---------------------------------------------------------------------------

  function renderCompareTray() {
    const tray = byId("compare-tray");
    const items = state.compare.map((id) => modelById.get(id)).filter(Boolean);
    tray.hidden = items.length === 0;
    document.body.classList.toggle("has-tray", items.length > 0);
    byId("compare-count").textContent = String(items.length);
    const openButton = /** @type {HTMLButtonElement} */ (byId("compare-open-btn"));
    openButton.disabled = items.length < 2;
    openButton.title = items.length < 2 ? "Select at least two models to compare" : `Compare ${items.length} models side by side`;
    byId("compare-clear-btn").disabled = items.length === 0;
    byId("compare-thumbs").innerHTML = items.map((model) => {
      const id = escapeHtml(model.id);
      const title = escapeHtml(model.short_name);
      return `
        <span class="tray-thumb" title="${title}">
          <span class="tray-thumb__name">${title}</span>
          <button type="button" class="tray-thumb__remove" data-action="remove-compare" data-model-id="${id}" data-focus-key="tray:remove:${id}" aria-label="Remove ${title} from comparison">${icon("x")}</button>
        </span>`;
    }).join("");
  }

  function clearCompare() {
    if (!state.compare.length) return;
    const previousCount = state.compare.length;
    state.compare = [];
    saveState();
    if (byId("compare-dialog").open) byId("compare-dialog").close("cleared");
    renderResults();
    renderCompareTray();
    if (byId("model-dialog").open && activeDetailId) renderDetail(activeDetailId);
    focusResultsRegion();
    announce(`Comparison cleared. ${previousCount} ${pluralize(previousCount, "model", "models")} removed.`);
  }

  // ---------------------------------------------------------------------------
  // Favorites and comparison toggles
  // ---------------------------------------------------------------------------

  function refreshAfterLibraryChange() {
    renderFilterControls();
    renderResults();
    renderCompareTray();
    if (byId("model-dialog").open && activeDetailId) renderDetail(activeDetailId);
    if (byId("compare-dialog").open) renderCompareDialog();
  }

  /** @param {string} id */
  function toggleFavorite(id) {
    const model = modelById.get(id);
    if (!model) return;
    const index = state.favorites.indexOf(id);
    const wasSaved = index >= 0;
    const previousFavorites = state.favorites.slice();
    if (wasSaved) state.favorites.splice(index, 1);
    else state.favorites.push(id);
    saveState();
    withPreservedFocus(refreshAfterLibraryChange);

    if (!wasSaved) {
      toast(`Saved ${model.short_name} to your library.`, "success", 2400);
      return;
    }
    toast(`Removed ${model.short_name} from your library.`, "info", 8000, {
      label: "Undo",
      onClick: () => {
        state.favorites = previousFavorites.slice();
        saveState();
        withPreservedFocus(refreshAfterLibraryChange);
        const dialog = document.querySelector("dialog[open]");
        const restored = findByFocusKey(dialog || document, `fav:${id}`);
        if (restored) restored.focus({ preventScroll: true });
        toast("Restored to your library.", "success", 2400);
      },
    });
  }

  /** @param {string} id */
  function toggleCompare(id) {
    const model = modelById.get(id);
    if (!model) return;
    const index = state.compare.indexOf(id);
    let removed = false;
    if (index >= 0) {
      state.compare.splice(index, 1);
      removed = true;
    } else {
      if (state.compare.length >= MAX_COMPARE) {
        const message = `Comparison holds up to ${MAX_COMPARE} models. Remove one before adding ${model.short_name}.`;
        toast(message, "warning", 4000);
        announce(message);
        return;
      }
      state.compare.push(id);
    }
    saveState();
    withPreservedFocus(() => {
      renderResults();
      renderCompareTray();
      if (byId("model-dialog").open && activeDetailId) renderDetail(activeDetailId);
      if (byId("compare-dialog").open) renderCompareDialog();
    });
    const count = state.compare.length;
    announce(removed
      ? `Removed ${model.short_name} from comparison. ${count} of ${MAX_COMPARE} selected.`
      : `Added ${model.short_name} to comparison. ${count} of ${MAX_COMPARE} selected.`);
  }

  /**
   * @param {string} id
   * @param {"tray"|"compare-dialog"} source
   */
  function removeFromCompare(id, source) {
    const model = modelById.get(id);
    if (!model) return;
    const compareOpenBefore = byId("compare-dialog").open;
    state.compare = state.compare.filter((item) => item !== id);
    saveState();

    if (compareOpenBefore && state.compare.length < 2) {
      byId("compare-dialog").close("underflow");
      renderFilterControls();
      renderResults();
      renderCompareTray();
      if (byId("model-dialog").open && activeDetailId) renderDetail(activeDetailId);
      toast("Comparison needs at least two models.", "info", 3400);
      announce("Comparison closed. Add at least two models to compare.");
      if (!byId("compare-tray").hidden) {
        const openButton = /** @type {HTMLButtonElement} */ (byId("compare-open-btn"));
        if (!openButton.disabled) openButton.focus({ preventScroll: true });
        else byId("compare-clear-btn").focus({ preventScroll: true });
      } else {
        focusResultsRegion();
      }
      return;
    }

    withPreservedFocus(() => {
      renderFilterControls();
      renderResults();
      renderCompareTray();
      if (byId("model-dialog").open && activeDetailId) renderDetail(activeDetailId);
      if (compareOpenBefore) renderCompareDialog();
    });

    if (source === "tray") {
      const tray = byId("compare-tray");
      if (!tray.hidden) {
        const openButton = /** @type {HTMLButtonElement} */ (byId("compare-open-btn"));
        if (!openButton.disabled) openButton.focus({ preventScroll: true });
        else byId("compare-clear-btn").focus({ preventScroll: true });
      } else {
        focusResultsRegion();
      }
    } else if (compareOpenBefore && byId("compare-dialog").open) {
      const dialog = byId("compare-dialog");
      if (!dialog.contains(document.activeElement)) {
        const nextRemove = dialog.querySelector(".compare-remove");
        if (nextRemove instanceof HTMLElement) nextRemove.focus({ preventScroll: true });
        else byId("compare-close-btn").focus({ preventScroll: true });
      }
    }
    announce(`Removed ${model.short_name} from comparison.`);
  }

  // ---------------------------------------------------------------------------
  // Destructive confirmation with undo
  // ---------------------------------------------------------------------------

  function performClearLibrary() {
    const previous = state.favorites.slice();
    if (!previous.length) return;
    state.favorites = [];
    saveState();
    withPreservedFocus(refreshAfterLibraryChange);
    announce(`Cleared ${previous.length} saved ${pluralize(previous.length, "model", "models")}.`);

    toast(`Cleared ${formatInt(previous.length)} saved ${pluralize(previous.length, "model", "models")}.`, "info", 9000, {
      label: "Undo",
      onClick: () => {
        const current = state.favorites.slice();
        const restored = previous.filter((id) => modelById.has(id));
        state.favorites = Array.from(new Set([...current, ...restored]));
        saveState();
        withPreservedFocus(refreshAfterLibraryChange);
        toast("Saved library restored.", "success", 2600);
      },
    });
  }

  function requestClearLibrary() {
    const count = state.favorites.length;
    if (!count) return;
    pendingConfirmAction = performClearLibrary;
    byId("confirm-title").textContent = "Clear saved library?";
    byId("confirm-desc").textContent = `This removes ${formatInt(count)} saved ${pluralize(count, "model", "models")} from this browser. Filters, comparisons, and recently viewed models are kept. You can undo right after.`;
    byId("confirm-ok-btn").textContent = "Clear library";
    const dialog = byId("confirm-dialog");
    if (!dialog.open) dialog.showModal();
    syncToastLayer();
  }

  // ---------------------------------------------------------------------------
  // Status, loading, error, and catalog updates
  // ---------------------------------------------------------------------------

  /** @param {number} count */
  function skeletonCardsHtml(count) {
    let html = "";
    for (let index = 0; index < count; index += 1) {
      html += `
        <div class="skeleton-card" aria-hidden="true">
          <div class="skeleton-line skeleton-line--pill"></div>
          <div class="skeleton-line skeleton-line--title w-70"></div>
          <div class="skeleton-line w-50"></div>
          <div class="skeleton-line w-40"></div>
          <div class="skeleton-block"></div>
          <div class="skeleton-block skeleton-block--price"></div>
          <div class="skeleton-line w-70"></div>
          <div class="skeleton-foot"><div class="skeleton-line"></div><div class="skeleton-line"></div></div>
        </div>`;
    }
    return html;
  }

  function syncRefreshButton() {
    const button = /** @type {HTMLButtonElement} */ (byId("refresh-btn"));
    const busy = catalog.refreshing || (catalog.loading && catalog.models.length === 0);
    button.disabled = busy;
    button.classList.toggle("is-loading", busy);
    button.setAttribute("aria-busy", String(busy));
  }

  function updateStatus() {
    const pill = byId("gateway-status");
    const label = byId("gateway-status-text");
    const caption = byId("sync-caption");
    const banner = byId("stale-banner");
    const staleMessage = byId("stale-message");
    const models = catalog.models;
    const payload = catalog.payload || {};

    let stateName = "loading";
    let stateLabel = "Connecting";
    let captionText = "Loading the catalog…";
    let title = "Checking the Kilo gateway";

    if (catalog.error && !models.length) {
      stateName = "error";
      stateLabel = "Offline";
      captionText = "Catalog unavailable";
      title = catalog.error;
    } else if (catalog.loading && !models.length) {
      stateName = "loading";
      stateLabel = "Connecting";
      captionText = "Loading the catalog…";
      title = "Checking the Kilo gateway";
    } else if (models.length) {
      if (payload.stale) {
        stateName = "stale";
        stateLabel = "Stale snapshot";
        captionText = `Saved snapshot · ${formatDateTime(payload.fetched_at)}`;
        title = payload.warning || "Showing the last saved catalog.";
      } else {
        stateName = "live";
        stateLabel = "Live";
        captionText = `Synced ${formatDateTime(payload.fetched_at)}`;
        title = payload.source === "snapshot" ? "Served from the local snapshot cache" : "Fetched from the Kilo gateway";
      }
    }

    pill.dataset.state = stateName;
    pill.title = title;
    label.textContent = stateLabel;
    caption.textContent = captionText;

    const showBanner = Boolean(models.length && payload.stale && payload.warning);
    banner.hidden = !showBanner;
    if (showBanner) staleMessage.textContent = payload.warning;

    byId("stat-models").textContent = models.length ? formatInt(models.length) : "—";
    byId("stat-providers").textContent = models.length ? formatInt(providerNameBySlug.size) : "—";
    byId("stat-free").textContent = models.length ? formatInt(models.filter((model) => model.pricing_mode === "free").length) : "—";
    byId("stat-reasoning").textContent = models.length ? formatInt(models.filter((model) => model.reasoning).length) : "—";
  }

  function showLoadingState() {
    catalog.loading = true;
    catalog.error = null;
    byId("error-state").hidden = true;
    byId("empty-state").hidden = true;
    byId("results-region").hidden = true;
    const skeleton = byId("skeleton-grid");
    if (!skeleton.children.length) skeleton.innerHTML = skeletonCardsHtml(6);
    skeleton.hidden = false;
    byId("results-summary").textContent = "Loading models…";
    currentFiltered = [];
    currentVisible = [];
    renderActiveChips();
    updateFilterChrome();
    updateStatus();
    syncRefreshButton();
  }

  /** @param {string} message */
  function showErrorState(message) {
    catalog.loading = false;
    catalog.error = message || "The catalog is unavailable right now.";
    byId("skeleton-grid").hidden = true;
    byId("empty-state").hidden = true;
    byId("results-region").hidden = true;
    byId("error-state").hidden = false;
    byId("error-message").textContent = `${catalog.error} Check your connection and try again, or inspect the raw API.`;
    byId("results-summary").textContent = "Catalog unavailable";
    currentFiltered = [];
    currentVisible = [];
    renderFilterControls();
    renderActiveChips();
    updateFilterChrome();
    updateStatus();
    syncRefreshButton();
  }

  /**
   * @param {any} payload
   * @param {{handleHash?: boolean}} [options]
   */
  function setCatalog(payload, options) {
    const opts = options || {};
    const models = Array.isArray(payload.models) ? payload.models.filter((model) => model && typeof model.id === "string") : [];
    catalog.models = models;
    catalog.payload = payload;
    catalog.loading = false;
    catalog.error = null;
    rebuildIndices();
    sanitizeLibrary();
    saveState();
    syncSearchInput();
    byId("error-state").hidden = true;
    byId("skeleton-grid").hidden = true;
    renderAll();
    renderCompareTray();
    updateStatus();
    syncDialogAfterCatalogChange();
    syncRefreshButton();
    if (opts.handleHash) handleHashChange();
  }

  async function fetchCatalogFromApi() {
    if (catalog.models.length) {
      await refreshCatalog();
      return;
    }
    showLoadingState();
    try {
      const response = await fetch("/api/models/", {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.ok !== true) {
        const message = data && data.error ? data.error : `The catalog API returned ${response.status}.`;
        throw new Error(message);
      }
      if (!Array.isArray(data.models) || !data.models.length) throw new Error("The catalog came back empty.");
      setCatalog(data, { handleHash: true });
      if (data.stale) {
        toast(data.warning || "Live refresh failed. Showing the last saved catalog.", "warning", 6500);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "The catalog API is unreachable.";
      showErrorState(message);
    }
  }

  async function refreshCatalog() {
    if (catalog.refreshing) return;
    const hadModels = catalog.models.length > 0;
    catalog.refreshing = true;
    if (!hadModels) {
      showLoadingState();
    } else {
      updateStatus();
      syncRefreshButton();
    }
    try {
      const token = CSRF_META ? CSRF_META.getAttribute("content") || "" : "";
      const response = await fetch("/api/models/refresh/", {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRFToken": token },
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.ok !== true) {
        let message = data && data.error ? data.error : `The gateway refresh failed (${response.status}).`;
        if (response.status === 403) message = "The request could not be verified. Reload the page and try again.";
        throw new Error(message);
      }
      if (!Array.isArray(data.models) || !data.models.length) throw new Error("The catalog came back empty.");
      catalog.loading = false;
      setCatalog(data, { handleHash: true });
      if (data.stale) {
        const message = data.warning || "Live refresh failed. Showing the last saved catalog.";
        toast(message, "warning", 6500);
        announce(message);
      } else {
        const message = `Catalog refreshed — ${formatInt(data.models.length)} models from the gateway.`;
        toast(message, "success", 3000);
        announce(message);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "The gateway is unreachable.";
      catalog.loading = false;
      if (!hadModels) {
        showErrorState(message);
      } else {
        toast(`Couldn’t refresh: ${message} Showing the current catalog.`, "error", 6000);
        announce(`Refresh failed. ${message}`);
        updateStatus();
      }
    } finally {
      catalog.refreshing = false;
      catalog.loading = false;
      syncRefreshButton();
      if (catalog.models.length) updateStatus();
    }
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  /**
   * @template T
   * @param {T[]} list
   * @param {T} value
   * @param {boolean} enabled
   * @returns {T[]}
   */
  function toggledList(list, value, enabled) {
    const has = list.includes(value);
    if (enabled && !has) return [...list, value];
    if (!enabled && has) return list.filter((item) => item !== value);
    return list;
  }

  /** @param {Event} event */
  function handleFilterChange(event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const group = input.dataset.filterGroup;
    if (!group) return;
    const value = input.value;
    switch (group) {
      case "favoritesOnly":
        state.favoritesOnly = input.checked;
        break;
      case "provider":
        state.provider = value;
        break;
      case "pricing":
        state.pricing = value;
        break;
      case "context":
        state.context = value;
        break;
      case "capabilities":
        state.capabilities = toggledList(state.capabilities, value, input.checked);
        break;
      case "inputs":
        state.inputs = toggledList(state.inputs, value, input.checked);
        break;
      case "thinkingLevels":
        state.thinkingLevels = toggledList(state.thinkingLevels, value, input.checked);
        break;
      default:
        return;
    }
    const focusKey = input.dataset.focusKey || null;
    resetVisibleCount();
    saveState();
    renderAll();
    if (focusKey) {
      const next = findByFocusKey(byId("filter-panel"), focusKey);
      if (next) next.focus({ preventScroll: true });
    }
  }

  /** @param {HTMLElement} trigger */
  function handleFilterAction(trigger) {
    const action = trigger.dataset.filterAction || "";
    if (action === "clear-library") {
      requestClearLibrary();
      return;
    }
    if (action === "toggle-providers") {
      providerExpanded = !providerExpanded;
      renderFilterControls();
      const toggle = byId("filter-provider").querySelector('[data-filter-action="toggle-providers"]');
      if (toggle instanceof HTMLElement) toggle.focus({ preventScroll: true });
      announce(providerExpanded ? `Showing all ${formatInt(providerOrder.length)} providers.` : "Showing top providers.");
    }
  }

  /**
   * @param {string} action
   * @param {string} id
   * @param {HTMLElement} element
   */
  function handleModelAction(action, id, element) {
    switch (action) {
      case "open":
      case "open-recent":
        openDetail(id);
        break;
      case "favorite":
        toggleFavorite(id);
        break;
      case "compare":
        toggleCompare(id);
        break;
      case "compare-remove":
        removeFromCompare(id, "compare-dialog");
        break;
      case "remove-compare":
        removeFromCompare(id, "tray");
        break;
      case "copy-id":
        void copyModelId(id, element);
        break;
      case "copy-json":
        void copyModelJson(id, element);
        break;
      default:
        break;
    }
  }

  /** @param {KeyboardEvent} event */
  function handleMenuKeydown(event) {
    const items = exportMenuItems().filter((item) => item instanceof HTMLElement);
    if (!items.length) return;
    const currentIndex = items.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    let nextIndex = -1;
    if (event.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
    else if (event.key === "ArrowUp") nextIndex = (currentIndex - 1 + items.length) % items.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeExportMenu(true);
      return;
    } else if (event.key === "Tab") {
      closeExportMenu(false);
      return;
    }
    if (nextIndex >= 0) {
      event.preventDefault();
      /** @type {HTMLElement} */ (items[nextIndex]).focus({ preventScroll: true });
    }
  }

  /** @param {HTMLDialogElement} dialog */
  function setupDialogLightDismiss(dialog) {
    const attribute = dialog.getAttribute("closedby");
    if (!attribute || attribute === "none") return;
    if ("closedBy" in HTMLDialogElement.prototype) return;
    // Fallback for browsers without the closedby attribute: clicks whose target is
    // the dialog element itself and land outside its box count as light dismiss.
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside = event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) dialog.close("light-dismiss");
    });
  }

  function bindEvents() {
    // Theme
    byId("theme-toggle").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark", true);
      saveState();
    });

    // Refresh and retries
    byId("refresh-btn").addEventListener("click", () => {
      void refreshCatalog();
    });
    byId("stale-retry-btn").addEventListener("click", () => {
      void refreshCatalog();
    });
    byId("error-retry-btn").addEventListener("click", () => {
      if (catalog.models.length) void refreshCatalog();
      else void fetchCatalogFromApi();
    });

    // Search
    const search = /** @type {HTMLInputElement} */ (byId("search-input"));
    search.addEventListener("input", () => {
      setQuery(search.value);
    });
    search.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && (search.value || state.q)) {
        event.preventDefault();
        event.stopPropagation();
        clearSearchOnly();
      }
    });
    byId("search-clear-btn").addEventListener("click", () => {
      clearSearchOnly();
      search.focus({ preventScroll: true });
    });

    // Sort
    const sortSelect = /** @type {HTMLSelectElement} */ (byId("sort-select"));
    sortSelect.addEventListener("change", () => {
      state.sort = SORT_VALUES.has(sortSelect.value) ? sortSelect.value : "recommended";
      resetVisibleCount();
      saveState();
      renderResults();
      announce(`Sorted by ${SORT_LABELS[state.sort] || state.sort}.`);
    });

    // Layout switch
    byId("view-grid-btn").addEventListener("click", () => setView("grid"));
    byId("view-list-btn").addEventListener("click", () => setView("list"));

    // Export menu
    const exportButton = byId("export-btn");
    exportButton.addEventListener("click", toggleExportMenu);
    exportButton.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        openExportMenu();
      }
    });
    byId("export-menu").addEventListener("keydown", handleMenuKeydown);

    // Pagination
    byId("load-more-btn").addEventListener("click", () => {
      visibleCount += PAGE_SIZE[state.view] || PAGE_SIZE.grid;
      renderResults();
      if (!byId("load-more-wrap").hidden) byId("load-more-btn").focus({ preventScroll: true });
      else focusResultsRegion();
    });

    // Empty state
    byId("empty-primary-btn").addEventListener("click", () => {
      if (emptyPrimaryMode === "show-all") {
        state.favoritesOnly = false;
        resetVisibleCount();
        saveState();
        renderAll();
        focusResultsRegion();
        announce("Showing all models.");
      } else {
        clearAllFilters();
        focusResultsRegion();
      }
    });
    byId("empty-secondary-btn").addEventListener("click", () => {
      clearSearchOnly();
      search.focus({ preventScroll: true });
    });

    // Active filter chips
    byId("active-filters").addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest("[data-chip-clear-all]")) {
        clearAllFilters();
        focusResultsRegion();
        return;
      }
      const remove = target.closest("[data-chip-remove]");
      if (remove instanceof HTMLElement) {
        const key = remove.dataset.chipRemove || "";
        if (key) {
          removeFilterByKey(key);
          focusResultsRegion();
        }
      }
    });

    // Filter panel
    const panel = byId("filter-panel");
    panel.addEventListener("change", handleFilterChange);
    panel.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target.closest("[data-filter-action]") : null;
      if (target instanceof HTMLElement) handleFilterAction(target);
    });
    byId("filter-reset-btn").addEventListener("click", () => {
      clearAllFilters();
      focusResultsRegion();
    });

    // Mobile filter sheet
    byId("mobile-filter-btn").addEventListener("click", openMobileFilters);
    byId("filter-close-btn").addEventListener("click", () => closeMobileFilters(true));
    byId("filter-apply-btn").addEventListener("click", () => {
      closeMobileFilters(true);
      const count = currentFiltered.length;
      announce(`${formatInt(count)} ${pluralize(count, "model", "models")} shown.`);
    });
    byId("filter-scrim").addEventListener("click", () => closeMobileFilters(true));
    if (typeof window.matchMedia === "function") {
      const desktop = window.matchMedia("(min-width: 961px)");
      const handleBreakpoint = (event) => {
        if (event.matches) closeMobileFilters(false);
      };
      if (typeof desktop.addEventListener === "function") desktop.addEventListener("change", handleBreakpoint);
      else if (typeof desktop.addListener === "function") desktop.addListener(handleBreakpoint);
    }

    // Compare tray
    byId("compare-clear-btn").addEventListener("click", clearCompare);
    byId("compare-open-btn").addEventListener("click", openCompareDialog);

    // Confirmation dialog
    const confirmDialog = byId("confirm-dialog");
    byId("confirm-cancel-btn").addEventListener("click", () => confirmDialog.close("cancel"));
    byId("confirm-ok-btn").addEventListener("click", () => {
      const action = pendingConfirmAction;
      pendingConfirmAction = null;
      confirmDialog.close("confirm");
      if (action) action();
    });
    confirmDialog.addEventListener("close", () => {
      pendingConfirmAction = null;
      syncToastLayer();
    });

    // Model dossier and comparison dialogs
    const modelDialog = byId("model-dialog");
    modelDialog.addEventListener("close", () => {
      const id = activeDetailId;
      activeDetailId = null;
      if (id && readModelIdFromHash() === id) clearModelHash();
      syncToastLayer();
    });
    const compareDialog = byId("compare-dialog");
    compareDialog.addEventListener("close", syncToastLayer);

    [modelDialog, compareDialog, confirmDialog].forEach(setupDialogLightDismiss);

    // Delegated clicks for model actions, dialog close buttons, and the export menu
    document.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      if (!target.closest(".menu-wrap")) closeExportMenu(false);

      const exportItem = target.closest("[data-export-action]");
      if (exportItem instanceof HTMLElement) {
        const action = exportItem.dataset.exportAction || "";
        closeExportMenu(true);
        void runExport(action);
        return;
      }

      const closeTrigger = target.closest("[data-close-dialog]");
      if (closeTrigger) {
        const dialog = closeTrigger.closest("dialog");
        if (dialog && dialog.open) dialog.close("button");
        return;
      }

      const actionElement = target.closest("[data-action]");
      if (actionElement instanceof HTMLElement) {
        const action = actionElement.dataset.action || "";
        const id = actionElement.dataset.modelId || "";
        if (action && id) handleModelAction(action, id, actionElement);
      }
    });

    // Deep links
    window.addEventListener("hashchange", handleHashChange);

    // Global shortcuts
    document.addEventListener("keydown", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const editable = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || (target instanceof HTMLElement && target.isContentEditable);

      if (event.key === "Escape") {
        if (!byId("export-menu").hidden) {
          event.preventDefault();
          closeExportMenu(true);
          return;
        }
        if (isMobileFiltersOpen() && !document.querySelector("dialog[open]")) {
          event.preventDefault();
          closeMobileFilters(true);
          return;
        }
      }

      if (editable || isMobileFiltersOpen() || document.querySelector("dialog[open]")) return;
      const key = event.key;
      const plainSlash = key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey;
      const commandK = (event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === "k";
      if (plainSlash || commandK) {
        event.preventDefault();
        closeExportMenu(false);
        search.focus();
        search.select();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function boot() {
    state = loadState();
    applyTheme(state.theme, false);
    byId("sort-select").value = state.sort;
    syncSearchInput();
    syncViewButtons();
    updateExportHints();
    renderCompareTray();
    syncRefreshButton();
    bindEvents();

    let payload = null;
    try {
      payload = JSON.parse(byId("initial-catalog").textContent || "null");
    } catch (error) {
      payload = null;
    }

    if (payload && payload.ok === true && Array.isArray(payload.models) && payload.models.length) {
      setCatalog(payload, { handleHash: true });
      if (payload.stale) {
        const message = payload.warning || "Live refresh failed. Showing the last saved catalog.";
        toast(message, "warning", 6500);
      }
      return;
    }

    if (payload && payload.ok === true && Array.isArray(payload.models)) {
      showErrorState(payload.error || "The catalog came back empty.");
      return;
    }

    if (payload && payload.error) {
      showErrorState(payload.error);
      return;
    }

    void fetchCatalogFromApi();
  }

  boot();
})();
