// @ts-check

import {
  CAPABILITY_LABELS,
  EFFORT_ORDER,
  LEVEL_LABELS,
  LEVEL_ORDER,
  esc,
  formatExact,
  formatLevel,
  formatRelative,
  formatTokens,
  formatUsd,
  formatUtcStamp,
  icon,
  priceCell,
  providerTile,
  thinkingSummary,
} from "./utils.js";
import {
  PAGE_SIZES,
  SORT_LABELS,
  activeFilterChips,
  capabilityCounts,
  hasActiveFilters,
  providerCounts,
  signalCapabilities,
  thinkingCounts,
} from "./catalog.js";

/** @typedef {import('./types.js').AppState} AppState */
/** @typedef {import('./types.js').Catalog} Catalog */
/** @typedef {import('./types.js').Filters} Filters */
/** @typedef {import('./types.js').Model} Model */
/** @typedef {import('./types.js').Thinking} Thinking */

/** @param {string} id */
function byId(id) {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required dashboard element #${id}`);
  }
  return node;
}

/** @param {string} action @param {string} label @param {string} [kind] @param {string} [iconName] @param {boolean} [disabled] */
function actionButton(action, label, kind = "secondary", iconName = "", disabled = false) {
  return `<button class="btn btn-${kind} btn-sm" type="button" data-action="${esc(action)}"${disabled ? " disabled" : ""}>${iconName ? icon(iconName) : ""}${esc(label)}</button>`;
}

const SIGNAL_ICONS = {
  vision: "i-eye",
  tools: "i-wrench",
  pdf: "i-file-text",
  image_output: "i-image",
  audio_input: "i-audio-lines",
  structured: "i-braces",
};

/** @param {Thinking} thinking @param {boolean} [large] */
export function thinkingVisual(thinking, large = false) {
  const summary = thinkingSummary(thinking);
  if (summary.kind === "levels") {
    const size = large ? 6 : 6;
    const bars = Array.from({ length: size }, (_, index) => {
      const isOn = index < summary.filled;
      const isPeak = isOn && index === summary.filled - 1;
      return `<i class="${isOn ? "is-on" : ""}${isPeak ? " is-peak" : ""}"></i>`;
    }).join("");
    return `<span class="thinking-meter${large ? " thinking-meter-lg" : ""}" aria-hidden="true">${bars}</span>`;
  }
  if (summary.kind === "modes" || summary.kind === "basic") {
    const modes = thinking.modes || [];
    if (summary.kind === "basic") {
      return `<span class="thinking-mode-pips${large ? " thinking-meter-lg" : ""}" aria-hidden="true"><i class="is-on"></i></span>`;
    }
    const hasInstant = modes.includes("instant");
    const hasThinking = modes.includes("thinking");
    if (hasInstant || hasThinking) {
      return `<span class="thinking-mode-pips${large ? " thinking-meter-lg" : ""}" aria-hidden="true"><i class="${hasInstant ? "is-on" : ""}"></i><i class="${hasThinking ? "is-on" : ""}"></i></span>`;
    }
    return `<span class="thinking-mode-pips${large ? " thinking-meter-lg" : ""}" aria-hidden="true">${Array.from({ length: Math.max(1, Math.min(2, summary.filled)) }, () => '<i class="is-on"></i>').join("")}</span>`;
  }
  return "";
}

/** @param {Model} model */
export function modelBadges(model) {
  const badges = [];
  if (model.is_free) {
    badges.push('<span class="badge badge-solid">Free</span>');
  }
  if (model.is_new) {
    badges.push('<span class="badge badge-accent">New</span>');
  }
  if (model.is_alias) {
    badges.push('<span class="badge">Alias</span>');
  }
  if (model.is_routed) {
    badges.push('<span class="badge">Auto</span>');
  }
  return badges.join("");
}

/** @param {Model} model */
function signalTags(model, limit = 2) {
  const signals = signalCapabilities(model);
  if (!signals.length) {
    return '<span class="thinking-empty">Core only</span>';
  }
  const shown = signals.slice(0, limit);
  const rest = signals.slice(limit);
  return shown.map((signal) => `<span class="signal-chip"><svg class="icon" aria-hidden="true"><use href="#${SIGNAL_ICONS[signal.key] || "i-zap"}"></use></svg>${esc(signal.label)}</span>`).join("") + (rest.length ? `<span class="signal-chip signal-chip-more" title="${esc(rest.map((item) => item.label).join(", "))}">+${rest.length}</span>` : "");
}

