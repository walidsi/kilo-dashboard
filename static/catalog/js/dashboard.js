(() => {
  "use strict";

  const PAGE_SIZE = 24;
  const CAPABILITIES = [
    { key: "reasoning", input: "filter-reasoning", label: "Reasoning", test: (model) => model.supports_reasoning },
    { key: "vision", input: "filter-vision", label: "Vision", test: (model) => model.supports_vision },
    { key: "tools", input: "filter-tools", label: "Tool use", test: (model) => model.supports_tools },
    { key: "structured", input: "filter-structured", label: "Structured output", test: (model) => model.supports_structured_outputs },
    { key: "free", input: "filter-free", label: "Free", test: (model) => model.is_free },
  ];
  const CAPABILITY_KEYS = new Set(CAPABILITIES.map((capability) => capability.key));
  const PROVIDER_HUES = {
    anthropic: 19,
    openai: 157,
    google: 211,
    deepseek: 222,
    qwen: 266,
    "meta-llama": 204,
    mistralai: 31,
    "x-ai": 350,
    minimax: 329,
    moonshotai: 242,
    baidu: 216,
    nvidia: 91,
    microsoft: 198,
    amazon: 35,
    cohere: 126,
    perplexity: 178,
  };

  const byId = (id) => document.getElementById(id);
  const elements = {
    grid: byId("model-results"),
    resultCount: byId("result-count"),
    pageStatus: byId("page-status"),
    loadMore: byId("load-more"),
    empty: byId("empty-state"),
    activeFilters: byId("active-filters"),
    search: byId("search-input"),
    provider: byId("provider-filter"),
    thinking: byId("thinking-filter"),
    price: byId("price-filter"),
    context: byId("context-filter"),
    sort: byId("sort-select"),
    reset: byId("reset-filters"),
    emptyReset: byId("empty-reset"),
    cardTemplate: byId("model-card-template"),
    dialog: byId("model-dialog"),
    refreshForm: byId("refresh-form"),
    refreshButton: byId("refresh-button"),
    refreshLabel: byId("refresh-label"),
    lastSync: byId("last-sync"),
    staleNote: byId("stale-note"),
    toast: byId("toast"),
  };

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const integerFormat = new Intl.NumberFormat();
  const compactFormat = new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const dateFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const state = {
    query: "",
    provider: "all",
    thinking: "all",
    price: "all",
    context: "all",
    capabilities: new Set(),
    sort: "recommended",
  };

  let models = [];
  let modelOrder = new Map();
  let modelById = new Map();
  let filteredModels = [];
  let visibleCount = PAGE_SIZE;
  let activeModel = null;
  let toastTimer;

  function readModels() {
    try {
      const records = JSON.parse(byId("models-data").textContent);
      return Array.isArray(records) ? records : [];
    } catch {
      return [];
    }
  }

  function indexModels(records) {
    models = records;
    modelOrder = new Map(records.map((model, index) => [model.id, index]));
    modelById = new Map(records.map((model) => [model.id, model]));
  }

  function readUrlState() {
    const params = new URLSearchParams(window.location.search);
    state.query = params.get("q") || "";
    state.provider = params.get("provider") || "all";
    state.thinking = params.get("thinking") || "all";
    state.price = params.get("price") || "all";
    state.context = params.get("context") || "all";
    state.sort = params.get("sort") || "recommended";
    state.capabilities = new Set(
      (params.get("capabilities") || "")
        .split(",")
        .filter((key) => CAPABILITY_KEYS.has(key)),
    );
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.query) params.set("q", state.query);
    if (state.provider !== "all") params.set("provider", state.provider);
    if (state.thinking !== "all") params.set("thinking", state.thinking);
    if (state.price !== "all") params.set("price", state.price);
    if (state.context !== "all") params.set("context", state.context);
    if (state.capabilities.size) {
      params.set("capabilities", [...state.capabilities].join(","));
    }
    if (state.sort !== "recommended") params.set("sort", state.sort);
    const query = params.toString();
    const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
    window.history.replaceState(null, "", url);
  }

  function providerColor(providerId) {
    if (providerId === "kilo-auto") return "#c9f66f";
    let hue = PROVIDER_HUES[providerId];
    if (hue === undefined) {
      hue = [...providerId].reduce((total, character) => total + character.charCodeAt(0), 0) % 360;
    }
    return `hsl(${hue} 68% 72%)`;
  }

  function trimNumber(value, digits) {
    return value.toFixed(digits).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  }

  function formatPrice(value, autoRouter = false) {
    if (value === null || value === undefined) return autoRouter ? "Variable" : "—";
    if (value === 0) return "Free";
    if (value >= 100) return `$${trimNumber(value, 0)}`;
    if (value >= 1) return `$${trimNumber(value, 2)}`;
    if (value >= 0.01) return `$${trimNumber(value, 3)}`;
    return `$${trimNumber(value, 5)}`;
  }

  function formatCompact(value) {
    if (!value) return "—";
    return compactFormat.format(value);
  }

  function formatDate(value) {
    if (!value) return "not yet";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
  }

  function populateProviders() {
    const counts = new Map();
    for (const model of models) {
      counts.set(model.provider, (counts.get(model.provider) || 0) + 1);
    }
    const fragment = document.createDocumentFragment();
    fragment.append(new Option("All providers", "all"));
    [...counts.entries()]
      .sort(([left], [right]) => collator.compare(left, right))
      .forEach(([provider, count]) => {
        fragment.append(new Option(`${provider} (${count})`, provider));
      });
    elements.provider.replaceChildren(fragment);
    if (![...elements.provider.options].some((option) => option.value === state.provider)) {
      state.provider = "all";
    }
    elements.provider.value = state.provider;
  }

  function syncControls() {
    elements.search.value = state.query;
    elements.provider.value = state.provider;
    elements.thinking.value = state.thinking;
    elements.price.value = state.price;
    elements.context.value = state.context;
    elements.sort.value = state.sort;
    for (const capability of CAPABILITIES) {
      byId(capability.input).checked = state.capabilities.has(capability.key);
    }
  }

  function matchesSearch(model, tokens) {
    if (!tokens.length) return true;
    const haystack = [
      model.id,
      model.name,
      model.provider,
      model.description,
      model.tokenizer,
      ...model.thinking_levels,
      ...model.input_modalities,
      ...model.output_modalities,
      ...model.supported_parameters,
    ].join(" ").toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  }

  function matchesThinking(model) {
    switch (state.thinking) {
      case "all":
        return true;
      case "reasoning":
        return model.supports_reasoning;
      case "no-reasoning":
        return !model.supports_reasoning && model.thinking_levels.length === 0;
      default:
        return model.thinking_levels.includes(state.thinking);
    }
  }

  function matchesPrice(model) {
    const price = model.pricing.prompt_per_million;
    switch (state.price) {
      case "all":
        return true;
      case "free":
        return model.is_free;
      case "under-1":
        return price !== null && price < 1;
      case "under-5":
        return price !== null && price < 5;
      case "under-20":
        return price !== null && price < 20;
      case "over-20":
        return price !== null && price >= 20;
      default:
        return true;
    }
  }

  function filteredAndSorted() {
    const tokens = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const results = models.filter((model) => {
      if (state.provider !== "all" && model.provider !== state.provider) return false;
      if (!matchesThinking(model) || !matchesPrice(model)) return false;
      if (state.context !== "all" && model.context_length < Number(state.context)) return false;
      for (const capability of CAPABILITIES) {
        if (state.capabilities.has(capability.key) && !capability.test(model)) return false;
      }
      return matchesSearch(model, tokens);
    });

    const price = (model) => model.pricing.prompt_per_million;
    return results.sort((left, right) => {
      switch (state.sort) {
        case "name":
          return collator.compare(left.short_name, right.short_name);
        case "price-asc": {
          const a = price(left) ?? Number.POSITIVE_INFINITY;
          const b = price(right) ?? Number.POSITIVE_INFINITY;
          return a - b || collator.compare(left.name, right.name);
        }
        case "price-desc": {
          const a = price(left) ?? Number.NEGATIVE_INFINITY;
          const b = price(right) ?? Number.NEGATIVE_INFINITY;
          return b - a || collator.compare(left.name, right.name);
        }
        case "context-desc":
          return right.context_length - left.context_length || collator.compare(left.name, right.name);
        case "newest":
          return right.created - left.created || collator.compare(left.name, right.name);
        default:
          return (modelOrder.get(left.id) ?? 0) - (modelOrder.get(right.id) ?? 0);
      }
    });
  }

  function addBadge(list, label, className = "") {
    const item = document.createElement("li");
    item.className = `badge ${className}`.trim();
    item.textContent = label;
    list.append(item);
  }

  function buildCard(model, index) {
    const fragment = elements.cardTemplate.content.cloneNode(true);
    const card = fragment.querySelector(".model-card");
    const slot = (name) => fragment.querySelector(`[data-slot="${name}"]`);
    const text = (name, value) => {
      const element = slot(name);
      if (element) element.textContent = value;
    };

    card.style.setProperty("--card-accent", providerColor(model.provider_id));
    card.style.setProperty("--card-index", Math.min(index, 12));
    if (index >= 8) card.classList.add("model-card-deferred");
    text("glyph", model.provider.charAt(0).toUpperCase());
    text("provider", model.provider);
    text("index", String(modelOrder.get(model.id) + 1).padStart(3, "0"));
    text("name", model.short_name);
    text("id", model.id);
    text("description", model.description || "No description was provided for this model.");

    const free = slot("free");
    free.hidden = !model.is_free;

    const idElement = slot("id");
    idElement.id = `model-id-${modelOrder.get(model.id)}`;
    idElement.title = model.id;
    const copyButton = slot("copy-id");
    copyButton.setAttribute("commandfor", idElement.id);
    copyButton.setAttribute("aria-label", `Copy ${model.id}`);

    const badges = slot("badges");
    if (model.supports_reasoning) addBadge(badges, "Reasoning", "badge-reasoning");
    if (model.supports_vision) addBadge(badges, "Vision");
    if (model.supports_tools) addBadge(badges, "Tools");
    if (model.supports_structured_outputs) addBadge(badges, "Structured");
    if (model.is_auto_router) addBadge(badges, "Auto router");
    if (model.is_moderated) addBadge(badges, "Moderated");

    const context = slot("context");
    context.textContent = formatCompact(model.context_length);
    context.title = `${integerFormat.format(model.context_length)} tokens`;
    const inputPrice = slot("input-price");
    inputPrice.textContent = formatPrice(model.pricing.prompt_per_million, model.is_auto_router);
    inputPrice.title = "USD per million input tokens";
    const outputPrice = slot("output-price");
    outputPrice.textContent = formatPrice(model.pricing.completion_per_million, model.is_auto_router);
    outputPrice.title = "USD per million output tokens";

    const thinking = slot("thinking");
    if (model.thinking_levels.length) {
      for (const level of model.thinking_levels) {
        const pill = document.createElement("span");
        pill.className = "level-pill";
        pill.textContent = level;
        thinking.append(pill);
      }
    } else {
      const fallback = document.createElement("span");
      fallback.className = "level-pill level-pill-muted";
      fallback.textContent = model.supports_reasoning ? "Supported" : "Not exposed";
      thinking.append(fallback);
    }

    const inputModalities = model.input_modalities.join(" + ") || "unknown";
    const outputModalities = model.output_modalities.join(" + ") || "unknown";
    const modality = slot("modalities");
    modality.textContent = `${inputModalities} → ${outputModalities}`;
    modality.title = `Input: ${inputModalities}; output: ${outputModalities}`;

    const details = slot("details");
    details.dataset.modelId = model.id;
    details.setAttribute("aria-label", `View details for ${model.name}`);
    return fragment;
  }

  function hasActiveFilters() {
    return Boolean(
      state.query
      || state.provider !== "all"
      || state.thinking !== "all"
      || state.price !== "all"
      || state.context !== "all"
      || state.capabilities.size,
    );
  }

  function removeFilter(kind, value) {
    if (kind === "query") state.query = "";
    if (kind === "provider") state.provider = "all";
    if (kind === "thinking") state.thinking = "all";
    if (kind === "price") state.price = "all";
    if (kind === "context") state.context = "all";
    if (kind === "capability") state.capabilities.delete(value);
    visibleCount = PAGE_SIZE;
    syncControls();
    render();
  }

  function renderActiveFilters() {
    const active = [];
    if (state.query) active.push({ kind: "query", label: `“${state.query}”` });
    if (state.provider !== "all") {
      active.push({ kind: "provider", label: state.provider });
    }
    if (state.thinking !== "all") {
      active.push({
        kind: "thinking",
        label: elements.thinking.options[elements.thinking.selectedIndex]?.text || state.thinking,
      });
    }
    if (state.price !== "all") {
      active.push({
        kind: "price",
        label: elements.price.options[elements.price.selectedIndex]?.text || state.price,
      });
    }
    if (state.context !== "all") {
      active.push({
        kind: "context",
        label: elements.context.options[elements.context.selectedIndex]?.text || state.context,
      });
    }
    for (const capability of CAPABILITIES) {
      if (state.capabilities.has(capability.key)) {
        active.push({ kind: "capability", value: capability.key, label: capability.label });
      }
    }

    const fragment = document.createDocumentFragment();
    for (const filter of active) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "active-filter";
      button.textContent = `${filter.label} ×`;
      button.setAttribute("aria-label", `Remove ${filter.label} filter`);
      button.addEventListener("click", () => removeFilter(filter.kind, filter.value));
      fragment.append(button);
    }
    elements.activeFilters.replaceChildren(fragment);
    elements.activeFilters.hidden = active.length === 0;
  }

  function render() {
    filteredModels = filteredAndSorted();
    const total = filteredModels.length;
    const visible = filteredModels.slice(0, visibleCount);
    const fragment = document.createDocumentFragment();
    visible.forEach((model, index) => fragment.append(buildCard(model, index)));

    elements.grid.replaceChildren(fragment);
    elements.grid.setAttribute("aria-busy", "false");
    elements.grid.hidden = total === 0;
    elements.empty.hidden = total !== 0;
    elements.resultCount.textContent = `${integerFormat.format(total)} of ${integerFormat.format(models.length)} models`;
    elements.pageStatus.textContent = total
      ? `Showing ${integerFormat.format(Math.min(visibleCount, total))} of ${integerFormat.format(total)} matching models`
      : "";
    elements.loadMore.hidden = total === 0 || visibleCount >= total;
    if (!elements.loadMore.hidden) {
      elements.loadMore.textContent = `Load ${Math.min(PAGE_SIZE, total - visibleCount)} more models`;
    }
    elements.reset.hidden = !hasActiveFilters();
    renderActiveFilters();
    syncUrl();
  }

  function resetFilters() {
    state.query = "";
    state.provider = "all";
    state.thinking = "all";
    state.price = "all";
    state.context = "all";
    state.capabilities.clear();
    visibleCount = PAGE_SIZE;
    syncControls();
    render();
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
    if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
    return text;
  }

  function modelsToCsv(records) {
    const columns = [
      "id",
      "name",
      "provider",
      "context_length",
      "max_completion_tokens",
      "prompt_usd_per_million",
      "completion_usd_per_million",
      "is_free",
      "supports_reasoning",
      "thinking_levels",
      "input_modalities",
      "output_modalities",
      "description",
    ];
    const rows = records.map((model) => [
      model.id,
      model.name,
      model.provider,
      model.context_length,
      model.max_completion_tokens,
      model.pricing.prompt_per_million,
      model.pricing.completion_per_million,
      model.is_free,
      model.supports_reasoning,
      model.thinking_levels.join("|"),
      model.input_modalities.join("|"),
      model.output_modalities.join("|"),
      model.description,
    ]);
    return [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  }

  function legacyCopy(text) {
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    try {
      return document.execCommand("copy");
    } finally {
      field.remove();
    }
  }

  async function writeClipboard(text) {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return legacyCopy(text);
    }
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    elements.toast.textContent = message;
    elements.toast.dataset.visible = "true";
    toastTimer = window.setTimeout(() => {
      elements.toast.dataset.visible = "false";
    }, 2400);
  }

  const feedbackTimers = new WeakMap();
  let lastMessage = "";

  function report(button, ok) {
    const tip = button.nextElementSibling?.classList.contains("copy-tip")
      ? button.nextElementSibling
      : null;
    let message = ok ? "Copied" : "Copy failed";
    if (message === lastMessage) message += "\u00a0";
    lastMessage = message;

    window.clearTimeout(feedbackTimers.get(button));
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");

    if (tip) {
      tip.textContent = "";
      window.requestAnimationFrame(() => {
        tip.textContent = message;
      });
    } else {
      showToast(message);
    }

    feedbackTimers.set(button, window.setTimeout(() => {
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      if (tip) tip.textContent = "";
    }, 2000));
  }

  async function copyWithFeedback(button, text) {
    if (!text) return;
    const ok = await writeClipboard(text);
    report(button, ok);
  }

  function setDetail(name, value) {
    const element = document.querySelector(`[data-detail="${name}"]`);
    if (element) element.textContent = value;
  }

  function openDetails(model) {
    activeModel = model;
    byId("dialog-provider").textContent = `${model.provider} · ${model.provider_id}`;
    byId("dialog-title").textContent = model.short_name;
    byId("dialog-id").textContent = model.id;
    byId("dialog-description").textContent = model.description || "No description was provided for this model.";

    setDetail("context", model.context_length ? `${integerFormat.format(model.context_length)} tokens` : "—");
    setDetail("max-output", model.max_completion_tokens ? `${integerFormat.format(model.max_completion_tokens)} tokens` : "—");
    setDetail("input-price", formatPrice(model.pricing.prompt_per_million, model.is_auto_router));
    setDetail("output-price", formatPrice(model.pricing.completion_per_million, model.is_auto_router));
    setDetail("cache-read", formatPrice(model.pricing.cache_read_per_million));
    setDetail("cache-write", formatPrice(model.pricing.cache_write_per_million));
    setDetail("tokenizer", model.tokenizer);
    setDetail("moderated", model.is_moderated ? "Yes" : "No");
    setDetail("training", model.may_train_on_prompts ? "Yes" : "No");
    setDetail("created", model.created ? formatDate(new Date(model.created * 1000).toISOString()) : "Unknown");
    setDetail("inference", model.inference_provider_ids.join(", ") || "Gateway default");
    setDetail(
      "modalities",
      `${model.input_modalities.join(", ") || "—"} → ${model.output_modalities.join(", ") || "—"}`,
    );

    const thinking = byId("dialog-thinking");
    thinking.replaceChildren();
    if (model.thinking_levels.length) {
      for (const level of model.thinking_levels) {
        const pill = document.createElement("span");
        pill.className = "level-pill";
        pill.textContent = level;
        thinking.append(pill);
      }
    } else {
      const fallback = document.createElement("span");
      fallback.className = "level-pill level-pill-muted";
      fallback.textContent = model.supports_reasoning ? "Reasoning supported" : "No reasoning controls exposed";
      thinking.append(fallback);
    }

    const variants = byId("dialog-variants");
    variants.replaceChildren();
    if (model.variants.length) {
      for (const variant of model.variants) {
        const item = document.createElement("li");
        const details = [
          `effort: ${variant.effort ?? "—"}`,
          variant.verbosity ? `verbosity: ${variant.verbosity}` : "",
          variant.enabled === false ? "disabled" : "",
        ].filter(Boolean);
        item.textContent = `${variant.name} — ${details.join(" · ")}`;
        variants.append(item);
      }
    } else {
      const item = document.createElement("li");
      item.textContent = "No preset variants published.";
      variants.append(item);
    }

    const parameters = byId("dialog-parameters");
    parameters.replaceChildren();
    if (model.supported_parameters.length) {
      for (const parameter of model.supported_parameters) {
        const item = document.createElement("li");
        item.textContent = parameter;
        parameters.append(item);
      }
    } else {
      const item = document.createElement("li");
      item.textContent = "No parameters listed.";
      parameters.append(item);
    }

    const routingSection = byId("dialog-routing-section");
    routingSection.hidden = model.auto_routing_models.length === 0;
    byId("dialog-routing").textContent = model.auto_routing_models.join(", ");

    if (!elements.dialog.open) elements.dialog.showModal();
  }

  function updateStats(stats) {
    for (const [key, value] of Object.entries(stats)) {
      document.querySelectorAll(`[data-stat="${key}"]`).forEach((element) => {
        element.textContent = key === "max_context" ? formatCompact(value) : integerFormat.format(value);
      });
    }
  }

  function applySnapshot(snapshot) {
    indexModels(snapshot.models);
    visibleCount = PAGE_SIZE;
    populateProviders();
    syncControls();
    updateStats(snapshot.stats);
    elements.lastSync.dateTime = snapshot.fetched_at || "";
    elements.lastSync.textContent = formatDate(snapshot.fetched_at);
    elements.staleNote.hidden = !snapshot.stale;
    render();
  }

  async function refreshCatalog(event) {
    event.preventDefault();
    elements.refreshButton.disabled = true;
    elements.refreshForm.classList.add("is-loading");
    elements.refreshLabel.textContent = "Syncing…";
    try {
      const csrf = elements.refreshForm.querySelector("input[name='csrfmiddlewaretoken']").value;
      const response = await fetch(elements.refreshForm.action, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Accept": "application/json",
          "X-CSRFToken": csrf,
        },
      });
      const snapshot = await response.json();
      if (!response.ok && !snapshot.models?.length) {
        throw new Error(snapshot.error || "Refresh failed");
      }
      applySnapshot(snapshot);
      showToast(snapshot.error ? "Gateway unavailable; showing last good snapshot" : "Catalog refreshed");
    } catch (error) {
      showToast(error.message || "Refresh failed");
    } finally {
      elements.refreshButton.disabled = false;
      elements.refreshForm.classList.remove("is-loading");
      elements.refreshLabel.textContent = "Refresh";
    }
  }

  function bindEvents() {
    elements.search.addEventListener("input", () => {
      state.query = elements.search.value;
      visibleCount = PAGE_SIZE;
      render();
    });
    elements.provider.addEventListener("change", () => {
      state.provider = elements.provider.value;
      visibleCount = PAGE_SIZE;
      render();
    });
    elements.thinking.addEventListener("change", () => {
      state.thinking = elements.thinking.value;
      visibleCount = PAGE_SIZE;
      render();
    });
    elements.price.addEventListener("change", () => {
      state.price = elements.price.value;
      visibleCount = PAGE_SIZE;
      render();
    });
    elements.context.addEventListener("change", () => {
      state.context = elements.context.value;
      visibleCount = PAGE_SIZE;
      render();
    });
    elements.sort.addEventListener("change", () => {
      state.sort = elements.sort.value;
      render();
    });

    for (const capability of CAPABILITIES) {
      byId(capability.input).addEventListener("change", (event) => {
        if (event.target.checked) state.capabilities.add(capability.key);
        else state.capabilities.delete(capability.key);
        visibleCount = PAGE_SIZE;
        render();
      });
    }

    elements.reset.addEventListener("click", resetFilters);
    elements.emptyReset.addEventListener("click", resetFilters);
    elements.loadMore.addEventListener("click", () => {
      visibleCount += PAGE_SIZE;
      render();
    });
    elements.refreshForm.addEventListener("submit", refreshCatalog);

    elements.grid.addEventListener("click", (event) => {
      const button = event.target.closest("[data-model-id]");
      if (!button) return;
      const model = modelById.get(button.dataset.modelId);
      if (model) openDetails(model);
    });

    document.querySelectorAll("[data-export]").forEach((button) => {
      button.addEventListener("click", () => {
        let output = "";
        if (button.dataset.export === "ids") {
          output = filteredModels.map((model) => model.id).join("\n");
        } else if (button.dataset.export === "csv") {
          output = modelsToCsv(filteredModels);
        } else {
          output = JSON.stringify(filteredModels, null, 2);
        }
        copyWithFeedback(button, output);
      });
    });

    byId("dialog-copy-json").addEventListener("click", (event) => {
      if (activeModel) {
        copyWithFeedback(event.currentTarget, JSON.stringify(activeModel, null, 2));
      }
    });
    byId("dialog-copy-id").addEventListener("click", (event) => {
      if (activeModel) copyWithFeedback(event.currentTarget, activeModel.id);
    });

    document.addEventListener("keydown", (event) => {
      const target = event.target;
      const isTyping = target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || target.isContentEditable;
      if (event.key === "/" && !isTyping && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        elements.search.focus();
      }
      if (event.key === "Escape" && target === elements.search && state.query) {
        state.query = "";
        visibleCount = PAGE_SIZE;
        syncControls();
        render();
      }
    });

    document.addEventListener("command", (event) => {
      if (event.command !== "--copy") return;
      const target = event.target;
      const text = target.matches("input, textarea") ? target.value : target.innerText.trim();
      if (text) copyWithFeedback(event.source, text);
    }, true);

    if (!("CommandEvent" in window)) {
      document.addEventListener("click", (event) => {
        const button = event.target.closest('button[command^="--copy"]');
        if (!button) return;
        const target = document.getElementById(button.getAttribute("commandfor"));
        if (!target) return;
        const text = target.matches("input, textarea") ? target.value : target.innerText.trim();
        if (text) copyWithFeedback(button, text);
      });
    }

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const dialog = elements.dialog;
      const outside = (event) => {
        const rect = dialog.getBoundingClientRect();
        return event.clientX < rect.left || event.clientX > rect.right
          || event.clientY < rect.top || event.clientY > rect.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (event) => {
        pressedOutside = outside(event);
      });
      dialog.addEventListener("pointerup", (event) => {
        if (pressedOutside && outside(event)) dialog.close();
      });
    }
  }

  function initialize() {
    readUrlState();
    indexModels(readModels());
    populateProviders();
    syncControls();
    updateStats({ max_context: Math.max(0, ...models.map((model) => model.context_length)) });
    elements.lastSync.textContent = formatDate(elements.lastSync.dateTime);
    bindEvents();
    render();

    if (!models.length && document.body.dataset.gatewayError) {
      elements.empty.querySelector("h3").textContent = "The model gateway is unavailable.";
      elements.empty.querySelector("p:not(.empty-glyph)").textContent = document.body.dataset.gatewayError;
    }
  }

  initialize();
})();