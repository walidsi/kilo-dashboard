/**
 * @typedef {Object} Model
 * @property {string} id
 * @property {string} name
 * @property {string} namespace
 * @property {string} provider
 * @property {string} description
 * @property {number|null} context
 * @property {number|null} maxOutput
 * @property {string[]} inputs
 * @property {string[]} outputs
 * @property {string[]} parameters
 * @property {string[]} inferenceProviders
 * @property {boolean} reasoning
 * @property {string[]} levels
 * @property {object[]} reasoningOptions
 * @property {Record<string, object>} variants
 * @property {Record<string, number|null>} pricing
 * @property {boolean} free
 * @property {boolean} variablePricing
 * @property {string[]} routes
 */

export const PAGE_SIZE = 12;
export const STORAGE_KEY = "kilo-catalog:workspace:v1";
export const VIEWS = {
  all: ["Explore models", "Browse the models available through Kilo Gateway."],
  saved: ["Saved models", "Revisit the models you’ve bookmarked in this browser."],
  free: ["Free models", "Explore models marked free or listed with zero rates."],
};

export const number = new Intl.NumberFormat();
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
const modelName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export function formatContext(amount) {
  return amount === null ? "—" : compact.format(amount);
}

export function rate(model, key) {
  const amount = model.pricing[key];
  if (amount == null) {
    return model.variablePricing && (key === "prompt" || key === "completion") ? "Variable" : "—";
  }
  if (amount > 0 && amount < 0.000001) return "<$0.000001";
  return money.format(amount);
}

const capabilities = {
  reasoning: (model) => model.reasoning,
  tools: (model) => model.parameters.some((value) => value === "tools" || value === "tool_choice"),
  vision: (model) => model.inputs.includes("image"),
  "image-output": (model) => model.outputs.includes("image"),
  audio: (model) => model.inputs.includes("audio") || model.outputs.includes("audio"),
  video: (model) => model.inputs.includes("video") || model.outputs.includes("video"),
};

const sorting = {
  name: (a, b) => modelName.compare(a.name, b.name),
  context: (a, b) => (b.context ?? -1) - (a.context ?? -1),
  input: (a, b) => ascendingRate(a.pricing.prompt, b.pricing.prompt),
  output: (a, b) => ascendingRate(a.pricing.completion, b.pricing.completion),
};

function ascendingRate(a, b) {
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  return a - b;
}

export function readFilters() {
  const params = new URLSearchParams(location.search);
  const view = params.get("view");
  const capability = params.get("capability");
  const sort = params.get("sort");
  const page = Number(params.get("page"));
  return {
    view: Object.hasOwn(VIEWS, view) ? view : "all",
    query: (params.get("q") ?? "").slice(0, 160),
    provider: (params.get("provider") ?? "").slice(0, 160),
    capability: Object.hasOwn(capabilities, capability) ? capability : "",
    sort: Object.hasOwn(sorting, sort) ? sort : "gateway",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

export function writeFilters(filters, push = false) {
  const url = new URL(location.href);
  const values = {
    view: filters.view !== "all" ? filters.view : "",
    q: filters.query.trim(),
    provider: filters.provider,
    capability: filters.capability,
    sort: filters.sort !== "gateway" ? filters.sort : "",
    page: filters.page > 1 ? String(filters.page) : "",
  };
  for (const [name, value] of Object.entries(values)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  if (url.href !== location.href) history[push ? "pushState" : "replaceState"](null, "", url);
}

/** @param {Model[]} models */
export function filterModels(models, filters, saved) {
  const terms = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const result = models.filter((model) => {
    if (filters.view === "saved" && !saved.has(model.id)) return false;
    if (filters.view === "free" && !model.free) return false;
    if (filters.provider && filters.provider !== model.namespace) return false;
    if (filters.capability && !capabilities[filters.capability](model)) return false;
    const haystack = `${model.name} ${model.id} ${model.provider}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  const compare = sorting[filters.sort];
  if (compare) result.sort(compare);
  return result;
}

export function loadWorkspace() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return {
      saved: new Set(Array.isArray(data.saved) ? data.saved.filter((id) => typeof id === "string") : []),
      notes: new Map(Array.isArray(data.notes) ? data.notes.filter((entry) => Array.isArray(entry)
        && typeof entry[0] === "string" && typeof entry[1] === "string").map(([id, note]) => [id, note.slice(0, 500)]) : []),
    };
  } catch {
    return { saved: new Set(), notes: new Map() };
  }
}

export function persistWorkspace({ saved, notes }) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ saved: [...saved], notes: [...notes] }));
    return true;
  } catch {
    return false;
  }
}

export function resultText(models) {
  const header = ["Name", "Model ID", "Provider", "Context tokens", "Max output tokens", "Thinking levels", "Input USD / 1M tokens", "Output USD / 1M tokens", "Free"];
  const rows = models.map((model) => [
    model.name, model.id, model.provider, model.context ?? "", model.maxOutput ?? "",
    model.levels.length ? model.levels.join(", ") : model.reasoning ? "Supported" : "Not reported",
    model.pricing.prompt ?? (model.variablePricing ? "Variable" : ""),
    model.pricing.completion ?? (model.variablePricing ? "Variable" : ""), model.free ? "Yes" : "No",
  ]);
  return [header, ...rows].map((row) => row.map((value) => {
    const cell = String(value).replace(/[\t\r\n]/g, " ");
    return /^[\s]*[=+@-]/.test(cell) ? `'${cell}` : cell;
  }).join("\t")).join("\n");
}