/** @param {Model} model @param {AppState} state @param {string} context */
function watchButton(model, state, context) {
  const active = state.prefs.watchlist.includes(model.id);
  return `<button class="pin-button" type="button" data-action="toggle-watch" data-id="${esc(model.id)}" aria-pressed="${active}" aria-label="${active ? "Remove" : "Add"} ${esc(model.name)} ${active ? "from" : "to"} watchlist" title="${active ? "Remove from watchlist" : "Add to watchlist"}">${icon("i-star")}</button>`;
}

/** @param {Model} model @param {AppState} state @param {string} context */
function compareButton(model, state, context) {
  const active = state.prefs.compare.includes(model.id);
  if (context === "card") {
    return `<button class="compare-button-labelled" type="button" data-action="toggle-compare" data-id="${esc(model.id)}" aria-pressed="${active}" aria-label="${active ? "Remove" : "Add"} ${esc(model.name)} ${active ? "from" : "to"} comparison">${icon("i-columns-3")}<span>${active ? "Comparing" : "Compare"}</span></button>`;
  }
  return `<button class="compare-button" type="button" data-action="toggle-compare" data-id="${esc(model.id)}" aria-pressed="${active}" aria-label="${active ? "Remove" : "Add"} ${esc(model.name)} ${active ? "from" : "to"} comparison" title="${active ? "Remove from comparison" : "Add to comparison"}">${icon("i-columns-3")}</button>`;
}

/** @param {Model} model */
function copyIdButton(model) {
  return `<button class="copy-id-button" type="button" data-action="copy-id" data-id="${esc(model.id)}" aria-label="Copy model ID ${esc(model.id)}" title="Copy ID">${icon("i-copy")}</button>`;
}

/** @param {Model[]} models */
function skeletonHtml(models = []) {
  const rows = Array.from({ length: Math.max(4, Math.min(7, models.length || 5)) }, () => `
    <div class="skeleton-row">
      <span class="skeleton-avatar"></span>
      <span class="skeleton-stack"><span class="skeleton-block"></span><span class="skeleton-block"></span></span>
      <span class="skeleton-block"></span>
      <span class="skeleton-block"></span>
    </div>`).join("");
  return `<div class="results-skeleton" aria-hidden="true"><div class="skeleton-row skeleton-head"><span class="skeleton-block skeleton-w-40"></span><span class="skeleton-block skeleton-w-20"></span><span class="skeleton-block skeleton-w-16"></span><span class="skeleton-block skeleton-w-12"></span></div>${rows}</div><p class="visually-hidden">Loading models…</p>`;
}

/**
 * @param {{iconName: string, title: string, message: string, actions: {action: string, label: string, kind?: string, iconName?: string}[], hint?: string, extra?: string}} options
 */
function emptyState({ iconName, title, message, actions, hint = "", extra = "" }) {
  const buttons = actions.map((item) => actionButton(item.action, item.label, item.kind || "secondary", item.iconName || "")).join("");
  return `<div class="empty-state">
    <div class="empty-mark">${icon(iconName)}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(message)}</p>
    <div class="empty-actions">${buttons}${extra}</div>
    ${hint ? `<p class="empty-hint">${esc(hint)}</p>` : ""}
  </div>`;
}

/** @param {Model} model */
function thinkingCell(model) {
  const summary = thinkingSummary(model.thinking);
  return `<span class="thinking-cell">${summary.kind === "none" ? "" : thinkingVisual(model.thinking)}<span class="thinking-label${summary.kind === "none" ? " thinking-empty" : ""}" title="${esc(summary.title)}">${esc(summary.label)}</span></span>`;
}

/** @param {Model} model */
function contextCell(model) {
  const context = model.context_length;
  const title = context ? `${formatExact(context)} tokens` : "Context window not published";
  const output = model.max_output ? `Out ${formatTokens(model.max_output)}` : "Output —";
  return `<span class="context-value" title="${esc(title)}">${formatTokens(context)}</span><span class="context-sub">${esc(output)}</span>`;
}

/** @param {Model} model @param {"input" | "output"} field */
function priceMarkup(model, field) {
  const price = priceCell(model, field);
  return `<span class="price-value ${price.className}">${esc(price.text)}</span>`;
}

