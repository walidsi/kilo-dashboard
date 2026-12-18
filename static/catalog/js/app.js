// @ts-check

import {
  MAX_COMPARE,
  MAX_NOTE,
  MAX_SAVED_VIEWS,
  MAX_SEARCH,
  MAX_VIEW_NAME,
  MIN_VIEW_NAME,
  PAGE_SIZES,
  SORT_LABELS,
  STORAGE_KEY,
  defaultFilters,
  defaultPersisted,
  describeFilters,
  filtersFromParams,
  filtersToParams,
  hasActiveFilters,
  hasKnownParams,
  loadPersisted,
  paginate,
  prepareCatalog,
  queryModels,
  sanitizePersisted,
  savePersisted,
  snapshotFilters,
} from "./catalog.js";
import { publicModel, toCsv } from "./export.js";
import {
  filterProviderRows,
  renderActiveFilters,
  renderFilterOptions,
  renderResults,
  renderStatus,
  renderSummary,
  setBudgetFieldError,
  syncFilterControls,
} from "./render-results.js";
import {
  renderCompareDialog,
  renderCompareTray,
  renderModelDialog,
  renderViewsDialog,
  renderViewsNotice,
} from "./render-dialogs.js";
import {
  copyToClipboard,
  debounce,
  downloadText,
  esc,
  icon,
  isoDateForFilename,
  prefersReducedMotion,
  uniqueId,
} from "./utils.js";

/** @typedef {import('./types.js').AppState} AppState */
/** @typedef {import('./types.js').Catalog} Catalog */
/** @typedef {import('./types.js').Filters} Filters */
/** @typedef {import('./types.js').Model} Model */
/** @typedef {import('./types.js').SavedView} SavedView */
/** @typedef {import('./types.js').ToastOptions} ToastOptions */

const SORT_FIELD = {
  name: { asc: "name-asc", desc: "name-desc", first: "name-asc" },
  thinking: { desc: "thinking-desc", first: "thinking-desc" },
  context: { asc: "context-asc", desc: "context-desc", first: "context-desc" },
  input: { asc: "input-asc", desc: "input-desc", first: "input-asc" },
  output: { asc: "output-asc", desc: "output-desc", first: "output-asc" },
};

/** @param {string} message @returns {Catalog} */
function fallbackCatalog(message) {
  return {
    schema_version: 1,
    fetched_at: null,
    source_url: "https://ai-gateway.kilo.ai/api/v1/models",
    models: [],
    summary: {
      total_models: 0,
      provider_count: 0,
      free_count: 0,
      reasoning_count: 0,
      max_context: null,
      median_context: null,
      max_input_price: null,
      min_paid_input_price: null,
      effort_level_count: 0,
      mode_count: 0,
      routing_count: 0,
      alias_count: 0,
    },
    stale: true,
    error: message,
  };
}

/** @type {AppState} */
const state = {
  catalog: fallbackCatalog("The model index is not loaded."),
  filters: defaultFilters(),
  prefs: defaultPersisted(),
  filtered: [],
  total: 0,
  page: 1,
  totalPages: 1,
  pageItems: [],
  loading: true,
  refreshing: false,
  activePanel: null,
  renamingViewId: null,
  activeViewId: null,
  activeModelId: null,
  noteUndoId: null,
  noteUndoText: null,
  viewsNotice: null,
  confirmFlow: null,
  banner: null,
};

/** @param {string} id @returns {HTMLElement} */
function byId(id) {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required dashboard element #${id}`);
  }
  return node;
}

let storageWarned = false;
let announceTimer = 0;
const dialogFeedbackTimers = new Map();

/** @param {string} text */
function announce(text) {
  const region = byId("sr-announcer");
  region.textContent = "";
  window.clearTimeout(announceTimer);
  announceTimer = window.setTimeout(() => {
    region.textContent = text;
  }, 40);
}

/** @returns {HTMLDialogElement | null} */
function currentDialog() {
  const open = Array.from(document.querySelectorAll("dialog[open]"));
  return open.length ? /** @type {HTMLDialogElement} */ (open[open.length - 1]) : null;
}

function applyTheme() {
  const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  document.documentElement.style.colorScheme = theme;
  const toggle = byId("theme-toggle");
  toggle.innerHTML = icon(theme === "dark" ? "i-sun" : "i-moon");
  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#111310" : "#f3f1ea");
  }
}

/** @param {Model[]} models @param {string} id @returns {Model | undefined} */
function findModel(models, id) {
  return models.find((model) => model.id === id);
}

/** @param {string} id */
function modelById(id) {
  return findModel(state.catalog.models, id);
}

function persistPrefs() {
  state.prefs.view = state.filters.view;
  state.prefs.size = state.filters.size;
  const ok = savePersisted(state.prefs);
  if (!ok && !storageWarned) {
    storageWarned = true;
    notify({
      tone: "error",
      title: "Browser storage is unavailable",
      message: "Your browser blocked local persistence. Changes will last for this visit only.",
      duration: 7000,
    });
  }
  return ok;
}

/** @param {Omit<Filters, "page">} saved @param {Omit<Filters, "page">} current */
function sameFilterSnapshot(saved, current) {
  const sameSet = (a, b) => a.length === b.length && a.every((item) => b.includes(item));
  return (
    saved.query === current.query &&
    saved.minContext === current.minContext &&
    saved.maxInput === current.maxInput &&
    saved.maxOutput === current.maxOutput &&
    saved.sort === current.sort &&
    saved.view === current.view &&
    saved.size === current.size &&
    saved.scope === current.scope &&
    sameSet(saved.providers, current.providers) &&
    sameSet(saved.thinking, current.thinking) &&
    sameSet(saved.capabilities, current.capabilities)
  );
}

function computeActiveView() {
  const current = snapshotFilters(state.filters);
  const matched = state.prefs.savedViews.find((view) => sameFilterSnapshot(view.filters, current));
  state.activeViewId = matched ? matched.id : null;
}

function deriveResults() {
  state.prefs.view = state.filters.view;
  state.prefs.size = state.filters.size;
  state.filtered = queryModels(state.catalog.models, state.filters, {
    watchlistIds: new Set(state.prefs.watchlist),
  });
  const page = paginate(state.filtered, state.filters.page, state.filters.size);
  state.total = page.total;
  state.page = page.page;
  state.totalPages = page.totalPages;
  state.pageItems = page.pageItems;
  if (state.filters.page !== page.page) {
    state.filters.page = page.page;
  }
  computeActiveView();
}

/** @param {{forceInputs?: boolean}} [options] */
function renderAll(options = {}) {
  deriveResults();
  renderSummary(state);
  syncFilterControls(state, { forceInputs: Boolean(options.forceInputs) });
  renderActiveFilters(state);
  renderResults(state);
  renderCompareTray(state);
}

