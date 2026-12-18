import {
  PAGE_SIZE, STORAGE_KEY, VIEWS, filterModels, formatContext, loadWorkspace, number,
  persistWorkspace, rate, readFilters, resultText, writeFilters,
} from "./model-data.js";
import { initComparison } from "./comparison.js";

const $ = (id) => document.getElementById(id);
const svgNS = "http://www.w3.org/2000/svg";
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const details = $("details");
const rows = $("rows");
const note = $("note");
const state = {
  /** @type {import('./model-data.js').Model[]} */
  models: [],
  results: [],
  byId: new Map(),
  workspace: loadWorkspace(),
  filters: readFilters(),
  loading: false,
  ready: false,
  status: "connecting",
  updatedAt: null,
  message: "",
  selected: null,
  deletedNote: null,
  canPersist: true,
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS(svgNS, "svg");
  const use = document.createElementNS(svgNS, "use");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

const comparison = initComparison({ $, element, icon, getModels: () => state.byId, isReady: () => state.ready });

function action(model, actionName, label, symbol) {
  const button = element("button", "icon-button");
  button.type = "button";
  button.dataset.id = model.id;
  button.dataset.action = actionName;
  button.title = label;
  button.setAttribute("aria-label", `${label}: ${model.name}`);
  button.append(icon(symbol));
  return button;
}

let toastTimer;
function feedback(message) {
  clearTimeout(toastTimer);
  const region = details.open ? $("detail-feedback") : $("toast");
  $("toast").textContent = "";
  $("detail-feedback").textContent = "";
  region.textContent = message;
  toastTimer = setTimeout(() => { region.textContent = ""; }, 3600);
}

async function copy(text, success) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(text);
  } catch {
    const active = document.activeElement;
    const field = element("textarea", "sr-only");
    field.value = text;
    field.readOnly = true;
    (details.open ? details : document.body).append(field);
    field.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      field.remove();
      active?.focus();
    }
    if (!copied) {
      feedback("Couldn’t copy. Check your browser’s clipboard permissions.");
      return;
    }
  }
  feedback(success);
}

function metrics() {
  const models = state.models;
  const free = models.filter((model) => model.free).length;
  const providers = new Map(models.map((model) => [model.namespace, model.provider]));
  const show = (value) => state.ready ? number.format(value) : "—";
  $("total-models").textContent = show(models.length);
  $("total-providers").textContent = show(providers.size);
  $("total-reasoning").textContent = show(models.filter((model) => model.reasoning).length);
  $("total-free").textContent = show(free);
  $("nav-all").textContent = show(models.length);
  $("nav-free").textContent = show(free);
  $("provider").replaceChildren(new Option("All providers", ""), ...Array.from(providers)
    .sort((a, b) => a[1].localeCompare(b[1])).map(([key, name]) => new Option(name, key)));
}

function controls() {
  const { filters } = state;
  for (const button of $("views").children) {
    button.setAttribute("aria-pressed", String(button.dataset.view === filters.view));
  }
  $("nav-saved").textContent = number.format(state.ready
    ? state.models.filter((model) => state.workspace.saved.has(model.id)).length : state.workspace.saved.size);
  const [title, intro] = VIEWS[filters.view];
  $("catalog-title").textContent = title;
  $("catalog-intro").textContent = intro;
  $("search").value = filters.query;
  const provider = $("provider");
  for (const option of [...provider.options]) {
    if (option.dataset.missing) option.remove();
  }
  if (filters.provider && !Array.from(provider.options).some((option) => option.value === filters.provider)) {
    const option = new Option(`${filters.provider} (unavailable)`, filters.provider);
    option.dataset.missing = "true";
    provider.add(option);
  }
  provider.value = filters.provider;
  $("capability").value = filters.capability;
  $("sort").value = filters.sort;
  $("clear").hidden = !hasFilters();
}

function hasFilters() {
  const { query, provider, capability, sort } = state.filters;
  return Boolean(query.trim() || provider || capability || sort !== "gateway");
}

function drawBrand(mark, model) {
  mark.dataset.provider = model.namespace;
  if (model.namespace === "kilo-auto") {
    mark.replaceChildren(icon("mark"));
  } else {
    const initials = { openai: "OA", "x-ai": "xAI", deepseek: "DS", mistralai: "M", "z-ai": "Z" };
    mark.textContent = Object.hasOwn(initials, model.namespace) ? initials[model.namespace] : model.provider
      .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((part) => part[0]).join("").slice(0, 2) || "?";
  }
}

function setStar(button, model) {
  const saved = state.workspace.saved.has(model.id);
  button.setAttribute("aria-pressed", String(saved));
}