/** @param {AppState} state @returns {string} */
function tableHtml(state) {
  const sort = state.filters.sort;
  const sortAttrs = (field, sorts) => {
    const activeAsc = sorts.asc && sort === sorts.asc;
    const activeDesc = sorts.desc && sort === sorts.desc;
    const aria = activeAsc ? "ascending" : activeDesc ? "descending" : "";
    return `aria-sort="${aria}"`;
  };
  const sortButton = (field, label, iconTitle) => `<button class="sort-button" type="button" data-action="sort" data-sort="${field}" title="Sort by ${esc(iconTitle)}"><span>${esc(label)}</span>${icon("i-arrow-up", "icon sort-icon")}</button>`;

  const rows = state.pageItems.map((model) => {
    const note = Boolean(state.prefs.notes[model.id]);
    return `<tr class="model-row" data-model-id="${esc(model.id)}">
      <th scope="row">
        <div class="model-cell">
          ${watchButton(model, state, "row")}
          ${providerTile(model)}
          <div class="model-identity">
            <div class="model-title-line">
              <button class="model-name-button" type="button" data-action="open-model" data-id="${esc(model.id)}" title="${esc(model.name)}">${esc(model.name)}</button>
              <span class="model-badges">${modelBadges(model)}</span>
              ${note ? `<span class="note-mark" title="You have a note on this model" aria-label="Has note">${icon("i-file-text")}</span>` : ""}
            </div>
            <div class="model-id-line">
              <code title="${esc(model.id)}">${esc(model.id)}</code>
              ${copyIdButton(model)}
            </div>
          </div>
        </div>
      </th>
      <td>${thinkingCell(model)}</td>
      <td>${contextCell(model)}</td>
      <td>${priceMarkup(model, "input")}</td>
      <td>${priceMarkup(model, "output")}</td>
      <td><div class="signal-tags">${signalTags(model, 2)}</div></td>
      <td class="col-actions">
        <div class="row-actions">
          ${compareButton(model, state, "row")}
          <button class="details-button" type="button" data-action="open-model" data-id="${esc(model.id)}" aria-label="Inspect ${esc(model.name)}" title="Open model dossier">${icon("i-arrow-up-right")}</button>
        </div>
      </td>
    </tr>`;
  }).join("");

  return `<div class="results-table-wrap" role="region" aria-labelledby="models-table-caption" tabindex="0">
    <table class="models-table" aria-labelledby="models-table-caption">
      <caption class="visually-hidden" id="models-table-caption">Models on the Kilo gateway, sorted by ${esc(SORT_LABELS[sort] || sort)}</caption>
      <thead>
        <tr>
          <th scope="col" class="col-model" ${sortAttrs("name", { asc: "name-asc", desc: "name-desc" })}>${sortButton("name", "Model", "model name")}</th>
          <th scope="col" class="col-thinking" ${sortAttrs("thinking", { desc: "thinking-desc" })}>${sortButton("thinking", "Thinking", "thinking capability")}</th>
          <th scope="col" class="col-context" ${sortAttrs("context", { asc: "context-asc", desc: "context-desc" })}>${sortButton("context", "Context", "context window")}</th>
          <th scope="col" class="col-price" ${sortAttrs("input", { asc: "input-asc", desc: "input-desc" })}>${sortButton("input", "Input / 1M", "input price")}</th>
          <th scope="col" class="col-price" ${sortAttrs("output", { asc: "output-asc", desc: "output-desc" })}>${sortButton("output", "Output / 1M", "output price")}</th>
          <th scope="col" class="col-signals">Signals</th>
          <th scope="col" class="col-actions"><span class="visually-hidden">Actions</span></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

/** @param {AppState} state @returns {string} */
function cardsHtml(state) {
  const cards = state.pageItems.map((model, index) => {
    const input = priceCell(model, "input");
    const output = priceCell(model, "output");
    const summary = thinkingSummary(model.thinking);
    return `<article class="model-card" data-model-id="${esc(model.id)}">
      <div class="model-card-top">
        ${providerTile(model, "provider-tile-lg")}
        <div class="model-card-heading">
          <span class="model-card-provider">${esc(model.provider_label)}</span>
          <button class="model-card-name" type="button" data-action="open-model" data-id="${esc(model.id)}">${esc(model.name)}</button>
          <div class="model-card-badges">${modelBadges(model)}${state.prefs.notes[model.id] ? `<span class="note-mark" title="You have a note on this model" aria-label="Has note">${icon("i-file-text")}</span>` : ""}</div>
        </div>
        ${watchButton(model, state, "card")}
      </div>
      <div class="model-card-idline">
        <code title="${esc(model.id)}">${esc(model.id)}</code>
        ${copyIdButton(model)}
      </div>
      <p class="model-card-desc${model.description ? "" : " is-empty"}">${esc(model.description || "No description provided by the gateway.")}</p>
      <dl class="model-card-metrics">
        <div class="model-card-metric"><dt>Input / 1M</dt><dd class="${input.className}">${esc(input.text)}</dd></div>
        <div class="model-card-metric"><dt>Output / 1M</dt><dd class="${output.className}">${esc(output.text)}</dd></div>
        <div class="model-card-metric"><dt>Context</dt><dd title="${esc(model.context_length ? `${formatExact(model.context_length)} tokens` : "Not published")}">${formatTokens(model.context_length)}</dd></div>
        <div class="model-card-metric"><dt>Max output</dt><dd title="${esc(model.max_output ? `${formatExact(model.max_output)} tokens` : "Not published")}">${formatTokens(model.max_output)}</dd></div>
      </dl>
      <div class="model-card-thinking">
        ${summary.kind === "none" ? "" : thinkingVisual(model.thinking)}
        <span class="thinking-label${summary.kind === "none" ? " thinking-empty" : ""}" title="${esc(summary.title)}">${esc(summary.label)}</span>
      </div>
      <div class="signal-tags">${signalTags(model, 3)}</div>
      <div class="model-card-foot">
        ${compareButton(model, state, "card")}
        <button class="card-details-button" type="button" data-action="open-model" data-id="${esc(model.id)}" aria-label="Inspect ${esc(model.name)}"><span>Inspect</span>${icon("i-arrow-right")}</button>
      </div>
    </article>`;
  }).join("");
  return `<div class="model-grid">${cards}</div>`;
}

/** @param {AppState} state @returns {string} */
export function resultsEmptyHtml(state) {
  const filters = state.filters;
  const hasFilters = hasActiveFilters(filters);
  if (!state.catalog.models.length) {
    const message = state.catalog.error
      ? `${state.catalog.error} No snapshot is available yet. Check the connection and try again.`
      : "No models were returned. Try refreshing the catalog or visit the gateway API directly.";
    return emptyState({
      iconName: "i-globe",
      title: "The gateway is out of reach.",
      message,
      actions: [
        { action: "refresh-catalog", label: "Try again", kind: "primary", iconName: "i-refresh-cw" },
      ],
      extra: `<a class="btn btn-secondary btn-sm" href="/api/models/" target="_blank" rel="noopener">${icon("i-braces")}<span>View API</span></a>`,
      hint: "No stale snapshot was found on this server.",
    });
  }
  if (filters.scope === "watchlist" && state.prefs.watchlist.length === 0) {
    return emptyState({
      iconName: "i-star",
      title: "Your watchlist is waiting.",
      message: "Star a model from the table or card view and it will show up here. Your watchlist is stored in this browser, so it is waiting when you come back.",
      actions: [
        { action: "nav-scope", label: "Browse all models", kind: "primary", iconName: "i-database" },
        ...(hasFilters ? [{ action: "clear-all-filters", label: "Clear filters", kind: "secondary", iconName: "i-rotate-ccw" }] : []),
      ],
      hint: `The full index holds ${state.catalog.models.length} models.`,
    });
  }
  if (!hasFilters) {
    return emptyState({
      iconName: "i-search",
      title: "An empty shelf.",
      message: "The gateway returned no models for this snapshot. Refreshing may bring in a fresh index.",
      actions: [{ action: "refresh-catalog", label: "Refresh catalog", kind: "primary", iconName: "i-refresh-cw" }],
    });
  }
  const query = filters.query ? `No model matches “${filters.query}” with this combination of filters.` : "No models match every filter you picked. Try widening one of them.";
  return emptyState({
    iconName: "i-filter",
    title: "Nothing on this shelf.",
    message: `${query} Clear the filters to see the full index again.`,
    actions: [
      { action: "clear-all-filters", label: "Clear all filters", kind: "primary", iconName: "i-rotate-ccw" },
      ...(filters.scope === "watchlist" ? [{ action: "nav-scope", label: "Browse all models", kind: "secondary", iconName: "i-database" }] : []),
    ],
    hint: "Tip: press / to jump to search.",
  });
}

/** @param {number} current @param {number} total @returns {(number | null)[]} */
function pageItemsList(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  /** @type {(number | null)[]} */
  const pages = [1];
  if (current > 4) {
    pages.push(null);
  }
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let page = start; page <= end; page += 1) {
    pages.push(page);
  }
  if (current < total - 3) {
    pages.push(null);
  }
  pages.push(total);
  return pages;
}

/** @param {AppState} state @returns {string} */
export function paginationHtml(state) {
  if (state.total === 0) {
    return "";
  }
  const sizeOptions = PAGE_SIZES.map((size) => `<option value="${size}"${state.filters.size === size ? " selected" : ""}>${size}</option>`).join("");
  const pages = pageItemsList(state.page, state.totalPages).map((page) => {
    if (page === null) {
      return '<span class="page-ellipsis" aria-hidden="true">…</span>';
    }
    const current = page === state.page;
    return `<button class="page-button" type="button" data-action="go-page" data-page="${page}" aria-label="Go to page ${page}"${current ? ' aria-current="page"' : ""}>${page}</button>`;
  }).join("");
  return `<label class="pagination-size">Rows per page
      <span class="select-control">
        <select id="page-size-select" aria-label="Rows per page">${sizeOptions}</select>
        <svg class="icon select-chevron" aria-hidden="true"><use href="#i-chevron-down"></use></svg>
      </span>
    </label>
    <div class="pagination-pages">
      <button class="page-button" type="button" data-action="go-page" data-page="${state.page - 1}" aria-label="Previous page"${state.page <= 1 ? " disabled" : ""}>${icon("i-chevron-left")}</button>
      ${pages}
      <button class="page-button" type="button" data-action="go-page" data-page="${state.page + 1}" aria-label="Next page"${state.page >= state.totalPages ? " disabled" : ""}>${icon("i-chevron-right")}</button>
    </div>`;
}

/** @param {Catalog} catalog */
export function filterOptionsHtml(catalog) {
  const providers = Array.from(providerCounts(catalog.models).values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }));
  const providerHtml = providers.map((item) => `<label class="check-row" data-provider-row data-search="${esc(`${item.label} ${item.slug}`.toLowerCase())}">
      <input type="checkbox" data-filter="providers" value="${esc(item.slug)}">
      <span class="check-box">${icon("i-check")}</span>
      <span class="check-label" title="${esc(item.label)}">${esc(item.label)}</span>
      <span class="check-count">${item.count}</span>
    </label>`).join("") + '<p class="option-empty" id="provider-no-results" hidden>No providers match that name.</p>';
  const thinking = thinkingCounts(catalog.models);
  const thinkingHtml = LEVEL_ORDER.filter((key) => thinking.has(key)).map((key) => {
    const index = EFFORT_ORDER.indexOf(key);
    const bars = index >= 0 ? `<span class="check-levels" aria-hidden="true">${Array.from({ length: 5 }, (_, bar) => `<i class="${bar <= Math.min(4, Math.round((index + 1) * 5 / EFFORT_ORDER.length) - 1) ? "is-on" : ""}"></i>`).join("")}</span>` : "";
    return `<label class="check-row">
      <input type="checkbox" data-filter="thinking" value="${esc(key)}">
      <span class="check-box">${icon("i-check")}</span>
      <span class="check-label">${esc(LEVEL_LABELS[key] || formatLevel(key))}</span>
      ${bars}
      <span class="check-count">${thinking.get(key) || 0}</span>
    </label>`;
  }).join("");
  const capabilities = capabilityCounts(catalog.models);
  const capabilityHtml = Object.keys(CAPABILITY_LABELS).filter((key) => capabilities.has(key)).map((key) => `<label class="check-row">
      <input type="checkbox" data-filter="capabilities" value="${esc(key)}">
      <span class="check-box">${icon("i-check")}</span>
      <span class="check-label">${esc(CAPABILITY_LABELS[key])}</span>
      <span class="check-count">${capabilities.get(key) || 0}</span>
    </label>`).join("");
  return {
    providers: providerHtml,
    thinking: thinkingHtml,
    capabilities: capabilityHtml,
  };
}

/** @param {Catalog} catalog */
export function renderFilterOptions(catalog) {
  const options = filterOptionsHtml(catalog);
  byId("provider-options").innerHTML = options.providers;
  byId("thinking-options").innerHTML = options.thinking;
  byId("capability-options").innerHTML = options.capabilities;
}

/** @param {string} term */
export function filterProviderRows(term) {
  const query = term.trim().toLowerCase();
  const rows = Array.from(document.querySelectorAll("[data-provider-row]"));
  let visible = 0;
  for (const row of rows) {
    const match = !query || (row instanceof HTMLElement && (row.dataset.search || "").includes(query));
    if (row instanceof HTMLElement) {
      row.hidden = !match;
    }
    if (match) {
      visible += 1;
    }
  }
  const empty = document.getElementById("provider-no-results");
  if (empty instanceof HTMLElement) {
    empty.hidden = visible > 0;
  }
}

/** @param {AppState} state @param {{forceInputs?: boolean}} [options] */
export function syncFilterControls(state, options = {}) {
  const filters = state.filters;
  for (const input of document.querySelectorAll("input[data-filter]")) {
    if (!(input instanceof HTMLInputElement)) {
      continue;
    }
    const key = /** @type {"providers" | "thinking" | "capabilities"} */ (input.dataset.filter);
    input.checked = filters[key].includes(input.value);
  }
  const groups = [
    ["providers", filters.providers.length, "provider-selected-count", "providers-badge"],
    ["thinking", filters.thinking.length, "thinking-selected-count", "thinking-badge"],
    ["capabilities", filters.capabilities.length, "capability-selected-count", "capabilities-badge"],
  ];
  for (const [key, count, labelId, badgeId] of groups) {
    const label = byId(String(labelId));
    label.textContent = count ? `${count} selected` : "Nothing selected";
    const badge = byId(String(badgeId));
    badge.dataset.count = String(count);
    badge.hidden = count === 0;
    if (count) {
      badge.textContent = String(count);
    }
    const trigger = byId(`${key}-trigger`);
    const hasValue = count > 0;
    trigger.classList.toggle("has-value", hasValue);
  }
  const budgetTrigger = byId("budget-trigger");
  const budgetBadge = byId("budget-badge");
  const budgetCount = Number(filters.minContext > 0) + Number(filters.maxInput !== null) + Number(filters.maxOutput !== null);
  budgetBadge.dataset.count = String(budgetCount);
  budgetBadge.hidden = budgetCount === 0;
  if (budgetCount) {
    budgetBadge.textContent = String(budgetCount);
  }
  budgetTrigger.classList.toggle("has-value", budgetCount > 0);

  const minContext = byId("filter-min-context");
  if (minContext instanceof HTMLSelectElement) {
    const options = Array.from(minContext.options);
    minContext.value = options.some((option) => Number(option.value) === filters.minContext) ? String(filters.minContext) : "0";
    if (minContext.value !== String(filters.minContext) && filters.minContext > 0) {
      const extra = document.createElement("option");
      extra.value = String(filters.minContext);
      extra.textContent = `At least ${formatTokens(filters.minContext)} tokens`;
      minContext.appendChild(extra);
      minContext.value = extra.value;
    }
  }
  const sortSelect = byId("sort-select");
  if (sortSelect instanceof HTMLSelectElement) {
    sortSelect.value = filters.sort;
  }
  const maxInput = byId("filter-max-input");
  const maxOutput = byId("filter-max-output");
  const active = document.activeElement;
  if (maxInput instanceof HTMLInputElement && (options.forceInputs || active !== maxInput)) {
    maxInput.value = filters.maxInput === null ? "" : String(filters.maxInput);
    setBudgetFieldError(maxInput, "", false);
  }
  if (maxOutput instanceof HTMLInputElement && (options.forceInputs || active !== maxOutput)) {
    maxOutput.value = filters.maxOutput === null ? "" : String(filters.maxOutput);
    setBudgetFieldError(maxOutput, "", false);
  }
  const budgetParts = [];
  if (filters.minContext > 0) {
    budgetParts.push(`≥ ${formatTokens(filters.minContext)} ctx`);
  }
  if (filters.maxInput !== null) {
    budgetParts.push(`Input ≤ ${formatUsd(filters.maxInput)}`);
  }
  if (filters.maxOutput !== null) {
    budgetParts.push(`Output ≤ ${formatUsd(filters.maxOutput)}`);
  }
  byId("budget-summary").textContent = budgetParts.length ? budgetParts.join(" · ") : "Any context · any price";
  byId("clear-search").hidden = !filters.query;
  const search = byId("search-input");
  if (search instanceof HTMLInputElement) {
    if ((options.forceInputs || document.activeElement !== search) && search.value !== filters.query) {
      search.value = filters.query;
    }
    const form = search.closest(".search-form");
    form?.classList.toggle("has-value", Boolean(search.value));
  }
  for (const trigger of document.querySelectorAll('[data-action="toggle-popover"]')) {
    if (trigger instanceof HTMLElement) {
      trigger.setAttribute("aria-expanded", String(trigger.dataset.panel === state.activePanel));
    }
  }
}

/** @param {HTMLInputElement} input @param {string} message @param {boolean} announce */
export function setBudgetFieldError(input, message, announce = true) {
  const error = byId(`${input.id}-error`);
  error.textContent = message;
  error.hidden = !message;
  input.setAttribute("aria-invalid", message ? "true" : "false");
  if (message) {
    input.setAttribute("aria-describedby", `${input.id}-error`);
  } else {
    input.removeAttribute("aria-describedby");
  }
  if (message && announce) {
    input.setAttribute("data-announce", "1");
  }
}

/** @param {AppState} state */
export function renderSummary(state) {
  const catalog = state.catalog;
  const summary = catalog.summary;
  const text = (id, value) => {
    const node = byId(id);
    node.textContent = String(value);
  };
  text("nav-models-count", summary.total_models);
  text("nav-watchlist-count", state.prefs.watchlist.length);
  text("nav-compare-count", state.prefs.compare.length);
  text("hero-total", summary.total_models);
  text("hero-labs", summary.provider_count);
  text("hero-reasoning", summary.reasoning_count);
  text("hero-free", summary.free_count);
  const updated = byId("hero-updated");
  updated.textContent = catalog.fetched_at ? `${formatUtcStamp(catalog.fetched_at)} (${formatRelative(catalog.fetched_at)})` : "not yet loaded";
  if (catalog.fetched_at) {
    updated.setAttribute("datetime", catalog.fetched_at);
    updated.title = `Fetched from ${catalog.source_url}`;
  }
  for (const [key, value] of Object.entries({
    reasoning_count: String(summary.reasoning_count),
    max_context: formatTokens(summary.max_context),
    free_count: String(summary.free_count),
    input_band: `${formatUsd(summary.min_paid_input_price)}–${formatUsd(summary.max_input_price)}`,
  })) {
    const node = document.querySelector(`[data-stat="${key}"]`);
    if (node) {
      node.textContent = value;
    }
  }
  const share = summary.total_models ? Math.round((summary.reasoning_count / summary.total_models) * 100) : 0;
  text("stat-reasoning-share", summary.total_models ? `${share}%` : "—");
  const bar = byId("stat-reasoning-bar");
  if (bar instanceof HTMLElement) {
    bar.style.width = `${share}%`;
  }
  for (const item of document.querySelectorAll('.nav-item[data-action="nav-scope"]')) {
    if (item instanceof HTMLElement) {
      item.setAttribute("aria-current", item.dataset.scope === state.filters.scope ? "page" : "false");
    }
  }
  const watchNav = document.querySelector('.nav-item[data-scope="watchlist"]');
  watchNav?.classList.toggle("is-hot", state.prefs.watchlist.length > 0);
  const compareNav = document.querySelector('.nav-item[data-action="open-compare"]');
  compareNav?.classList.toggle("is-hot", state.prefs.compare.length > 0);
  renderStatus(state);
}

/** @param {AppState} state */
export function renderStatus(state) {
  const pill = byId("header-status");
  const label = byId("header-status-label");
  const banner = byId("data-banner");
  const title = byId("data-banner-title");
  const copy = byId("data-banner-text");
  const refresh = byId("refresh-button");
  const refreshLabel = refresh.querySelector(".refresh-label");
  let status = "live";
  let statusLabel = "Live index";
  if (!state.catalog.models.length) {
    status = "offline";
    statusLabel = "Offline";
  } else if (state.catalog.stale || state.banner) {
    status = "stale";
    statusLabel = "Cached";
  }
  pill.dataset.state = status;
  label.textContent = statusLabel;
  const bannerInfo = state.banner || (state.catalog.stale ? {
    title: state.catalog.models.length ? "Showing the last good snapshot" : "The gateway is out of reach",
    text: `${state.catalog.error || "The catalog could not be refreshed."} ${state.catalog.models.length ? "You can keep exploring the cached index or try again." : "Check your connection and try again."}`,
  } : null);
  banner.hidden = !bannerInfo;
  if (bannerInfo) {
    title.textContent = bannerInfo.title;
    copy.textContent = bannerInfo.text;
  }
  refresh.classList.toggle("is-loading", state.refreshing);
  refresh.toggleAttribute("disabled", state.refreshing);
  refresh.setAttribute("aria-busy", String(state.refreshing));
  if (refreshLabel) {
    refreshLabel.textContent = state.refreshing ? "Refreshing…" : "Refresh";
  }
  const bannerRefreshing = state.refreshing;
  for (const button of banner.querySelectorAll('[data-action="refresh-catalog"]')) {
    if (button instanceof HTMLButtonElement) {
      button.disabled = bannerRefreshing;
      button.setAttribute("aria-busy", String(bannerRefreshing));
    }
  }
}

/** @param {AppState} state */
export function renderActiveFilters(state) {
  const container = byId("active-filters");
  const chips = activeFilterChips(state.filters, state.catalog);
  const hasFilters = hasActiveFilters(state.filters);
  container.hidden = !hasFilters;
  if (!hasFilters) {
    container.innerHTML = "";
    return;
  }
  const readableChips = chips.map((chip) => {
    const display = chip.group === "query" ? `${chip.label} “${chip.value}”` : chip.label;
    return `<span class="filter-chip"><span>${esc(display)}</span><button type="button" data-action="remove-filter" data-group="${esc(chip.group)}" data-value="${esc(chip.value)}" aria-label="${esc(chip.ariaLabel)}">${icon("i-x")}</button></span>`;
  }).join("");
  container.innerHTML = `<span class="panel-label">Refined by</span>${readableChips}<button class="clear-filters-btn" type="button" data-action="clear-all-filters">${icon("i-rotate-ccw")}<span>Clear all</span></button>`;
}

/** Render the results header, list surface, copy counts and pagination. @param {AppState} state */
export function renderResults(state) {
  const summary = byId("results-summary");
  const range = byId("results-range");
  const content = byId("results-content");
  const pagination = byId("pagination");
  const filters = state.filters;
  const active = hasActiveFilters(filters);
  const total = state.total;
  const noun = total === 1 ? "model" : "models";
  const searchFor = filters.query ? ` for “${esc(filters.query)}”` : "";
  summary.innerHTML = state.loading
    ? "Loading models…"
    : `<strong>${total}</strong> ${noun}${searchFor}${active ? ` <span class="summary-filter">· from ${state.catalog.models.length} in the index</span>` : ""}`;
  const first = total ? (state.page - 1) * filters.size + 1 : 0;
  const last = Math.min(state.page * filters.size, total);
  range.textContent = state.loading || total === 0 ? "" : `Showing ${first}–${last} of ${total} · ${SORT_LABELS[filters.sort] || filters.sort}`;

  if (state.loading) {
    content.innerHTML = skeletonHtml(state.pageItems);
  } else if (!state.catalog.models.length || total === 0) {
    content.innerHTML = resultsEmptyHtml(state);
  } else if (filters.view === "cards") {
    content.innerHTML = cardsHtml(state);
  } else {
    content.innerHTML = tableHtml(state);
  }
  pagination.innerHTML = state.loading ? "" : paginationHtml(state);
  pagination.hidden = state.loading || total === 0;

  const copyTrigger = byId("copy-trigger");
  if (copyTrigger instanceof HTMLButtonElement) {
    copyTrigger.disabled = total === 0 || state.loading;
  }
  byId("copy-page-count").textContent = String(state.pageItems.length);
  byId("copy-all-count").textContent = String(total);
  for (const button of document.querySelectorAll("#copy-panel [data-action]")) {
    if (button instanceof HTMLButtonElement) {
      const pageScoped = ["copy-page-csv", "copy-page-json"].includes(button.dataset.action || "");
      button.disabled = state.loading || (pageScoped ? state.pageItems.length === 0 : total === 0);
    }
  }
  const saveView = byId("save-view-button");
  if (saveView instanceof HTMLButtonElement) {
    saveView.disabled = !active || state.loading;
    saveView.title = active ? "Save current search, filters, sort and layout" : "Add a search or filter to save a view";
  }
  byId("views-count").textContent = String(state.prefs.savedViews.length);
  for (const button of document.querySelectorAll('[data-action="set-view"]')) {
    if (button instanceof HTMLElement) {
      button.setAttribute("aria-pressed", String(button.dataset.view === filters.view));
    }
  }
}