/** @param {boolean} replace */
function writeURL(replace) {
  const query = filtersToParams(state.filters).toString();
  const next = `${window.location.pathname}${query ? `?${query}` : ""}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (replace || next === current) {
    window.history.replaceState(null, "", next);
  } else {
    window.history.pushState(null, "", next);
  }
  state.prefs.lastQuery = query;
  persistPrefs();
}

const scheduleURLReplace = debounce(() => {
  writeURL(true);
}, 220);

/** @param {string} panel */
function syncPanels(panel) {
  for (const node of document.querySelectorAll(".popover-panel")) {
    if (node instanceof HTMLElement) {
      node.hidden = node.id !== `${panel}-panel`;
    }
  }
  for (const trigger of document.querySelectorAll('[data-action="toggle-popover"]')) {
    if (trigger instanceof HTMLElement) {
      trigger.setAttribute("aria-expanded", String(trigger.dataset.panel === panel));
    }
  }
}

/** @param {string} panel */
function togglePanel(panel) {
  if (state.activePanel === panel) {
    closePopovers(true);
    return;
  }
  state.activePanel = panel;
  syncPanels(panel);
}

/** @param {boolean} [returnFocus] */
function closePopovers(returnFocus = false) {
  const previous = state.activePanel;
  if (!previous) {
    return;
  }
  state.activePanel = null;
  syncPanels(null);
  if (returnFocus) {
    const trigger = previous === "copy" ? byId("copy-trigger") : byId(`${previous}-trigger`);
    trigger.focus({ preventScroll: true });
  }
}

/** @param {string} message @param {"info" | "success" | "error"} [tone] */
function showDialogMessage(dialogId, message, tone = "info") {
  const dialog = byId(dialogId);
  const footer = dialog.querySelector(".sheet-foot, .dialog-foot");
  if (!footer) {
    return;
  }
  let region = dialog.querySelector(":scope > .dialog-feedback");
  if (!(region instanceof HTMLElement)) {
    region = document.createElement("div");
    region.className = "inline-status dialog-feedback";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    footer.insertAdjacentElement("beforebegin", region);
  }
  region.classList.toggle("is-error", tone === "error");
  region.textContent = message;
  region.hidden = false;
  window.clearTimeout(dialogFeedbackTimers.get(dialogId));
  dialogFeedbackTimers.set(
    dialogId,
    window.setTimeout(() => {
      region.remove();
      dialogFeedbackTimers.delete(dialogId);
    }, 4800),
  );
}

/** @param {string} dialogId */
function clearDialogMessage(dialogId) {
  window.clearTimeout(dialogFeedbackTimers.get(dialogId));
  dialogFeedbackTimers.delete(dialogId);
  byId(dialogId).querySelector(":scope > .dialog-feedback")?.remove();
}

/** @param {string} dialogId */
function showDialog(dialogId) {
  const dialog = byId(dialogId);
  if (dialog instanceof HTMLDialogElement) {
    dismissAllToasts();
    closePopovers(false);
    if (!dialog.open) {
      dialog.showModal();
    }
  }
}

/** @param {string} dialogId */
function closeDialog(dialogId) {
  const dialog = byId(dialogId);
  if (dialog instanceof HTMLDialogElement && dialog.open) {
    dialog.close();
  }
}

/** @param {string} dialogId */
function clearOtherDialogs(dialogId) {
  for (const item of document.querySelectorAll("dialog[open]")) {
    if (item instanceof HTMLDialogElement && item.id !== dialogId) {
      item.close();
    }
  }
}

/* --------------------------------------------------------------------------
   Toasts
   -------------------------------------------------------------------------- */

/** @typedef {{id: string, el: HTMLElement, invoker: HTMLElement | null, timer: number, remaining: number, startedAt: number, paused: boolean}} ToastEntry */
/** @type {Map<string, ToastEntry>} */
const toastEntries = new Map();
let toastSequence = 0;

function dismissAllToasts() {
  for (const entry of toastEntries.values()) {
    window.clearTimeout(entry.timer);
    entry.el.remove();
  }
  toastEntries.clear();
  syncToastRegion();
}

function syncToastRegion() {
  const region = byId("toast-region");
  if (!toastEntries.size) {
    if (region.matches(":popover-open") && typeof region.hidePopover === "function") {
      try {
        region.hidePopover();
      } catch {
        // The popover may already be closed by the browser.
      }
    }
    region.classList.remove("is-fallback");
    return;
  }
  if (typeof region.showPopover === "function") {
    try {
      if (!region.matches(":popover-open")) {
        region.showPopover();
      }
    } catch {
      region.classList.add("is-fallback");
    }
  } else {
    region.classList.add("is-fallback");
  }
}

/** @param {string} id @param {{auto?: boolean}} [options] */
function dismissToast(id, options = {}) {
  const entry = toastEntries.get(id);
  if (!entry) {
    return;
  }
  window.clearTimeout(entry.timer);
  toastEntries.delete(id);
  const hadFocus = entry.el.contains(document.activeElement);
  const leaving = entry.el;
  leaving.classList.add("is-leaving");
  window.setTimeout(() => {
    leaving.remove();
    syncToastRegion();
    if (hadFocus) {
      const remaining = Array.from(toastEntries.values());
      const next = remaining[remaining.length - 1];
      const nextClose = next ? next.el.querySelector(".toast-close") : null;
      if (nextClose instanceof HTMLElement) {
        nextClose.focus({ preventScroll: true });
      } else if (entry.invoker && entry.invoker.isConnected) {
        entry.invoker.focus({ preventScroll: true });
      } else {
        announce("Notification dismissed.");
      }
    }
  }, prefersReducedMotion() ? 0 : (options.auto ? 180 : 0));
}

/** @param {ToastOptions} options */
function showToast(options) {
  const tone = options.tone || "info";
  const title = options.title || "";
  const message = options.message || "";
  const actions = options.actions || [];
  if (!title) {
    return "";
  }
  while (toastEntries.size >= 3) {
    const oldest = toastEntries.keys().next().value;
    if (typeof oldest !== "string") {
      break;
    }
    dismissToast(oldest, { auto: true });
  }
  const invoker = document.activeElement instanceof HTMLElement && !document.activeElement.closest("#toast-region") ? document.activeElement : null;
  const id = `toast-${++toastSequence}`;
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.tone = tone;
  el.setAttribute("role", tone === "error" ? "alert" : "status");
  const iconName = tone === "error" ? "i-triangle-alert" : tone === "success" ? "i-circle-check" : "i-info";
  const actionHtml = actions.map((action, index) => `<button class="toast-action" type="button" data-toast-action="${index}">${esc(action.label)}</button>`).join("");
  el.innerHTML = `<span class="toast-mark">${icon(iconName)}</span>
    <div class="toast-copy"><strong>${esc(title)}</strong>${message ? `<span>${esc(message)}</span>` : ""}</div>
    <div class="toast-actions">${actionHtml}<button class="toast-close" type="button" aria-label="Dismiss notification">${icon("i-x")}</button></div>`;
  byId("toast-region").append(el);
  const duration = options.duration ?? (actions.length ? 8500 : tone === "error" ? 8000 : 4500);
  /** @type {ToastEntry} */
  const entry = { id, el, invoker, timer: 0, remaining: duration, startedAt: Date.now(), paused: false };
  const arm = () => {
    if (entry.paused || !toastEntries.has(id)) {
      return;
    }
    entry.startedAt = Date.now();
    window.clearTimeout(entry.timer);
    entry.timer = window.setTimeout(() => {
      if (el.contains(document.activeElement)) {
        entry.remaining = 2500;
        arm();
        return;
      }
      dismissToast(id, { auto: true });
    }, Math.max(0, entry.remaining));
  };
  const pause = () => {
    if (entry.paused) {
      return;
    }
    entry.paused = true;
    window.clearTimeout(entry.timer);
    entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt));
  };
  const resume = () => {
    if (!entry.paused) {
      return;
    }
    entry.paused = false;
    arm();
  };
  el.addEventListener("mouseenter", pause);
  el.addEventListener("mouseleave", resume);
  el.addEventListener("focusin", pause);
  el.addEventListener("focusout", (event) => {
    if (!el.contains(/** @type {Node | null} */ (/** @type {FocusEvent} */ (event).relatedTarget))) {
      resume();
    }
  });
  el.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const actionButton = target ? target.closest("[data-toast-action]") : null;
    if (actionButton) {
      const index = Number(actionButton.getAttribute("data-toast-action"));
      const action = actions[index];
      dismissToast(id);
      action?.action();
      return;
    }
    if (target && target.closest(".toast-close")) {
      dismissToast(id);
    }
  });
  toastEntries.set(id, entry);
  syncToastRegion();
  arm();
  const spoken = `${title}${message ? `. ${message}` : ""}${actions.length ? ". Actions available." : ""}`;
  const notifyApi = /** @type {any} */ (document).ariaNotify;
  if (typeof notifyApi === "function") {
    try {
      notifyApi.call(document, spoken);
    } catch {
      // ariaNotify is an enhancement; the status role is the baseline.
    }
  } else {
    announce(spoken);
  }
  return id;
}

/**
 * Supplemental feedback: inside a modal it stays inline so it is not missed
 * behind the inert page; outside a modal it uses the persistent toast region.
 * @param {ToastOptions} options
 */
function notify(options) {
  const dialog = currentDialog();
  if (dialog) {
    const combined = options.message ? `${options.title || ""} — ${options.message}` : options.title || "";
    showDialogMessage(dialog.id, combined, options.tone === "error" ? "error" : "info");
    return;
  }
  showToast(options);
}

/* --------------------------------------------------------------------------
   Clipboard and export
   -------------------------------------------------------------------------- */

/** @param {Element | null | undefined} button @param {string} label @param {string} [iconName] */
function flashButton(button, label, iconName = "i-check") {
  if (!(button instanceof HTMLElement)) {
    return;
  }
  const text = button.querySelector("span");
  const use = button.querySelector("use");
  const originalLabel = text ? text.textContent : null;
  const originalIcon = use ? use.getAttribute("href") : null;
  if (text && originalLabel) {
    text.textContent = label;
  } else if (button.classList.contains("copy-id-button") && use && originalIcon) {
    use.setAttribute("href", `#${iconName}`);
    button.classList.add("is-copied");
  }
  window.setTimeout(() => {
    if (!button.isConnected) {
      return;
    }
    if (text && originalLabel !== null) {
      text.textContent = originalLabel;
    }
    if (use && originalIcon) {
      use.setAttribute("href", originalIcon);
    }
    button.classList.remove("is-copied");
  }, 1500);
}