function makeRow(model) {
  const row = element("tr");
  row.className = "model";
  const select = element("td", "compare-column");
  select.append(comparison.input(model));
  const heading = element("th");
  heading.scope = "row";
  const name = element("button", "model-button");
  name.type = "button";
  name.dataset.id = model.id;
  name.dataset.action = "details";
  name.setAttribute("aria-haspopup", "dialog");
  const mark = element("span", "provider-mark");
  mark.setAttribute("aria-hidden", "true");
  drawBrand(mark, model);
  const label = element("span", "model-label");
  label.append(element("span", "model-name", model.name), element("span", "model-id", model.id));
  name.append(mark, label);
  heading.append(name);

  const context = element("td", "context", formatContext(model.context));
  if (model.context !== null) context.title = `${number.format(model.context)} tokens`;
  else context.title = "Context window not reported";
  const thinking = element("td");
  if (model.reasoning) {
    const badge = element("span", "thinking");
    badge.append(icon("brain"), model.levels.length ? `${model.levels.length} ${model.levels.length === 1 ? "level" : "levels"}` : "Supported");
    badge.title = model.levels.join(", ") || "Reasoning supported; levels not listed";
    thinking.append(badge);
  } else {
    thinking.append(element("span", "missing", "—"));
    thinking.title = "Reasoning not reported";
  }
  const prices = ["prompt", "completion"].map((key) => {
    const cell = element("td", "rate", rate(model, key));
    cell.classList.toggle("is-free", model.pricing[key] === 0);
    cell.classList.toggle("missing", model.pricing[key] == null);
    return cell;
  });
  const actions = element("td");
  const buttons = element("div", "row-actions");
  const star = action(model, "save", "Favorite model", "star");
  setStar(star, model);
  buttons.append(star, action(model, "copy", "Copy model ID", "copy"));
  actions.append(buttons);
  row.append(select, heading, context, thinking, ...prices, actions);
  return row;
}

function emptyState() {
  let copy = ["No matching models", "Try a different search or clear your filters to see more models.", "Clear filters", clearFilters];
  if (state.status === "error") {
    copy = ["The gateway couldn’t be reached", "The catalog is temporarily unavailable. Give it another try in a moment.", "Try again", loadCatalog];
  } else if (!state.models.length) {
    copy = ["No models available", "The gateway returned an empty catalog. Check again for updates.", "Check for updates", loadCatalog];
  } else if (state.filters.view === "saved" && !state.models.some((model) => state.workspace.saved.has(model.id))) {
    copy = ["No saved models yet", "Use the star next to a model to keep it in this workspace.", "Explore models", () => updateFilters({ view: "all", query: "", provider: "", capability: "" }, true)];
  } else if (!hasFilters()) {
    copy = ["No models in this view", "There are no models to show here right now.", "Explore models", () => updateFilters({ view: "all" }, true)];
  }
  const [title, description, actionLabel, handler] = copy;
  $("empty-title").textContent = title;
  $("empty-description").textContent = description;
  $("empty-action").textContent = actionLabel;
  $("empty-action").onclick = handler;
}

function render() {
  state.results = filterModels(state.models, state.filters, state.workspace.saved);
  const count = state.results.length;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  if (state.ready) state.filters.page = Math.min(state.filters.page, pages);
  const start = (state.filters.page - 1) * PAGE_SIZE;
  const showSkeleton = state.loading && !state.ready;
  $("results").setAttribute("aria-busy", String(state.loading));
  $("skeleton").hidden = !showSkeleton;
  $("table-scroll").hidden = count === 0;
  $("empty").hidden = showSkeleton || count > 0;
  $("pagination").hidden = count === 0;
  $("copy-results").disabled = count === 0;
  $("notice").textContent = state.message;
  $("notice").hidden = !state.message;
  $("result-count").textContent = showSkeleton ? "Loading catalog…" : state.ready
    ? `${number.format(count)} ${count === 1 ? "model" : "models"}${count < state.models.length ? ` of ${number.format(state.models.length)}` : ""}`
    : "Catalog unavailable";
  if (!count && !showSkeleton) emptyState();

  rows.replaceChildren(...state.results.slice(start, start + PAGE_SIZE).map(makeRow));
  comparison.refresh();
  $("previous").disabled = state.filters.page <= 1;
  $("next").disabled = state.filters.page >= pages;
  $("page-range").textContent = `Showing ${number.format(start + 1)}–${number.format(Math.min(count, start + PAGE_SIZE))} of ${number.format(count)}`;
  $("page-number").textContent = `Page ${number.format(state.filters.page)} of ${number.format(pages)}`;
}

function sourceStatus() {
  const messages = { connecting: "CONNECTING", live: "GATEWAY SYNCED", stale: "CACHED CATALOG", error: "GATEWAY UNAVAILABLE" };
  $("source-dot").dataset.state = state.status;
  $("source-status").textContent = state.loading ? "CHECKING GATEWAY" : messages[state.status];
  $("source-time").textContent = state.updatedAt ? `Synced ${dateTime.format(new Date(state.updatedAt))}` : "No snapshot available yet";
  $("reload").disabled = state.loading;
}

