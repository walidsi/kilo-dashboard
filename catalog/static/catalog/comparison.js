import { number, rate } from "./model-data.js";

const KEY = "kilo-catalog:comparison:v1";
const MISSING = "Not reported";
const list = (items) => items.length ? [...new Set(items)].sort().join(", ") : MISSING;
const tokens = (value) => value == null ? MISSING : number.format(value);
const price = (model, key) => {
  const formatted = rate(model, key);
  return formatted === "—" ? MISSING : formatted;
};
const fields = [
  ["Provider", (model) => model.provider],
  ["Context window", (model) => tokens(model.context)],
  ["Maximum output", (model) => tokens(model.maxOutput)],
  ["Input price", (model) => price(model, "prompt"), (model) => model.pricing.prompt ?? price(model, "prompt")],
  ["Output price", (model) => price(model, "completion"), (model) => model.pricing.completion ?? price(model, "completion")],
  ["Cache read price", (model) => price(model, "input_cache_read"), (model) => model.pricing.input_cache_read],
  ["Cache write price", (model) => price(model, "input_cache_write"), (model) => model.pricing.input_cache_write],
  ["Free model", (model) => model.free ? "Yes" : "No"],
  ["Thinking levels", (model) => model.levels.join(", ") || (model.reasoning ? "Supported; levels not listed" : MISSING), (model) => model.levels.length ? list(model.levels) : model.reasoning],
  ["Input modalities", (model) => list(model.inputs)],
  ["Output modalities", (model) => list(model.outputs)],
  ["Supported parameters", (model) => list(model.parameters)],
];

function parseSelection(value) {
  try {
    const ids = JSON.parse(value);
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && id) : []);
  } catch {
    return new Set();
  }
}

export function initComparison({ $, element, icon, getModels, isReady }) {
  const tray = $("compare-tray");
  const dialog = $("compare-dialog");
  const opener = $("compare-open");
  const selection = $("compare-selection");
  const differences = $("compare-differences");
  let selected = new Set();
  try {
    selected = parseSelection(localStorage.getItem(KEY));
  } catch {
    // Selection still works in memory when browser storage is blocked.
  }

  function renderMatrix(models) {
    const columns = element("tr");
    const first = element("th", "", "Specification");
    first.scope = "col";
    columns.append(first);
    for (const model of models) {
      const header = element("th");
      header.scope = "col";
      header.append(element("span", "model-name", model.name), element("code", "model-id", model.id));
      columns.append(header);
    }
    $("compare-columns").replaceChildren(columns);

    const matrix = [];
    for (const [label, display, value = display] of fields) {
      if (differences.checked && new Set(models.map(value)).size <= 1) continue;
      const row = element("tr");
      const header = element("th", "", label);
      header.scope = "row";
      row.append(header, ...models.map((model) => element("td", "", display(model))));
      matrix.push(row);
    }
    $("compare-visible").textContent = matrix.length ? `${matrix.length} specifications` : "No differences across the listed specifications.";
    $("compare-values").replaceChildren(...matrix);
  }

  function input(model) {
    const label = element("label", "compare-pick");
    const checkbox = element("input", "compare-checkbox");
    checkbox.type = "checkbox";
    checkbox.dataset.compare = model.id;
    checkbox.checked = selected.has(model.id);
    checkbox.title = `Select ${model.name} for comparison`;
    checkbox.setAttribute("aria-label", checkbox.title);
    label.append(checkbox);
    return label;
  }

  function refresh() {
    const byId = getModels();
    const available = [...selected].map((id) => byId.get(id)).filter(Boolean);
    const missing = selected.size - available.length;
    const focusedId = document.activeElement?.dataset.removeCompare;
    tray.hidden = !selected.size;
    opener.disabled = available.length < 2;
    $("compare-count").textContent = !isReady() ? `${number.format(selected.size)} selected · waiting for catalog` :
      `${number.format(available.length)} selected${missing ? ` · ${number.format(missing)} unavailable` : ""}${available.length === 1 ? " · select one more" : ""}`;
    const removeButtons = [];
    selection.replaceChildren(...[...selected].map((id) => {
      const model = byId.get(id);
      const label = model?.name ?? id;
      const chip = element("li", "compare-chip");
      const remove = element("button", "compare-remove");
      remove.type = "button";
      remove.dataset.removeCompare = id;
      remove.setAttribute("aria-label", `Remove ${label} from comparison`);
      remove.append(icon("close"));
      removeButtons.push(remove);
      chip.append(element("span", "", label), remove);
      return chip;
    }));
    for (const checkbox of $("rows").querySelectorAll("[data-compare]")) {
      checkbox.checked = selected.has(checkbox.dataset.compare);
    }
    if (focusedId) (removeButtons.find((button) => button.dataset.removeCompare === focusedId) ?? removeButtons[0] ?? $("search")).focus();
    if (dialog.open) {
      if (available.length < 2) dialog.close();
      else renderMatrix(available);
    }
    return available;
  }

  function commit() {
    try {
      if (selected.size) localStorage.setItem(KEY, JSON.stringify([...selected]));
      else localStorage.removeItem(KEY);
    } catch {
      // The active selection still works for this tab.
    }
    refresh();
  }

  $("rows").addEventListener("change", (event) => {
    const { compare } = event.target.dataset;
    if (compare === undefined) return;
    if (event.target.checked) selected.add(compare);
    else selected.delete(compare);
    commit();
  });
  selection.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-compare]");
    if (!button) return;
    selected.delete(button.dataset.removeCompare);
    commit();
  });
  $("compare-clear").addEventListener("click", () => {
    selected.clear();
    commit();
    $("search").focus();
  });
  opener.addEventListener("click", () => {
    const models = refresh();
    if (models.length < 2) return;
    renderMatrix(models);
    dialog.showModal();
    dialog.querySelector(".compare-scroll").scrollLeft = 0;
  });
  differences.addEventListener("change", refresh);
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY && event.key !== null) return;
    selected = parseSelection(event.newValue);
    refresh();
  });
  return { input, refresh };
}