/** @param {string} id @param {Element | null} button */
async function copyModelId(id, button) {
  const model = modelById(id);
  if (!model) {
    return;
  }
  const ok = await copyToClipboard(model.id);
  if (ok) {
    flashButton(button, "Copied");
    notify({ tone: "success", title: "Model ID copied", message: model.id, duration: 2600 });
  } else {
    notify({ tone: "error", title: "Couldn't copy the ID", message: "Your browser blocked clipboard access. Select the ID and copy it manually." });
  }
}

/** @param {string} id @param {Element | null} button */
async function copyModelJson(id, button) {
  const model = modelById(id);
  if (!model) {
    return;
  }
  const ok = await copyToClipboard(JSON.stringify(publicModel(model), null, 2));
  if (ok) {
    flashButton(button, "Copied JSON");
    notify({ tone: "success", title: "Model record copied", message: `${model.name} as JSON.`, duration: 2800 });
  } else {
    notify({ tone: "error", title: "Couldn't copy the record", message: "Your browser blocked clipboard access." });
  }
}

/** @param {"csv" | "json" | "ids"} kind @param {"page" | "all"} scope */
async function copyModels(kind, scope) {
  const items = scope === "page" ? state.pageItems : state.filtered;
  if (!items.length) {
    notify({ tone: "error", title: "Nothing to copy", message: "No models match the current view." });
    return;
  }
  let text = "";
  if (kind === "csv") {
    text = toCsv(items, state.catalog);
  } else if (kind === "json") {
    const exportModels = items.map(publicModel);
    text = JSON.stringify(
      {
        source_url: state.catalog.source_url,
        catalog_fetched_at: state.catalog.fetched_at,
        exported_at: new Date().toISOString(),
        count: exportModels.length,
        models: exportModels,
      },
      null,
      2,
    );
  } else {
    text = items.map((model) => model.id).join("\n");
  }
  const ok = await copyToClipboard(text);
  if (!ok) {
    notify({
      tone: "error",
      title: "Couldn't access the clipboard",
      message: "Your browser blocked the copy. Download the CSV instead.",
      actions: [{ label: "Download CSV", action: downloadModelsCsv }],
    });
    return;
  }
  closePopovers(false);
  const noun = items.length === 1 ? "model" : "models";
  const title = kind === "ids"
    ? `${items.length} ${items.length === 1 ? "model ID" : "model IDs"} copied`
    : `Copied ${items.length} ${noun} as ${kind.toUpperCase()}`;
  notify({
    tone: "success",
    title,
    message: scope === "page" ? "From the visible page." : "From all matching models.",
    duration: 3600,
  });
}

function downloadModelsCsv() {
  const items = state.filtered;
  if (!items.length) {
    notify({ tone: "error", title: "Nothing to download", message: "No models match the current view." });
    return;
  }
  closePopovers(false);
  downloadText(`kilo-models-${isoDateForFilename()}.csv`, `\ufeff${toCsv(items, state.catalog)}`, "text/csv;charset=utf-8");
  notify({
    tone: "success",
    title: "CSV download started",
    message: `${items.length} ${items.length === 1 ? "model" : "models"} exported from the current view.`,
    duration: 3600,
  });
}

/* --------------------------------------------------------------------------
   Catalog lifecycle
   -------------------------------------------------------------------------- */

/** @param {Catalog} catalog */
function adoptCatalog(catalog) {
  state.catalog = catalog;
  if (catalog.models.length) {
    const ids = new Set(catalog.models.map((model) => model.id));
    state.prefs = sanitizePersisted(state.prefs, ids);
    if (state.activeModelId && !ids.has(state.activeModelId)) {
      const open = byId("model-dialog");
      if (open instanceof HTMLDialogElement && open.open) {
        open.close();
      }
      state.activeModelId = null;
    }
  }
  // Re-validate current filters against the fresh provider/capability lists.
  const params = filtersToParams(state.filters);
  params.set("page", String(state.filters.page));
  params.set("view", state.filters.view);
  params.set("size", String(state.filters.size));
  state.filters = filtersFromParams(params, state.catalog, state.filters);
  renderFilterOptions(state.catalog);
}

/** @param {{initial?: boolean}} [options] */
async function refreshCatalog(options = {}) {
  if (state.refreshing) {
    return;
  }
  closePopovers(false);
  state.refreshing = true;
  state.banner = null;
  renderStatus(state);
  const meta = document.querySelector('meta[name="csrf-token"]');
  const token = meta ? meta.getAttribute("content") || "" : "";
  try {
    const response = await fetch("/api/models/refresh/", {
      method: "POST",
      headers: { Accept: "application/json", "X-CSRFToken": token },
      credentials: "same-origin",
    });
    /** @type {any} */
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || !payload || payload.ok !== true || !payload.catalog) {
      throw new Error(payload?.error || `Kilo Gateway refresh failed (HTTP ${response.status}).`);
    }
    const catalog = prepareCatalog(payload.catalog);
    state.refreshing = false;
    adoptCatalog(catalog);
    state.banner = null;
    renderAll({ forceInputs: false });
    writeURL(true);
    renderOpenDialogs();
    if (!options.initial || state.catalog.models.length) {
      showToast({
        tone: "success",
        title: "Catalog refreshed",
        message: `${catalog.models.length} models from Kilo Gateway.`,
        duration: 3600,
      });
    }
  } catch (error) {
    state.refreshing = false;
    const message = error instanceof Error ? error.message : "The gateway could not be reached.";
    state.banner = {
      title: state.catalog.models.length ? "Showing the last good snapshot" : "The gateway is out of reach",
      text: `${message} ${state.catalog.models.length ? "Your current index is still available." : "No cached snapshot is available yet. Check the connection and try again."}`,
    };
    if (state.catalog.models.length) {
      state.catalog.stale = true;
    }
    renderStatus(state);
    if (state.loading) {
      state.loading = false;
      renderResults(state);
    }
    notify({
      tone: "error",
      title: "Refresh failed",
      message,
      duration: 8000,
      actions: [{ label: "Retry", action: () => { void refreshCatalog(); } }],
    });
  }
}