async function loadCatalog() {
  if (state.loading) return;
  state.loading = true;
  state.message = "";
  sourceStatus();
  render();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(document.body.dataset.modelsUrl, { signal: controller.signal });
    if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.models) || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error("Invalid catalog response");
    state.models = data.models;
    state.byId = new Map(state.models.map((model) => [model.id, model]));
    state.ready = true;
    state.updatedAt = data.updatedAt;
    state.status = data.stale ? "stale" : "live";
    state.message = data.stale ? "The gateway is temporarily unavailable. Showing the last successful catalog snapshot." : "";
    metrics();
  } catch {
    state.status = state.ready ? "stale" : "error";
    state.message = state.ready ? "Couldn’t check for updates. The catalog already loaded in this tab is still available." : "";
  } finally {
    clearTimeout(timeout);
    state.loading = false;
    controls();
    sourceStatus();
    render();
    if (state.ready) writeFilters(state.filters);
  }
}

function updateFilters(values, push = false, syncControls = true) {
  Object.assign(state.filters, { page: 1 }, values);
  if (syncControls) controls();
  else $("clear").hidden = !hasFilters();
  render();
  writeFilters(state.filters, push);
}

function clearFilters() {
  updateFilters({ query: "", provider: "", capability: "", sort: "gateway" }, true);
  $("search").focus();
}

function saveWorkspace() {
  state.canPersist = persistWorkspace(state.workspace);
  return state.canPersist ? "" : " Browser storage is unavailable; this change only lasts in this tab.";
}

function toggleSaved(model, button) {
  if (state.canPersist) state.workspace = loadWorkspace();
  const { saved } = state.workspace;
  const removed = saved.delete(model.id);
  if (!removed) saved.add(model.id);
  const storageMessage = saveWorkspace();
  controls();
  if (state.filters.view === "saved" && removed) {
    render();
    writeFilters(state.filters);
    if (!details.open) (rows.querySelector(".model-button") ?? $("empty-action")).focus();
  } else if (button) {
    setStar(button, model);
  }
  for (const star of rows.querySelectorAll('[data-action="save"]')) {
    setStar(star, state.byId.get(star.dataset.id));
  }
  if (details.open) updateDetailStar(model);
  feedback(`${removed ? "Removed from saved models." : "Model saved."}${storageMessage}`);
}

function describeFields(id, fields) {
  $(id).replaceChildren(...fields.map(([label, value]) => {
    const item = element("div");
    item.append(element("dt", "", label), element("dd", "", value));
    return item;
  }));
}

function fillTags(id, labels) {
  $(id).replaceChildren(...labels.map((label) => element("li", "", label)));
}

function updateDetailStar(model) {
  setStar($("detail-save"), model);
  $("detail-save-label").textContent = state.workspace.saved.has(model.id) ? "Saved" : "Save model";
}

function setNoteError(message = "") {
  $("note-error").textContent = message;
  $("note-error").hidden = !message;
  note.setAttribute("aria-invalid", String(Boolean(message)));
  note.setAttribute("aria-describedby", message ? "note-help note-error" : "note-help");
}

function showNotes(model) {
  note.value = state.workspace.notes.get(model.id) ?? "";
  $("delete-note").hidden = !state.workspace.notes.has(model.id);
  $("undo-note").hidden = state.deletedNote?.id !== model.id;
  setNoteError();
}

const extraPrices = {
  input_cache_read: "Cache read / 1M tokens",
  input_cache_write: "Cache write / 1M tokens",
  internal_reasoning: "Internal reasoning / 1M tokens",
  request: "Per request",
  image: "Per image",
  web_search: "Per web search",
};

function openDetails(model) {
  state.selected = model;
  clearTimeout(toastTimer);
  $("toast").textContent = "";
  $("detail-feedback").textContent = "";
  drawBrand($("detail-brand"), model);
  $("detail-title").textContent = model.name;
  $("detail-id").textContent = model.id;
  $("detail-description").textContent = model.description || "The gateway has not provided a description for this model.";
  updateDetailStar(model);
  describeFields("detail-specs", [
    ["Provider", model.provider],
    ["Context window", model.context === null ? "Not reported" : `${number.format(model.context)} tokens`],
    ["Maximum output", model.maxOutput === null ? "Not reported" : `${number.format(model.maxOutput)} tokens`],
    ["Input modalities", model.inputs.join(", ") || "Not reported"],
    ["Output modalities", model.outputs.join(", ") || "Not reported"],
    ["Thinking levels", model.levels.join(", ") || (model.reasoning ? "Supported; levels not listed" : "Not reported")],
    ["Inference providers", model.inferenceProviders.join(", ") || "Not reported"],
  ]);
  describeFields("detail-prices", [
    ["Input / 1M tokens", rate(model, "prompt")],
    ["Output / 1M tokens", rate(model, "completion")],
    ...Object.entries(extraPrices).filter(([key]) => model.pricing[key] != null).map(([key, label]) => [label, rate(model, key)]),
  ]);
  $("detail-capabilities").hidden = !model.parameters.length;
  fillTags("detail-parameters", model.parameters);
  const hasOptions = model.reasoningOptions.length > 0 || Object.keys(model.variants).length > 0;
  $("detail-variants-section").hidden = !hasOptions;
  $("detail-variants").textContent = hasOptions ? JSON.stringify({ options: model.reasoningOptions, variants: model.variants }, null, 2) : "";
  $("detail-routes-section").hidden = !model.routes.length;
  fillTags("detail-routes", model.routes);
  showNotes(model);
  details.showModal();
  details.scrollTop = 0;
}

