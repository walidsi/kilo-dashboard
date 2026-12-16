(() => {
  const dataEl = document.getElementById("kilo-models-data");
  if (!dataEl) return;

  const models = JSON.parse(dataEl.textContent || "[]");
  const modelMap = new Map(models.map((m) => [m.id, m]));

  const grid = document.getElementById("models-grid");
  const searchInput = document.getElementById("search-input");
  const providerFilter = document.getElementById("provider-filter");
  const thinkingFilter = document.getElementById("thinking-filter");
  const sortSelect = document.getElementById("sort-select");
  const resetBtn = document.getElementById("reset-filters");
  const emptyResetBtn = document.getElementById("empty-reset");
  const emptyState = document.getElementById("empty-state");
  const statVisible = document.getElementById("stat-visible");
  const resultsSummary = document.getElementById("results-summary");
  const copyVisibleJsonBtn = document.getElementById("copy-visible-json");
  const copyVisibleCsvBtn = document.getElementById("copy-visible-csv");
  const toastEl = document.getElementById("toast");

  const dialog = document.getElementById("model-dialog");
  const dialogProvider = document.getElementById("dialog-provider");
  const dialogTitle = document.getElementById("dialog-title");
  const dialogId = document.getElementById("dialog-id");
  const dialogBody = document.getElementById("dialog-body");
  const dialogClose = document.getElementById("dialog-close");
  const dialogCopyId = document.getElementById("dialog-copy-id");
  const dialogCopyJson = document.getElementById("dialog-copy-json");

  const chipButtons = Array.from(document.querySelectorAll(".chip[data-toggle]"));
  const cardById = new Map(
    Array.from(grid.querySelectorAll("article.model")).map((el) => [el.dataset.id, el])
  );

  const state = {
    query: "",
    provider: "",
    thinking: "",
    sort: "default",
    toggles: {
      free: false,
      reasoning: false,
      tools: false,
      vision: false,
      auto: false,
    },
  };

  let activeDialogModel = null;
  let toastTimer = null;

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  }

  async function copyText(text, label) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(label);
    } catch {
      showToast("Copy failed — check browser permissions");
    }
  }

  function matches(m) {
    if (state.provider && m.provider !== state.provider) return false;
    if (state.toggles.free && !m.is_free) return false;
    if (state.toggles.reasoning && !m.has_reasoning) return false;
    if (state.toggles.tools && !m.supports_tools) return false;
    if (state.toggles.vision && !m.supports_vision) return false;
    if (state.toggles.auto && !m.is_auto_routing) return false;

    if (state.thinking === "__yes__" && !m.has_reasoning) return false;
    if (state.thinking === "__no__" && m.has_reasoning) return false;
    if (
      state.thinking &&
      state.thinking !== "__yes__" &&
      state.thinking !== "__no__" &&
      !(m.thinking_levels || []).includes(state.thinking)
    ) {
      return false;
    }

    if (state.query) {
      const q = state.query;
      const hay = `${m.name} ${m.id} ${m.provider} ${m.description} ${m.thinking_summary} ${(m.input_modalities || []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function sortModels(list) {
    if (state.sort === "default") return list;
    const copy = [...list];
    if (state.sort === "name_asc") {
      copy.sort((a, b) => a.name.localeCompare(b.name));
    } else if (state.sort === "prompt_asc") {
      copy.sort((a, b) => (a.prompt_per_m ?? 1e9) - (b.prompt_per_m ?? 1e9));
    } else if (state.sort === "prompt_desc") {
      copy.sort((a, b) => (b.prompt_per_m ?? -1) - (a.prompt_per_m ?? -1));
    } else if (state.sort === "context_desc") {
      copy.sort((a, b) => (b.context_length || 0) - (a.context_length || 0));
    }
    return copy;
  }

  let currentVisible = models;

  function render() {
    const filtered = sortModels(models.filter(matches));
    currentVisible = filtered;
    const visibleIds = new Set(filtered.map((m) => m.id));

    for (const [id, el] of cardById.entries()) {
      el.hidden = !visibleIds.has(id);
    }

    if (state.sort !== "default") {
      const frag = document.createDocumentFragment();
      for (const m of filtered) {
        const el = cardById.get(m.id);
        if (el) frag.appendChild(el);
      }
      grid.appendChild(frag);
    }

    const count = filtered.length;
    if (statVisible) statVisible.textContent = String(count);
    if (resultsSummary) {
      resultsSummary.textContent =
        count === models.length
          ? `Showing all ${count} models`
          : `Showing ${count} of ${models.length} models`;
    }
    if (emptyState) emptyState.hidden = count > 0;
  }

  function resetAll() {
    state.query = "";
    state.provider = "";
    state.thinking = "";
    state.sort = "default";
    for (const key of Object.keys(state.toggles)) {
      state.toggles[key] = false;
    }
    searchInput.value = "";
    providerFilter.value = "";
    thinkingFilter.value = "";
    sortSelect.value = "default";
    for (const chip of chipButtons) {
      chip.setAttribute("aria-pressed", "false");
    }
    render();
  }

  function csvCell(val) {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function toCsv(list) {
    const headers = [
      "id",
      "name",
      "provider",
      "prompt_per_1m_usd",
      "completion_per_1m_usd",
      "context_length",
      "max_completion",
      "thinking_levels",
      "input_modalities",
      "is_free",
      "supports_tools",
      "supports_vision",
    ];
    const rows = list.map((m) =>
      [
        m.id,
        m.name,
        m.provider,
        m.prompt_per_m ?? "",
        m.completion_per_m ?? "",
        m.context_length,
        m.max_completion,
        m.thinking_summary,
        (m.input_modalities || []).join("|"),
        m.is_free,
        m.supports_tools,
        m.supports_vision,
      ]
        .map(csvCell)
        .join(",")
    );
    return [headers.join(","), ...rows].join("\n");
  }

  function openDetails(modelId) {
    const m = modelMap.get(modelId);
    if (!m || !dialog) return;
    activeDialogModel = m;

    dialogProvider.textContent = m.provider;
    dialogTitle.textContent = m.name;
    dialogId.textContent = m.id;

    dialogBody.replaceChildren();

    if (m.description) {
      const desc = document.createElement("p");
      desc.className = "detail-desc";
      desc.textContent = m.description;
      dialogBody.appendChild(desc);
    }

    const metrics = [
      ["Input / 1M", m.prompt_display],
      ["Output / 1M", m.completion_display],
      ["Cache Read / 1M", m.cache_read_display],
      ["Context Window", m.context_display],
      ["Max Output", m.max_completion_display],
      ["Thinking", m.thinking_summary],
      ["Input Modalities", (m.input_modalities || []).join(", ") || "—"],
    ];

    const detailGrid = document.createElement("div");
    detailGrid.className = "detail-grid";
    for (const [label, value] of metrics) {
      const box = document.createElement("div");
      box.className = "detail-box";
      const lbl = document.createElement("span");
      lbl.className = "metric-label";
      lbl.textContent = label;
      const val = document.createElement("strong");
      val.textContent = value;
      box.append(lbl, val);
      detailGrid.appendChild(box);
    }
    dialogBody.appendChild(detailGrid);

    if ((m.supported_parameters || []).length) {
      const wrap = document.createElement("div");
      const lbl = document.createElement("span");
      lbl.className = "metric-label";
      lbl.textContent = "Supported Parameters";
      const tags = document.createElement("div");
      tags.className = "detail-tags";
      for (const p of m.supported_parameters) {
        const tag = document.createElement("span");
        tag.className = "cap-tag";
        tag.textContent = p;
        tags.appendChild(tag);
      }
      wrap.append(lbl, tags);
      dialogBody.appendChild(wrap);
    }

    if ((m.inference_providers || []).length) {
      const wrap = document.createElement("div");
      const lbl = document.createElement("span");
      lbl.className = "metric-label";
      lbl.textContent = "Inference Providers";
      const tags = document.createElement("div");
      tags.className = "detail-tags";
      for (const p of m.inference_providers) {
        const tag = document.createElement("span");
        tag.className = "level-tag level-supported";
        tag.textContent = p;
        tags.appendChild(tag);
      }
      wrap.append(lbl, tags);
      dialogBody.appendChild(wrap);
    }

    dialog.showModal();
  }

  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value.trim().toLowerCase();
    render();
  });

  providerFilter.addEventListener("change", (e) => {
    state.provider = e.target.value;
    render();
  });

  thinkingFilter.addEventListener("change", (e) => {
    state.thinking = e.target.value;
    render();
  });

  sortSelect.addEventListener("change", (e) => {
    state.sort = e.target.value;
    render();
  });

  for (const chip of chipButtons) {
    chip.addEventListener("click", () => {
      const key = chip.dataset.toggle;
      state.toggles[key] = !state.toggles[key];
      chip.setAttribute("aria-pressed", String(state.toggles[key]));
      render();
    });
  }

  resetBtn.addEventListener("click", resetAll);
  emptyResetBtn.addEventListener("click", resetAll);

  copyVisibleJsonBtn.addEventListener("click", () => {
    copyText(
      JSON.stringify(currentVisible, null, 2),
      `Copied ${currentVisible.length} models as JSON`
    );
  });

  copyVisibleCsvBtn.addEventListener("click", () => {
    copyText(toCsv(currentVisible), `Copied ${currentVisible.length} models as CSV`);
  });

  grid.addEventListener("click", (e) => {
    const copyIdBtn = e.target.closest("[data-copy-id]");
    if (copyIdBtn) {
      const id = copyIdBtn.dataset.copyId;
      copyText(id, `Copied ${id}`);
      return;
    }

    const copyJsonBtn = e.target.closest("[data-copy-json]");
    if (copyJsonBtn) {
      const m = modelMap.get(copyJsonBtn.dataset.copyJson);
      if (m) copyText(JSON.stringify(m, null, 2), `Copied JSON for ${m.id}`);
      return;
    }

    const detailsBtn = e.target.closest("[data-details]");
    if (detailsBtn) {
      openDetails(detailsBtn.dataset.details);
    }
  });

  dialogClose.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialogCopyId.addEventListener("click", () => {
    if (activeDialogModel) copyText(activeDialogModel.id, `Copied ${activeDialogModel.id}`);
  });
  dialogCopyJson.addEventListener("click", () => {
    if (activeDialogModel) {
      copyText(
        JSON.stringify(activeDialogModel, null, 2),
        `Copied JSON for ${activeDialogModel.id}`
      );
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== searchInput && !dialog.open) {
      e.preventDefault();
      searchInput.focus();
    }
  });
})();