function renderOpenDialogs() {
  const dialog = currentDialog();
  if (!dialog) {
    return;
  }
  if (dialog.id === "model-dialog" && state.activeModelId) {
    renderModelDialog(state);
  } else if (dialog.id === "compare-dialog") {
    renderCompareDialog(state);
  } else if (dialog.id === "views-dialog") {
    renderViewsDialog(state);
  }
}

/* --------------------------------------------------------------------------
   Filter and navigation actions
   -------------------------------------------------------------------------- */

/** @param {boolean} [push] @param {boolean} [forceInputs] */
function applyFiltersChange(push = true, forceInputs = false) {
  state.filters.page = 1;
  renderAll({ forceInputs });
  writeURL(!push);
}

function clearAllFilters() {
  const { view, size } = state.filters;
  state.filters = { ...defaultFilters(), view, size };
  applyFiltersChange(true, true);
  announce("All filters cleared.");
}

/** @param {string} group @param {string} value */
function removeFilter(group, value) {
  const filters = state.filters;
  if (group === "scope") {
    filters.scope = "all";
  } else if (group === "query") {
    filters.query = "";
  } else if (group === "providers" || group === "thinking" || group === "capabilities") {
    filters[group] = filters[group].filter((item) => item !== value);
  } else if (group === "minContext") {
    filters.minContext = 0;
  } else if (group === "maxInput") {
    filters.maxInput = null;
  } else if (group === "maxOutput") {
    filters.maxOutput = null;
  } else {
    return;
  }
  applyFiltersChange(true, true);
  window.requestAnimationFrame(() => {
    const next = document.querySelector("#active-filters .filter-chip button");
    if (next instanceof HTMLElement) {
      next.focus({ preventScroll: true });
    } else {
      byId("search-input").focus({ preventScroll: true });
    }
  });
}

/** @param {string} field */
function sortFromHeader(field) {
  const definition = SORT_FIELD[/** @type {keyof typeof SORT_FIELD} */ (field)];
  if (!definition) {
    return;
  }
  let next = definition.first;
  if (state.filters.sort === definition.desc && definition.asc) {
    next = definition.asc;
  } else if (state.filters.sort === definition.asc && definition.desc) {
    next = definition.desc;
  }
  state.filters.sort = /** @type {import('./types.js').SortKey} */ (next);
  state.filters.page = 1;
  renderAll();
  writeURL(false);
  const label = SORT_LABELS[state.filters.sort];
  announce(`Sorted by ${label}.`);
  // Keep keyboard focus on the activated column header after the table refresh.
  window.requestAnimationFrame(() => {
    const button = document.querySelector(`#results-content [data-action="sort"][data-sort="${field}"]`);
    if (button instanceof HTMLElement) {
      button.focus({ preventScroll: true });
    }
  });
}

/** @param {HTMLInputElement} input */
function validateBudgetInput(input) {
  const raw = input.value.trim();
  if (raw === "") {
    setBudgetFieldError(input, "", false);
    return { valid: true, value: /** @type {number | null} */ (null) };
  }
  const number = Number(raw);
  let message = "";
  if (!Number.isFinite(number)) {
    message = "Enter a number, or leave blank for no limit.";
  } else if (number < 0) {
    message = "Price can't be negative.";
  } else if (number > 1_000_000) {
    message = "Keep the limit at $1,000,000 or less.";
  }
  setBudgetFieldError(input, message, false);
  if (message) {
    announce(message);
    return { valid: false, value: /** @type {number | null} */ (null) };
  }
  return { valid: true, value: number };
}

/* --------------------------------------------------------------------------
   Dialog flows: model dossier, notes, compare, saved views
   -------------------------------------------------------------------------- */

/** @param {string} id */
function openModel(id) {
  const model = modelById(id);
  if (!model) {
    return;
  }
  closePopovers(false);
  clearOtherDialogs("model-dialog");
  state.activeModelId = id;
  state.noteUndoId = null;
  state.noteUndoText = null;
  renderModelDialog(state);
  showDialog("model-dialog");
}

/** @param {string} id @param {string} [actionName] */
function syncModelDialogAction(id, actionName) {
  const dialog = byId("model-dialog");
  if (!(dialog instanceof HTMLDialogElement) || !dialog.open || state.activeModelId !== id) {
    return;
  }
  const model = modelById(id);
  if (!model) {
    return;
  }
  if (actionName === "toggle-watch") {
    const active = state.prefs.watchlist.includes(id);
    const button = dialog.querySelector(`[data-action="toggle-watch"][data-id="${CSS.escape(id)}"]`);
    if (button instanceof HTMLElement) {
      button.setAttribute("aria-pressed", String(active));
      const label = button.querySelector("span");
      if (label) {
        label.textContent = active ? "On your watchlist" : "Add to watchlist";
      }
    }
  } else if (actionName === "toggle-compare") {
    const active = state.prefs.compare.includes(id);
    const button = dialog.querySelector(`[data-action="toggle-compare"][data-id="${CSS.escape(id)}"]`);
    if (button instanceof HTMLElement) {
      button.setAttribute("aria-pressed", String(active));
      const label = button.querySelector("span");
      if (label) {
        label.textContent = active ? "In comparison" : "Add to compare";
      }
    }
  }
}

/** @param {HTMLElement} origin @param {string} actionName @param {string} id */
function restorePrefActionFocus(origin, actionName, id) {
  const escaped = CSS.escape(id);
  if (origin.closest("#model-dialog")) {
    syncModelDialogAction(id, actionName);
    return;
  }
  if (origin.closest("#compare-dialog")) {
    const dialog = byId("compare-dialog");
    const target = dialog.querySelector(`[data-action="toggle-compare"][data-id="${escaped}"]`);
    if (target instanceof HTMLElement) {
      target.focus({ preventScroll: true });
    } else {
      const close = dialog.querySelector('[data-action="close-dialog"]');
      if (close instanceof HTMLElement) {
        close.focus({ preventScroll: true });
      }
    }
    return;
  }
  if (origin.closest("#compare-tray")) {
    const trayRemove = document.querySelector("#compare-tray [data-action='toggle-compare']");
    if (trayRemove instanceof HTMLElement) {
      trayRemove.focus({ preventScroll: true });
    } else {
      const rowToggle = document.querySelector(`#results-content [data-action="${actionName}"][data-id="${escaped}"]`);
      if (rowToggle instanceof HTMLElement) {
        rowToggle.focus({ preventScroll: true });
      }
    }
    return;
  }
  const replacement = document.querySelector(`#results-content [data-action="${actionName}"][data-id="${escaped}"]`);
  if (replacement instanceof HTMLElement) {
    replacement.focus({ preventScroll: true });
  }
}

/** @param {string} id @param {HTMLElement} origin */
function toggleWatch(id, origin) {
  const model = modelById(id);
  if (!model) {
    return;
  }
  const index = state.prefs.watchlist.indexOf(id);
  const added = index < 0;
  if (added) {
    state.prefs.watchlist.push(id);
  } else {
    state.prefs.watchlist.splice(index, 1);
  }
  persistPrefs();
  renderAll();
  restorePrefActionFocus(origin, "toggle-watch", id);
  const restore = () => {
    const current = state.prefs.watchlist.indexOf(id);
    if (added && current >= 0) {
      state.prefs.watchlist.splice(current, 1);
    } else if (!added && current < 0) {
      state.prefs.watchlist.splice(Math.min(index, state.prefs.watchlist.length), 0, id);
    }
    persistPrefs();
    renderAll();
  };
  const dialog = currentDialog();
  if (dialog) {
    showDialogMessage(dialog.id, added ? `Added ${model.name} to your watchlist.` : `Removed ${model.name} from your watchlist.`, "info");
  } else {
    showToast({
      tone: "success",
      title: added ? "Added to watchlist" : "Removed from watchlist",
      message: model.name,
      duration: 5600,
      actions: [{ label: "Undo", action: restore }],
    });
  }
}

