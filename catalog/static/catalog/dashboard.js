const dataElement = document.getElementById("model-data");
const rowsElement = document.getElementById("model-rows");
const filterForm = document.getElementById("filters");

if (dataElement && rowsElement && filterForm) {
  const models = JSON.parse(dataElement.textContent);
  const rows = [...rowsElement.querySelectorAll("tr[data-index]")];
  const providerFilter = document.getElementById("provider-filter");
  const modalityFilter = document.getElementById("modality-filter");
  const visibleCount = document.getElementById("visible-count");
  const emptyState = document.getElementById("empty-state");
  const copyStatus = document.getElementById("copy-status");
  const searchInput = document.getElementById("model-search");
  const priceFilter = document.getElementById("price-filter");
  const reasoningFilter = document.getElementById("reasoning-filter");
  const catalogSort = document.getElementById("catalog-sort");
  const cardsElement = document.getElementById("model-cards");
  const activeFilters = document.getElementById("active-filters");
  const panel = document.getElementById("model-panel");
  const panelTitle = document.getElementById("panel-title");
  const panelModelId = document.getElementById("panel-model-id");
  const panelContent = document.getElementById("panel-content");
  const panelJson = document.querySelector("#panel-json code");
  let sortKey = "name";
  let sortDirection = 1;

  function getPriceCategory(model) {
    if (model.isFree === true) return "free";
    const pricing = model.pricing || {};
    const rates = [pricing.prompt, pricing.completion]
      .filter((rate) => rate !== undefined && rate !== null && rate !== "")
      .map(Number)
      .filter(Number.isFinite);
    if (rates.length === 2 && rates.every((rate) => rate === 0)) return "free";
    if (rates.some((rate) => rate > 0)) return "paid";
    return "unknown";
  }

  function getInputModalities(model) {
    const modalities = model.architecture?.input_modalities;
    return Array.isArray(modalities) ? modalities : [];
  }

  function getProvider(model) {
    return model.id.split("/", 1)[0];
  }

  function fillOptions(select, values, placeholder) {
    const uniqueValues = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    for (const value of uniqueValues) select.add(new Option(value, value));
    select.options[0].textContent = placeholder;
  }

  fillOptions(providerFilter, models.map(getProvider), "All providers");
  fillOptions(modalityFilter, models.flatMap(getInputModalities), "Any modality");

  function modelMatches(model) {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const selectedProvider = providerFilter.value;
    const selectedPrice = priceFilter.value;
    const selectedModality = modalityFilter.value;
    const selectedReasoning = reasoningFilter.value;
    const searchable = [
      model.id,
      model.name,
      model.description,
      getProvider(model),
      ...(model.supported_parameters || []),
      ...getInputModalities(model),
      ...(model.architecture?.output_modalities || []),
    ].join(" ").toLocaleLowerCase();
    const parameters = Array.isArray(model.supported_parameters) ? model.supported_parameters : [];
    const supportsReasoning = parameters.some((parameter) =>
      typeof parameter === "string" && parameter.toLocaleLowerCase().includes("reasoning"),
    );

    return (!query || searchable.includes(query))
      && (!selectedProvider || getProvider(model) === selectedProvider)
      && (!selectedPrice || getPriceCategory(model) === selectedPrice)
      && (!selectedModality || getInputModalities(model).includes(selectedModality))
      && (!selectedReasoning || supportsReasoning === (selectedReasoning === "yes"));
  }

  function rowMatches(row) {
    return modelMatches(models[Number(row.dataset.index)]);
  }

  function valueForSort(model) {
    if (sortKey === "provider") return getProvider(model).toLocaleLowerCase();
    if (sortKey === "context") return Number(model.context_length || model.top_provider?.context_length) || 0;
    if (sortKey === "inputRate" || sortKey === "outputRate") {
      const key = sortKey === "inputRate" ? "prompt" : "completion";
      const rate = Number(model.pricing?.[key]);
      return Number.isFinite(rate) ? rate : Number.POSITIVE_INFINITY;
    }
    return (model.name || model.id).toLocaleLowerCase();
  }

  function sortRows() {
    rows.sort((a, b) => {
      const left = valueForSort(models[Number(a.dataset.index)]);
      const right = valueForSort(models[Number(b.dataset.index)]);
      return (typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left).localeCompare(String(right))) * sortDirection;
    });
    for (const row of rows) rowsElement.append(row);
  }

  function formatRate(model, key) {
    const value = model.pricing?.[key];
    return value === undefined || value === null || value === "" ? "—" : String(value);
  }

  function renderCards() {
    cardsElement.replaceChildren();
    for (const row of rows) {
      if (row.hidden) continue;
      const model = models[Number(row.dataset.index)];
      const provider = getProvider(model);
      const inputModalities = getInputModalities(model).join(", ") || "—";
      const outputModalities = (model.architecture?.output_modalities || []).join(", ") || "—";
      const context = model.context_length || model.top_provider?.context_length;
      const card = document.createElement("article");
      card.className = "model-card";
      card.innerHTML = `
        <div class="model-card-heading">
          <div>
            <h3>${escapeHtml(model.name || model.id)}</h3>
            <code>${escapeHtml(model.id)}</code>
          </div>
          <span class="provider-tag">${escapeHtml(provider)}</span>
        </div>
        ${model.description ? `<p class="model-card-description">${escapeHtml(model.description)}</p>` : ""}
        <dl class="model-card-meta">
          <div><dt>Context</dt><dd>${context ? escapeHtml(String(context)) : "—"}</dd></div>
          <div><dt>Input / output</dt><dd>${escapeHtml(inputModalities)} → ${escapeHtml(outputModalities)}</dd></div>
          <div><dt>Input rate</dt><dd>${escapeHtml(formatRate(model, "prompt"))}</dd></div>
          <div><dt>Output rate</dt><dd>${escapeHtml(formatRate(model, "completion"))}</dd></div>
        </dl>
        <div class="model-card-actions">
          <button class="inspect-model" type="button" data-card-index="${Number(row.dataset.index)}" aria-haspopup="dialog">Inspect model</button>
          <button class="copy-id" type="button" data-copy-index="${Number(row.dataset.index)}">Copy ID</button>
        </div>`;
      cardsElement.append(card);
    }
  }

  function escapeHtml(value) {
    const element = document.createElement("span");
    element.textContent = value;
    return element.innerHTML;
  }

  function updateChips() {
    const chips = [];
    if (searchInput.value.trim()) chips.push(["Search", searchInput.value.trim(), "search"]);
    if (providerFilter.value) chips.push(["Provider", providerFilter.value, "provider"]);
    if (priceFilter.value) chips.push(["Pricing", priceFilter.value, "price"]);
    if (modalityFilter.value) chips.push(["Input", modalityFilter.value, "modality"]);
    if (reasoningFilter.value) chips.push(["Reasoning", reasoningFilter.value === "yes" ? "Available" : "Not listed", "reasoning"]);

    activeFilters.replaceChildren();
    activeFilters.hidden = chips.length === 0;
    for (const [label, value, key] of chips) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "active-filter";
      button.dataset.filterKey = key;
      button.setAttribute("aria-label", `Remove ${label}: ${value}`);
      button.innerHTML = `<span>${escapeHtml(label)}</span> ${escapeHtml(value)} <b aria-hidden="true">×</b>`;
      activeFilters.append(button);
    }
  }

  function applyFilters() {
    let matches = 0;
    for (const row of rows) {
      const visible = rowMatches(row);
      row.hidden = !visible;
      if (visible) matches += 1;
    }
    visibleCount.textContent = String(matches);
    emptyState.hidden = matches !== 0;
    updateChips();
    renderCards();
  }

  async function copyText(text, successMessage) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copyStatus.textContent = successMessage;
        return;
      } catch {
        // Fall back to selection-based copying when clipboard permission is unavailable.
      }
    }
    const temporaryInput = document.createElement("textarea");
    temporaryInput.value = text;
    temporaryInput.setAttribute("readonly", "");
    temporaryInput.style.position = "fixed";
    temporaryInput.style.opacity = "0";
    document.body.append(temporaryInput);
    temporaryInput.select();
    const copied = document.execCommand("copy");
    temporaryInput.remove();
    if (!copied) throw new Error("Clipboard access was denied by this browser.");
    copyStatus.textContent = successMessage;
  }

  function openPanel(index) {
    const model = models[index];
    const parameters = Array.isArray(model.supported_parameters) ? model.supported_parameters : [];
    const supportsReasoning = parameters.some((parameter) =>
      typeof parameter === "string" && parameter.toLocaleLowerCase().includes("reasoning"),
    );
    panelTitle.textContent = model.name || model.id;
    panelModelId.textContent = model.id;
    panelContent.innerHTML = `
      <dl class="panel-facts">
        <div><dt>Provider</dt><dd>${escapeHtml(getProvider(model))}</dd></div>
        <div><dt>Context</dt><dd>${escapeHtml(String(model.context_length || model.top_provider?.context_length || "—"))}</dd></div>
        <div><dt>Input</dt><dd>${escapeHtml(getInputModalities(model).join(", ") || "—")}</dd></div>
        <div><dt>Output</dt><dd>${escapeHtml((model.architecture?.output_modalities || []).join(", ") || "—")}</dd></div>
        <div><dt>Input rate</dt><dd>${escapeHtml(formatRate(model, "prompt"))}</dd></div>
        <div><dt>Output rate</dt><dd>${escapeHtml(formatRate(model, "completion"))}</dd></div>
        <div><dt>Reasoning</dt><dd>${supportsReasoning ? "Available" : "Not listed"}</dd></div>
      </dl>
      ${model.description ? `<p class="panel-description">${escapeHtml(model.description)}</p>` : ""}`;
    panelJson.textContent = JSON.stringify(model, null, 2);
    panel.showModal();
  }

  document.addEventListener("click", async (event) => {
    const inspectButton = event.target.closest("[data-inspect-index], [data-card-index]");
    if (inspectButton) {
      openPanel(Number(inspectButton.dataset.inspectIndex ?? inspectButton.dataset.cardIndex));
      return;
    }
    const copyButton = event.target.closest("[data-copy-index]");
    if (copyButton) {
      const model = models[Number(copyButton.dataset.copyIndex)];
      try {
        await copyText(model.id, `Copied model ID: ${model.id}`);
      } catch (error) {
        copyStatus.textContent = error.message;
      }
    }
  });

  document.getElementById("panel-close").addEventListener("click", () => panel.close());
  panel.addEventListener("click", (event) => {
    if (event.target === panel) panel.close();
  });

  activeFilters.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-filter-key]");
    if (!chip) return;
    const key = chip.dataset.filterKey;
    if (key === "search") searchInput.value = "";
    if (key === "provider") providerFilter.value = "";
    if (key === "price") priceFilter.value = "";
    if (key === "modality") modalityFilter.value = "";
    if (key === "reasoning") reasoningFilter.value = "";
    applyFilters();
  });

  filterForm.addEventListener("input", applyFilters);
  filterForm.addEventListener("change", applyFilters);
  filterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    applyFilters();
  });
  filterForm.addEventListener("reset", () => window.setTimeout(applyFilters));

  catalogSort?.addEventListener("change", () => {
    sortKey = catalogSort.value;
    sortDirection = 1;
    sortRows();
    applyFilters();
  });

  for (const button of document.querySelectorAll("[data-sort]")) {
    button.addEventListener("click", () => {
      if (sortKey === button.dataset.sort) sortDirection *= -1;
      else {
        sortKey = button.dataset.sort;
        sortDirection = 1;
      }
      catalogSort.value = sortKey;
      for (const sortButton of document.querySelectorAll("[data-sort]")) {
        sortButton.closest("th")?.removeAttribute("aria-sort");
        sortButton.removeAttribute("aria-sort");
      }
      button.setAttribute("aria-sort", sortDirection === 1 ? "ascending" : "descending");
      button.closest("th")?.setAttribute("aria-sort", sortDirection === 1 ? "ascending" : "descending");
      sortRows();
      applyFilters();
    });
  }

  document.getElementById("copy-json").addEventListener("click", async () => {
    const visibleModels = rows
      .filter((row) => !row.hidden)
      .map((row) => models[Number(row.dataset.index)]);
    try {
      await copyText(JSON.stringify(visibleModels, null, 2), `Copied ${visibleModels.length} model records as JSON.`);
    } catch (error) {
      copyStatus.textContent = error.message;
    }
  });

  applyFilters();
}