$("filters").addEventListener("submit", (event) => event.preventDefault());
$("search").addEventListener("input", (event) => updateFilters({ query: event.target.value }, false, false));
for (const control of ["provider", "capability", "sort"]) {
  $(control).addEventListener("change", (event) => updateFilters({ [control]: event.target.value }, true));
}
$("views").addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (button && button.dataset.view !== state.filters.view) updateFilters({ view: button.dataset.view }, true);
});
$("clear").addEventListener("click", clearFilters);
$("reload").addEventListener("click", loadCatalog);
$("copy-results").title = "Copy all matching models as tab-separated rows";
$("copy-results").addEventListener("click", () => copy(resultText(state.results), `${number.format(state.results.length)} matching models copied as tab-separated rows.`));
for (const [id, delta] of [["previous", -1], ["next", 1]]) {
  $(id).addEventListener("click", () => {
    updateFilters({ page: state.filters.page + delta }, true);
    $("table-scroll").scrollLeft = 0;
    $("table-scroll").focus({ preventScroll: true });
    $("table-scroll").scrollIntoView({ block: "start" });
  });
}
rows.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const model = state.byId.get(button.dataset.id);
  if (button.dataset.action === "details") openDetails(model);
  if (button.dataset.action === "save") toggleSaved(model, button);
  if (button.dataset.action === "copy") copy(model.id, "Model ID copied.");
});
$("detail-copy-id").addEventListener("click", () => copy(state.selected.id, "Model ID copied."));
$("detail-copy-json").addEventListener("click", () => copy(JSON.stringify(state.selected, null, 2), "Model JSON copied."));
$("detail-save").addEventListener("click", () => toggleSaved(state.selected));
$("note-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = note.value.trim();
  if (!text || text.length > 500) {
    setNoteError(text ? "Use 500 characters or fewer." : "Enter a note before saving.");
    note.focus();
    return;
  }
  if (state.canPersist) state.workspace = loadWorkspace();
  state.workspace.notes.set(state.selected.id, text);
  if (state.deletedNote?.id === state.selected.id) state.deletedNote = null;
  showNotes(state.selected);
  feedback(`Note saved.${saveWorkspace()}`);
});
note.addEventListener("input", () => setNoteError());
$("delete-note").addEventListener("click", () => {
  if (state.canPersist) state.workspace = loadWorkspace();
  const { id } = state.selected;
  const text = state.workspace.notes.get(id);
  if (text === undefined) {
    showNotes(state.selected);
    return;
  }
  state.deletedNote = { id, text };
  state.workspace.notes.delete(id);
  showNotes(state.selected);
  $("undo-note").focus();
  feedback(`Note deleted. You can undo this.${saveWorkspace()}`);
});
$("undo-note").addEventListener("click", () => {
  if (state.deletedNote?.id !== state.selected.id) return;
  if (state.canPersist) state.workspace = loadWorkspace();
  if (!state.workspace.notes.has(state.selected.id)) {
    state.workspace.notes.set(state.selected.id, state.deletedNote.text);
  }
  state.deletedNote = null;
  showNotes(state.selected);
  note.focus();
  feedback(`Note restored.${saveWorkspace()}`);
});
details.addEventListener("close", () => {
  if (!document.activeElement || document.activeElement === document.body) $("catalog").focus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !details.open
      && !event.target.closest?.("input, textarea, select, [contenteditable]")) {
    event.preventDefault();
    $("search").focus();
  }
});
window.addEventListener("popstate", () => {
  state.filters = readFilters();
  controls();
  render();
});
window.addEventListener("storage", (event) => {
  if (state.canPersist && (event.key === STORAGE_KEY || event.key === null)) {
    state.workspace = loadWorkspace();
    controls();
    render();
    if (details.open) {
      updateDetailStar(state.selected);
      $("delete-note").hidden = !state.workspace.notes.has(state.selected.id);
    }
  }
});

controls();
loadCatalog();