/** @param {string} id @param {HTMLElement} origin */
function toggleCompare(id, origin) {
  const model = modelById(id);
  if (!model) {
    return;
  }
  const index = state.prefs.compare.indexOf(id);
  const added = index < 0;
  const dialogOpen = Boolean(currentDialog());
  if (added && state.prefs.compare.length >= MAX_COMPARE) {
    notify({
      tone: "error",
      title: "Comparison is full",
      message: `You can compare up to ${MAX_COMPARE} models. Remove one from the tray first.`,
    });
    // The error is shown inline if a modal is open; bring focus to its message.
    const dialog = currentDialog();
    if (dialog) {
      dialog.querySelector(".dialog-feedback")?.setAttribute("tabindex", "-1");
    }
    return;
  }
  if (added) {
    state.prefs.compare.push(id);
  } else {
    state.prefs.compare.splice(index, 1);
  }
  persistPrefs();
  if (dialogOpen && byId("compare-dialog").hasAttribute("open")) {
    renderCompareDialog(state);
  }
  renderAll();
  restorePrefActionFocus(origin, "toggle-compare", id);
  const undo = () => {
    const current = state.prefs.compare.indexOf(id);
    if (added && current >= 0) {
      state.prefs.compare.splice(current, 1);
    } else if (!added && current < 0) {
      state.prefs.compare.splice(Math.min(index, state.prefs.compare.length), 0, id);
    }
    persistPrefs();
    renderAll();
  };
  const dialog = currentDialog();
  if (dialog) {
    const count = state.prefs.compare.length;
    showDialogMessage(dialog.id, added ? `Added ${model.name} to comparison (${count}/${MAX_COMPARE}).` : `Removed ${model.name} from comparison.`, "info");
  } else {
    const count = state.prefs.compare.length;
    showToast({
      tone: "success",
      title: added ? "Added to comparison" : "Removed from comparison",
      message: `${model.name} · ${count}/${MAX_COMPARE}`,
      duration: 5600,
      actions: [
        ...(count >= 2 ? [{ label: "Compare now", action: openCompare }] : []),
        { label: "Undo", action: undo },
      ],
    });
  }
}

function openCompare() {
  closePopovers(false);
  clearOtherDialogs("compare-dialog");
  renderCompareDialog(state);
  showDialog("compare-dialog");
}

function clearCompare() {
  if (!state.prefs.compare.length) {
    return;
  }
  const previous = [...state.prefs.compare];
  state.prefs.compare = [];
  persistPrefs();
  if (byId("compare-dialog").hasAttribute("open")) {
    renderCompareDialog(state);
  }
  renderAll();
  const restore = () => {
    state.prefs.compare = previous.filter((id) => modelById(id));
    persistPrefs();
    renderAll();
    if (byId("compare-dialog").hasAttribute("open")) {
      renderCompareDialog(state);
    }
  };
  const dialog = currentDialog();
  if (dialog) {
    showDialogMessage(dialog.id, "Comparison cleared.", "success");
  } else {
    showToast({
      tone: "success",
      title: "Comparison cleared",
      message: `${previous.length} ${previous.length === 1 ? "model" : "models"} removed.`,
      duration: 6000,
      actions: [{ label: "Undo", action: restore }],
    });
  }
}

/* --------------------------------------------------------------------------
   Notes
   -------------------------------------------------------------------------- */

/** @param {string} id @param {number} length */
function updateNoteCounter(length) {
  const counter = byId("note-counter");
  counter.textContent = `${length} / ${MAX_NOTE}`;
  counter.style.color = length > MAX_NOTE ? "var(--accent-strong)" : "";
}

/** @param {string} message @param {"muted" | "success" | "error"} tone */
function setNoteStatus(message, tone) {
  const status = byId("note-status");
  status.textContent = message;
  status.classList.toggle("is-success", tone === "success");
  status.classList.toggle("is-error", tone === "error");
}

function saveNote() {
  const id = state.activeModelId;
  if (!id) {
    return;
  }
  const input = byId("note-input");
  if (!(input instanceof HTMLTextAreaElement)) {
    return;
  }
  if (input.value.length > MAX_NOTE) {
    setNoteStatus(`Notes are limited to ${MAX_NOTE} characters. Trim ${input.value.length - MAX_NOTE} to save.`, "error");
    input.setAttribute("aria-invalid", "true");
    input.focus();
    return;
  }
  input.setAttribute("aria-invalid", "false");
  const text = input.value.trim();
  const previous = state.prefs.notes[id] || "";
  if (text) {
    state.prefs.notes[id] = text;
    state.noteUndoId = null;
    state.noteUndoText = null;
  } else if (previous) {
    delete state.prefs.notes[id];
    state.noteUndoId = id;
    state.noteUndoText = previous;
  } else {
    delete state.prefs.notes[id];
    state.noteUndoId = null;
    state.noteUndoText = null;
  }
  input.value = text;
  updateNoteCounter(text.length);
  const undo = byId("note-undo");
  undo.hidden = !(state.noteUndoId === id && state.noteUndoText);
  const ok = persistPrefs();
  renderAll();
  if (!ok) {
    setNoteStatus("Saved for this tab only — browser storage is blocked.", "error");
  } else if (!text && previous) {
    setNoteStatus("Note cleared. Undo is available for a moment.", "success");
  } else if (text) {
    setNoteStatus("Note saved in this browser.", "success");
  } else {
    setNoteStatus("Nothing to save yet.", "muted");
  }
}

function undoNote() {
  const id = state.activeModelId;
  if (!id || state.noteUndoId !== id || !state.noteUndoText) {
    return;
  }
  const restored = state.noteUndoText;
  state.prefs.notes[id] = restored;
  state.noteUndoId = null;
  state.noteUndoText = null;
  persistPrefs();
  renderAll();
  const input = byId("note-input");
  if (input instanceof HTMLTextAreaElement) {
    input.value = restored;
    updateNoteCounter(restored.length);
    input.setAttribute("aria-invalid", "false");
    input.focus();
  }
  const undo = byId("note-undo");
  undo.hidden = true;
  setNoteStatus("Note restored.", "success");
}

/* --------------------------------------------------------------------------
   Saved views
   -------------------------------------------------------------------------- */

/** @param {string} message @param {"info" | "error"} [tone] @param {(() => void) | undefined} [undo] */
function setViewsNotice(message, tone = "info", undo) {
  state.viewsNotice = { message, tone, undo };
  renderViewsNotice(state);
}

function openViews() {
  clearOtherDialogs("views-dialog");
  state.renamingViewId = null;
  state.viewsNotice = null;
  renderViewsDialog(state);
  showDialog("views-dialog");
}

/** @param {string | null} [from] */
function openSaveView(from = null) {
  if (!hasActiveFilters(state.filters)) {
    if (from === "views" && byId("views-dialog").open) {
      setViewsNotice("Add a search or filter first, then save it as a view.", "error");
    }
    return;
  }
  if (from === "views") {
    closeDialog("views-dialog");
  }
  clearOtherDialogs("save-view-dialog");
  const form = byId("save-view-form");
  if (form instanceof HTMLFormElement) {
    form.reset();
  }
  const input = byId("view-name-input");
  if (input instanceof HTMLInputElement) {
    input.setAttribute("aria-invalid", "false");
    input.setAttribute("aria-describedby", "view-name-help");
    const errorEl = byId("view-name-error");
    errorEl.textContent = "";
    errorEl.hidden = true;
    const hint = byId("save-view-help");
    hint.textContent = describeFilters(snapshotFilters(state.filters), state.catalog);
  }
  byId("view-name-count").textContent = `0 / ${MAX_VIEW_NAME}`;
  showDialog("save-view-dialog");
  if (input instanceof HTMLInputElement) {
    input.value = "";
    input.focus();
  }
}

/** @param {string} name @param {string | null} excludeId @returns {string} */
function validateViewName(name, excludeId = null) {
  const trimmed = name.trim();
  if (trimmed.length < MIN_VIEW_NAME) {
    return `Use at least ${MIN_VIEW_NAME} characters for the view name.`;
  }
  if (trimmed.length > MAX_VIEW_NAME) {
    return `Keep the view name to ${MAX_VIEW_NAME} characters or fewer.`;
  }
  const duplicate = state.prefs.savedViews.some((view) => view.id !== excludeId && view.name.toLowerCase() === trimmed.toLowerCase());
  if (duplicate) {
    return "You already have a view with this name. Try a different one.";
  }
  if (!excludeId && state.prefs.savedViews.length >= MAX_SAVED_VIEWS) {
    return `You have reached ${MAX_SAVED_VIEWS} saved views. Delete one before saving another.`;
  }
  return "";
}

/** @param {HTMLInputElement} input @param {HTMLElement} errorEl @param {string} message @param {string | null} baseHelpId */
function setViewFieldError(input, errorEl, message, baseHelpId = null) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
  input.setAttribute("aria-invalid", message ? "true" : "false");
  if (message) {
    input.setAttribute("aria-describedby", baseHelpId ? `${baseHelpId} ${errorEl.id}` : errorEl.id);
  } else if (baseHelpId) {
    input.setAttribute("aria-describedby", baseHelpId);
  } else {
    input.removeAttribute("aria-describedby");
  }
}

/** @param {HTMLFormElement} form */
function submitSaveView(form) {
  const input = byId("view-name-input");
  const errorEl = byId("view-name-error");
  if (!(input instanceof HTMLInputElement)) {
    return;
  }
  const name = input.value.trim();
  const message = validateViewName(name);
  if (message) {
    setViewFieldError(input, errorEl, message, "view-name-help");
    input.focus();
    return;
  }
  const now = new Date().toISOString();
  /** @type {SavedView} */
  const view = {
    id: uniqueId("view"),
    name,
    filters: snapshotFilters(state.filters),
    createdAt: now,
    updatedAt: now,
  };
  state.prefs.savedViews.unshift(view);
  const ok = persistPrefs();
  closeDialog("save-view-dialog");
  renderAll();
  const toastMessage = ok ? "Ready whenever you need it in Views." : "Stored for this tab only — browser storage is blocked.";
  showToast({
    tone: ok ? "success" : "error",
    title: "View saved",
    message: `${name} · ${toastMessage}`,
    duration: 6000,
    actions: [{ label: "Open views", action: openViews }],
  });
  announce(`Saved view ${name}.`);
}

/** @param {string} id */
function applySavedView(id) {
  const view = state.prefs.savedViews.find((item) => item.id === id);
  if (!view) {
    return;
  }
  const base = { ...defaultFilters(), view: view.filters.view, size: view.filters.size };
  const params = filtersToParams({ ...view.filters, page: 1 });
  params.set("view", view.filters.view);
  params.set("size", String(view.filters.size));
  state.filters = filtersFromParams(params, state.catalog, base);
  state.filters.page = 1;
  closeDialog("views-dialog");
  renderAll({ forceInputs: true });
  writeURL(false);
  const target = byId("catalog-section");
  target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  showToast({
    tone: "success",
    title: "View applied",
    message: `${view.name} · ${state.total} ${state.total === 1 ? "model" : "models"}.`,
    duration: 3600,
  });
  announce(`Applied view ${view.name}. ${state.total} models shown.`);
}

/** @param {string} id */
function startRenameView(id) {
  state.renamingViewId = id;
  state.viewsNotice = null;
  renderViewsDialog(state);
  const input = byId(`rename-view-input-${id}`);
  if (input instanceof HTMLInputElement) {
    input.focus();
    input.select();
  }
}

function cancelRenameView() {
  const id = state.renamingViewId;
  state.renamingViewId = null;
  renderViewsDialog(state);
  if (id) {
    const button = byId("views-dialog-body").querySelector(`[data-action="start-rename-view"][data-id="${CSS.escape(id)}"]`);
    if (button instanceof HTMLElement) {
      button.focus({ preventScroll: true });
    }
  }
}

/** @param {HTMLFormElement} form */
function submitRenameView(form) {
  const id = form.dataset.id || "";
  const view = state.prefs.savedViews.find((item) => item.id === id);
  const input = form.querySelector("input");
  const errorEl = form.querySelector(".field-error");
  if (!view || !(input instanceof HTMLInputElement) || !(errorEl instanceof HTMLElement)) {
    return;
  }
  const name = input.value.trim();
  const message = validateViewName(name, id);
  if (message) {
    setViewFieldError(input, errorEl, message);
    input.focus();
    return;
  }
  view.name = name;
  view.updatedAt = new Date().toISOString();
  state.renamingViewId = null;
  persistPrefs();
  renderAll();
  renderViewsDialog(state);
  setViewsNotice(`Renamed to “${name}”.`);
  byId("views-dialog-body").focus({ preventScroll: true });
}

/** @param {string} id */
function requestDeleteView(id) {
  const view = state.prefs.savedViews.find((item) => item.id === id);
  if (!view) {
    return;
  }
  state.confirmFlow = {
    title: `Delete “${view.name}”?`,
    message: "This removes the saved view from this browser. Your models, watchlist and notes are not affected.",
    confirmLabel: "Delete view",
    returnTo: null,
    onConfirm: () => {
      const index = state.prefs.savedViews.findIndex((item) => item.id === id);
      if (index < 0) {
        return;
      }
      const [removed] = state.prefs.savedViews.splice(index, 1);
      state.renamingViewId = null;
      persistPrefs();
      renderAll();
      renderViewsDialog(state);
      setViewsNotice(`Deleted “${removed.name}”.`, "info", () => {
        if (state.prefs.savedViews.some((item) => item.id === removed.id || item.name.toLowerCase() === removed.name.toLowerCase())) {
          setViewsNotice(`Could not restore “${removed.name}” because that name is now in use.`, "error");
          return;
        }
        state.prefs.savedViews.splice(Math.min(index, state.prefs.savedViews.length), 0, removed);
        persistPrefs();
        renderAll();
        renderViewsDialog(state);
        setViewsNotice(`Restored “${removed.name}”.`);
        byId("views-dialog-body").focus({ preventScroll: true });
      });
      const focusTarget = byId("views-dialog-body").querySelector('[data-action="views-notice-undo"]');
      if (focusTarget instanceof HTMLElement) {
        focusTarget.focus({ preventScroll: true });
      } else {
        byId("views-dialog-body").focus({ preventScroll: true });
      }
    },
  };
  byId("confirm-title").textContent = state.confirmFlow.title;
  byId("confirm-message").textContent = state.confirmFlow.message;
  byId("confirm-submit").textContent = state.confirmFlow.confirmLabel;
  showDialog("confirm-dialog");
}

function acceptConfirm() {
  const flow = state.confirmFlow;
  if (!flow) {
    return;
  }
  state.confirmFlow = null;
  closeDialog("confirm-dialog");
  flow.onConfirm();
}

/* --------------------------------------------------------------------------
   Event wiring
   -------------------------------------------------------------------------- */

/** @param {string} id */
function flashDialog(dialogId, message, tone = "info") {
  showDialogMessage(dialogId, message, tone);
}

/** @param {string} field */
function sortByControl(field) {
  if (!SORT_LABELS[field]) {
    return;
  }
  if (state.filters.sort === field) {
    return;
  }
  state.filters.sort = /** @type {import('./types.js').SortKey} */ (field);
  state.filters.page = 1;
  renderAll();
  writeURL(false);
}

/** @param {string} view @param {boolean} focusControl */
function setViewMode(view, focusControl = false) {
  if ((view !== "table" && view !== "cards") || state.filters.view === view) {
    return;
  }
  state.filters.view = view;
  state.prefs.view = view;
  renderAll();
  writeURL(false);
  if (focusControl) {
    const button = document.querySelector(`[data-action="set-view"][data-view="${view}"]`);
    if (button instanceof HTMLElement) {
      button.focus({ preventScroll: true });
    }
  }
}

function bindEvents() {
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      return;
    }
    if (state.activePanel && !target.closest("[data-panel-host]")) {
      closePopovers(false);
    }
    const actionNode = target.closest("[data-action]");
    if (!actionNode) {
      if (!target.closest("a,button,input,select,textarea,label")) {
        const row = target.closest("tr.model-row");
        const card = target.closest(".model-card");
        const dataId = row instanceof HTMLElement ? row.dataset.modelId : card instanceof HTMLElement ? card.dataset.modelId : undefined;
        if (dataId) {
          openModel(dataId);
        }
      }
      return;
    }
    const action = actionNode.getAttribute("data-action") || "";
    const data = /** @type {HTMLElement} */ (actionNode).dataset;

    switch (action) {
      case "toggle-theme": {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        state.prefs.theme = /** @type {import('./types.js').Theme} */ (next);
        applyTheme();
        persistPrefs();
        break;
      }
      case "refresh-catalog":
        void refreshCatalog();
        break;
      case "toggle-popover":
        if (data.panel) {
          togglePanel(data.panel);
        }
        break;
      case "close-popovers":
        closePopovers(true);
        break;
      case "clear-filter-group": {
        const key = data.key || "";
        if (key === "providers" || key === "thinking" || key === "capabilities") {
          state.filters[key] = [];
        } else if (key === "budget") {
          state.filters.minContext = 0;
          state.filters.maxInput = null;
          state.filters.maxOutput = null;
        }
        applyFiltersChange(true, true);
        break;
      }
      case "clear-all-filters":
        clearAllFilters();
        break;
      case "remove-filter": {
        closePopovers(false);
        removeFilter(data.group || "", data.value || "");
        break;
      }
      case "clear-search": {
        state.filters.query = "";
        state.filters.page = 1;
        const search = byId("search-input");
        if (search instanceof HTMLInputElement) {
          search.value = "";
        }
        renderAll();
        writeURL(false);
        if (search instanceof HTMLInputElement) {
          search.focus();
        }
        break;
      }
      case "set-view":
        setViewMode(data.view || "", true);
        break;
      case "nav-scope": {
        const scope = data.scope === "watchlist" ? "watchlist" : "all";
        closePopovers(false);
        if (state.filters.scope !== scope) {
          state.filters.scope = /** @type {import('./types.js').Scope} */ (scope);
          applyFiltersChange(true, false);
          if (scope === "all") {
            byId("catalog-section").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
          }
        }
        break;
      }
      case "sort":
        sortFromHeader(data.sort || "");
        break;
      case "go-page": {
        const requested = Number(data.page);
        if (!Number.isFinite(requested)) {
          break;
        }
        const page = Math.min(Math.max(1, Math.trunc(requested)), state.totalPages);
        if (page === state.page) {
          break;
        }
        state.filters.page = page;
        renderAll();
        writeURL(false);
        byId("catalog-section").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        window.requestAnimationFrame(() => {
          const first = document.querySelector("#results-content .model-name-button, #results-content .model-card-name");
          if (first instanceof HTMLElement) {
            first.focus({ preventScroll: true });
          }
        });
        break;
      }
      case "open-model":
        if (data.id) {
          openModel(data.id);
        }
        break;
      case "open-model-from-compare":
        if (data.id) {
          closeDialog("compare-dialog");
          openModel(data.id);
        }
        break;
      case "copy-id":
        if (data.id) {
          void copyModelId(data.id, actionNode);
        }
        break;
      case "copy-model-json":
        if (data.id) {
          void copyModelJson(data.id, actionNode);
        }
        break;
      case "copy-page-csv":
        void copyModels("csv", "page");
        break;
      case "copy-page-json":
        void copyModels("json", "page");
        break;
      case "copy-all-csv":
        void copyModels("csv", "all");
        break;
      case "copy-all-json":
        void copyModels("json", "all");
        break;
      case "copy-all-ids":
        void copyModels("ids", "all");
        break;
      case "download-csv":
        downloadModelsCsv();
        break;
      case "toggle-watch":
        if (data.id) {
          toggleWatch(data.id, /** @type {HTMLElement} */ (actionNode));
        }
        break;
      case "toggle-compare":
        if (data.id) {
          toggleCompare(data.id, /** @type {HTMLElement} */ (actionNode));
        }
        break;
      case "open-compare":
        openCompare();
        break;
      case "clear-compare":
        closePopovers(false);
        clearCompare();
        break;
      case "open-views":
        openViews();
        break;
      case "open-save-view": {
        const from = data.from || (byId("views-dialog").hasAttribute("open") ? "views" : null);
        openSaveView(from);
        break;
      }
      case "apply-view":
        if (data.id) {
          applySavedView(data.id);
        }
        break;
      case "start-rename-view":
        if (data.id) {
          startRenameView(data.id);
        }
        break;
      case "cancel-rename-view":
        cancelRenameView();
        break;
      case "request-delete-view":
        if (data.id) {
          requestDeleteView(data.id);
        }
        break;
      case "views-notice-undo": {
        const undo = state.viewsNotice?.undo;
        state.viewsNotice = null;
        if (undo) {
          undo();
        }
        break;
      }
      case "dismiss-views-notice":
        state.viewsNotice = null;
        renderViewsNotice(state);
        break;
      case "close-dialog":
        if (data.dialog) {
          closeDialog(data.dialog);
        }
        break;
      case "confirm-dialog-accept":
        acceptConfirm();
        break;
      case "save-note":
        saveNote();
        break;
      case "note-undo":
        undoNote();
        break;
      default:
        break;
    }
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.dataset.filter) {
      const key = target.dataset.filter;
      if (key === "providers" || key === "thinking" || key === "capabilities") {
        const next = new Set(state.filters[key]);
        if (target.checked) {
          next.add(target.value);
        } else {
          next.delete(target.value);
        }
        state.filters[key] = Array.from(next);
        applyFiltersChange(true, false);
      }
      return;
    }
    if (target instanceof HTMLSelectElement) {
      if (target.id === "sort-select") {
        sortByControl(target.value);
        return;
      }
      if (target.id === "filter-min-context") {
        const value = Number(target.value);
        state.filters.minContext = Number.isFinite(value) && value > 0 ? value : 0;
        applyFiltersChange(true, false);
        return;
      }
      if (target.id === "page-size-select") {
        const value = Number(target.value);
        if (!PAGE_SIZES.includes(/** @type {any} */ (value))) {
          return;
        }
        state.filters.size = /** @type {12 | 24 | 48} */ (value);
        state.filters.page = 1;
        renderAll();
        writeURL(false);
        window.requestAnimationFrame(() => {
          const select = byId("page-size-select");
          if (select instanceof HTMLSelectElement) {
            select.focus({ preventScroll: true });
          }
        });
        return;
      }
    }
  });

  document.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    if (target.id === "search-input" && target instanceof HTMLInputElement) {
      state.filters.query = target.value.slice(0, MAX_SEARCH);
      state.filters.page = 1;
      renderAll();
      scheduleURLReplace();
      return;
    }
    if ((target.id === "filter-max-input" || target.id === "filter-max-output") && target instanceof HTMLInputElement) {
      const result = validateBudgetInput(target);
      if (!result.valid) {
        return;
      }
      if (target.id === "filter-max-input") {
        state.filters.maxInput = result.value;
      } else {
        state.filters.maxOutput = result.value;
      }
      state.filters.page = 1;
      renderAll();
      scheduleURLReplace();
      return;
    }
    if (target.id === "provider-search-input" && target instanceof HTMLInputElement) {
      filterProviderRows(target.value);
      return;
    }
    if (target.id === "view-name-input" && target instanceof HTMLInputElement) {
      byId("view-name-count").textContent = `${target.value.length} / ${MAX_VIEW_NAME}`;
      const errorEl = byId("view-name-error");
      if (!errorEl.hidden) {
        const message = validateViewName(target.value);
        setViewFieldError(target, errorEl, message, "view-name-help");
      }
      return;
    }
    if (target.id === "note-input" && target instanceof HTMLTextAreaElement) {
      updateNoteCounter(target.value.length);
      state.noteUndoId = null;
      state.noteUndoText = null;
      const undo = byId("note-undo");
      undo.hidden = true;
      const id = state.activeModelId;
      const saved = id ? (state.prefs.notes[id] || "") : "";
      if (target.value.length > MAX_NOTE) {
        setNoteStatus(`Notes are limited to ${MAX_NOTE} characters.`, "error");
      } else if (target.value !== saved) {
        setNoteStatus(target.value.trim() ? "Unsaved changes." : saved ? "This will clear your saved note." : "Stored locally in this browser.", "muted");
      } else {
        setNoteStatus(saved ? "Saved in this browser." : "Stored locally in this browser.", "muted");
      }
      return;
    }
    const renameForm = target.closest("form[data-form='rename-view']");
    if (renameForm && target instanceof HTMLInputElement) {
      const errorEl = renameForm.querySelector(".field-error");
      if (errorEl instanceof HTMLElement && !errorEl.hidden) {
        const message = validateViewName(target.value, renameForm.dataset.id || null);
        setViewFieldError(target, errorEl, message);
      }
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) {
      return;
    }
    if (form.id === "search-form") {
      event.preventDefault();
      scheduleURLReplace.cancel();
      state.filters.query = /** @type {HTMLInputElement} */ (byId("search-input")).value.trim().slice(0, MAX_SEARCH);
      state.filters.page = 1;
      renderAll();
      writeURL(false);
      return;
    }
    if (form.id === "save-view-form") {
      event.preventDefault();
      submitSaveView(form);
      return;
    }
    if (form.dataset.form === "rename-view") {
      event.preventDefault();
      submitRenameView(form);
    }
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (event.key === "Escape" && state.activePanel) {
      event.preventDefault();
      closePopovers(true);
      return;
    }
    if (event.key === "Escape" && target instanceof HTMLInputElement && target.id === "search-input") {
      if (target.value) {
        target.value = "";
        state.filters.query = "";
        state.filters.page = 1;
        renderAll();
        writeURL(false);
      } else {
        target.blur();
      }
      return;
    }
    const isSearchShortcut = event.key === "/" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k");
    if (!isSearchShortcut || event.altKey || currentDialog()) {
      return;
    }
    const editable = target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest("input, textarea, select")));
    if (editable) {
      return;
    }
    event.preventDefault();
    const search = byId("search-input");
    if (search instanceof HTMLInputElement) {
      search.focus();
      search.select();
    }
  });

  window.addEventListener("popstate", () => {
    closePopovers(false);
    const base = { ...defaultFilters(), view: state.prefs.view, size: state.prefs.size };
    state.filters = hasKnownParams(window.location.search)
      ? filtersFromParams(new URLSearchParams(window.location.search), state.catalog, base)
      : base;
    state.prefs.lastQuery = new URLSearchParams(window.location.search).toString();
    persistPrefs();
    renderAll({ forceInputs: true });
  });

  for (const id of ["model-dialog", "compare-dialog", "views-dialog", "save-view-dialog", "confirm-dialog"]) {
    const dialog = byId(id);
    dialog.addEventListener("close", () => {
      clearDialogMessage(id);
      if (id === "model-dialog") {
        state.activeModelId = null;
        state.noteUndoId = null;
        state.noteUndoText = null;
      } else if (id === "views-dialog") {
        state.renamingViewId = null;
        state.viewsNotice = null;
        renderViewsNotice(state);
      } else if (id === "save-view-dialog") {
        const input = byId("view-name-input");
        if (input instanceof HTMLInputElement) {
          input.setAttribute("aria-invalid", "false");
          input.setAttribute("aria-describedby", "view-name-help");
        }
        const errorEl = byId("view-name-error");
        errorEl.hidden = true;
        errorEl.textContent = "";
      } else if (id === "confirm-dialog") {
        state.confirmFlow = null;
      }
    });
  }

  // Search and budget input history is coalesced while typing; flush on blur.
  document.addEventListener("focusout", (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && ["search-input", "filter-max-input", "filter-max-output"].includes(target.id)) {
      scheduleURLReplace.cancel();
      writeURL(true);
    }
  });
}

/* --------------------------------------------------------------------------
   Initialization
   -------------------------------------------------------------------------- */

async function init() {
  const search = byId("search-input");
  search.setAttribute("maxlength", String(MAX_SEARCH));
  const viewNameInput = byId("view-name-input");
  viewNameInput.setAttribute("maxlength", String(MAX_VIEW_NAME));
  const viewsBody = byId("views-dialog-body");
  viewsBody.setAttribute("tabindex", "-1");
  applyTheme();
  bindEvents();

  let rawPayload = null;
  try {
    rawPayload = JSON.parse(byId("catalog-data").textContent || "null");
  } catch {
    rawPayload = null;
  }
  try {
    state.catalog = prepareCatalog(rawPayload);
  } catch (error) {
    state.catalog = fallbackCatalog(error instanceof Error ? error.message : "The catalog payload could not be read.");
  }
  const known = state.catalog.models.length ? new Set(state.catalog.models.map((model) => model.id)) : undefined;
  state.prefs = loadPersisted(known);
  if (state.prefs.theme) {
    document.documentElement.dataset.theme = state.prefs.theme;
    applyTheme();
  }
  const base = { ...defaultFilters(), view: state.prefs.view, size: state.prefs.size };
  if (window.localStorage.getItem(STORAGE_KEY) === null && window.matchMedia("(max-width: 680px)").matches) {
    // First visit on a phone: cards read better than a wide data table.
    base.view = "cards";
  }
  if (hasKnownParams(window.location.search)) {
    state.filters = filtersFromParams(new URLSearchParams(window.location.search), state.catalog, base);
  } else if (state.prefs.lastQuery) {
    state.filters = filtersFromParams(new URLSearchParams(state.prefs.lastQuery), state.catalog, base);
  } else {
    state.filters = base;
  }
  state.loading = false;
  renderFilterOptions(state.catalog);
  renderAll({ forceInputs: true });
  writeURL(true);

  if (!state.catalog.models.length && state.catalog.error) {
    // First paint had no snapshot (e.g. gateway temporarily offline). Retry once
    // against the server's refresh endpoint so the page can self-heal.
    state.loading = true;
    renderAll({ forceInputs: true });
    await refreshCatalog({ initial: true });
  }
}

void init().catch((error) => {
  state.loading = false;
  const message = error instanceof Error ? error.message : "The dashboard could not start.";
  state.banner = { title: "Dashboard could not start", text: message };
  try {
    renderStatus(state);
    renderResults(state);
  } catch {
    // The document may have been replaced while loading.
  }
});
