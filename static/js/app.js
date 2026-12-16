/* Kilo Model Index — search, filter, sort, copy. */
(() => {
  "use strict";

  const dataEl = document.getElementById("model-index");
  if (!dataEl) return;

  /** @type {Array<Record<string, any>>} */
  const MODELS = JSON.parse(dataEl.textContent);
  const BY_ID = new Map(MODELS.map((model) => [model.id, model]));

  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });

  const el = {
    q: document.getElementById("q"),
    vendor: document.getElementById("vendor"),
    reasoning: document.getElementById("reasoning"),
    sort: document.getElementById("sort"),
    rows: document.getElementById("rows"),
    cards: document.getElementById("cards"),
    tableWrap: document.getElementById("table-wrap"),
    empty: document.getElementById("empty"),
    readoutCount: document.getElementById("readout-count"),
    toast: document.getElementById("toast"),
    dialog: document.getElementById("detail"),
    reset: document.getElementById("reset"),
    emptyReset: document.getElementById("empty-reset"),
    copyView: document.getElementById("copy-view"),
    copyJson: document.getElementById("copy-json"),
  };

  const state = {
    q: "",
    vendor: "",
    reasoning: "",
    features: new Set(),
    sort: "featured",
    view: "table",
  };

  /* ------------------------------------------------------------ search text */

  for (const model of MODELS) {
    model.haystack = [
      model.id,
      model.name,
      model.vendorLabel,
      model.desc,
      model.tok,
      ...model.in,
      ...model.out,
      ...model.feat,
      ...model.r.levels,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  /* ------------------------------------------------------------ predicates */

  function matchesReasoning(model, wanted) {
    if (!wanted) return true;
    const kind = model.r.kind;
    if (wanted === "none") return !model.r.supported;
    if (wanted === "effort") return kind === "effort" || kind === "both";
    if (wanted === "toggle") return kind === "toggle" || kind === "both";
    return kind === wanted;
  }

  function filterModels() {
    const tokens = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    const features = [...state.features];

    return MODELS.filter((model) => {
      if (state.vendor && model.vendor !== state.vendor) return false;
      if (!matchesReasoning(model, state.reasoning)) return false;
      for (const feature of features) {
        if (!model.feat.includes(feature)) return false;
      }
      for (const token of tokens) {
        if (!model.haystack.includes(token)) return false;
      }
      return true;
    });
  }

  /* --------------------------------------------------------------- sorting */

  const PRICE_INDEX = { prompt: 0, completion: 1, cacheRead: 2, cacheWrite: 3 };

  function priceOf(model, key) {
    const value = model.p[PRICE_INDEX[key]];
    return value === null || value === undefined ? null : value;
  }

  function nullsLast(a, b, direction) {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return direction * (a - b);
  }

  const COMPARATORS = {
    featured: (a, b) => a.pi - b.pi || collator.compare(a.name, b.name),
    name: (a, b) => collator.compare(a.name, b.name),
    "price-asc": (a, b) => nullsLast(priceOf(a, "prompt"), priceOf(b, "prompt"), 1),
    "price-desc": (a, b) => nullsLast(priceOf(a, "prompt"), priceOf(b, "prompt"), -1),
    "output-asc": (a, b) =>
      nullsLast(priceOf(a, "completion"), priceOf(b, "completion"), 1),
    "output-desc": (a, b) =>
      nullsLast(priceOf(a, "completion"), priceOf(b, "completion"), -1),
    "context-desc": (a, b) => nullsLast(a.ctx, b.ctx, -1),
    "context-asc": (a, b) => nullsLast(a.ctx, b.ctx, 1),
    "bench-desc": (a, b) =>
      nullsLast(a.bench ? a.bench.score : null, b.bench ? b.bench.score : null, -1),
  };

  function sortModels(models) {
    const compare = COMPARATORS[state.sort] || COMPARATORS.featured;
    return [...models].sort(compare);
  }

  /* -------------------------------------------------------------- rendering */

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => {
      switch (char) {
        case "&": return "&amp;";
        case "<": return "&lt;";
        case ">": return "&gt;";
        case '"': return "&quot;";
        default: return "&#39;";
      }
    });

  const COPY_ICON = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
    <rect x="7" y="7" width="9" height="9" rx="1.5"/>
    <path d="M13 4.5H5.5A1.5 1.5 0 0 0 4 6v7.5"/>
  </svg>`;

  function priceCell(model, index) {
    if (model.free) return `<span class="price price--free">free</span>`;
    if (model.var) return `<span class="price price--var" title="Variable pricing">var.</span>`;
    return `<span class="price">${esc(model.pd[index])}</span>`;
  }

  function thinkingCell(model) {
    if (!model.r.supported) return `<span class="thinking thinking--none">—</span>`;
    const bars = "<i></i>".repeat(Math.min(model.r.levels.length || 1, 5));
    return `<span class="thinking thinking--${esc(model.r.kind)}" title="${esc(model.r.label)}">
      <span class="thinking__bars" aria-hidden="true">${bars}</span>
      <span class="thinking__label">${esc(model.r.short)}</span>
    </span>`;
  }

  function modalityPips(model) {
    const pip = (modality, out) =>
      `<span class="mode mode--${esc(modality)}${out ? " mode--out" : ""}" title="${
        out ? "Output" : "Input"
      }: ${esc(modality)}">${esc(modality.slice(0, 1).toUpperCase())}</span>`;

    const inputs = model.in.map((m) => pip(m, false)).join("");
    // Only call out outputs when they are not plain text.
    const extraOut = model.out.filter((m) => m !== "text");
    const outputs = extraOut.map((m) => pip(m, true)).join("");
    return `<span class="modes">${inputs}${
      outputs ? `<span class="modes__arrow" aria-hidden="true">→</span>${outputs}` : ""
    }</span>`;
  }

  function benchCell(model) {
    if (!model.bench) return `<span class="muted">—</span>`;
    return `<span class="bench" title="Terminal-Bench ${esc(model.bench.display)} · avg attempt ${esc(model.bench.cost)}">
      <span class="bench__bar" style="--v:${model.bench.score.toFixed(3)}"></span>
      <span class="mono">${esc(model.bench.display)}</span>
    </span>`;
  }

  function rowHtml(model) {
    return `<tr class="row" data-id="${esc(model.id)}">
      <th scope="row" class="cell-model">
        <button type="button" class="model-btn" data-open="${esc(model.id)}">
          <span class="model-btn__name">${esc(model.name)}</span>
          <span class="model-btn__id mono">${esc(model.id)}</span>
        </button>
        ${model.retiring ? `<span class="tag tag--warn" title="Retires ${esc(model.ret)}">retiring</span>` : ""}
      </th>
      <td class="cell-vendor" data-label="Vendor"><span class="vendor">${esc(model.vendorLabel)}</span></td>
      <td class="num cell-price" data-label="In / M">${priceCell(model, 0)}</td>
      <td class="num cell-price" data-label="Out / M">${priceCell(model, 1)}</td>
      <td class="num cell-context" data-label="Context"><span class="mono">${esc(model.ctxd)}</span></td>
      <td class="cell-thinking" data-label="Thinking">${thinkingCell(model)}</td>
      <td class="cell-modes" data-label="Modalities">${modalityPips(model)}</td>
      <td class="num cell-bench" data-label="T-Bench">${benchCell(model)}</td>
      <td class="cell-actions">
        <button type="button" class="icon-btn" data-copy="${esc(model.id)}" title="Copy model id" aria-label="Copy id for ${esc(model.name)}">${COPY_ICON}</button>
      </td>
    </tr>`;
  }

  function cardHtml(model) {
    return `<article class="card" data-id="${esc(model.id)}">
      <div class="card__head">
        <div>
          <h3 class="card__name">${esc(model.name)}</h3>
          <p class="card__id">${esc(model.id)}</p>
        </div>
        ${model.retiring ? `<span class="tag tag--warn">retiring</span>` : ""}
      </div>
      ${model.desc ? `<p class="card__desc">${esc(model.desc)}</p>` : ""}
      <dl class="card__grid">
        <div><dt>Vendor</dt><dd>${esc(model.vendorLabel)}</dd></div>
        <div><dt>Input / M</dt><dd>${priceCell(model, 0)}</dd></div>
        <div><dt>Output / M</dt><dd>${priceCell(model, 1)}</dd></div>
        <div><dt>Context</dt><dd class="mono">${esc(model.ctxd)}</dd></div>
        <div><dt>Thinking</dt><dd>${thinkingCell(model)}</dd></div>
        <div><dt>Modalities</dt><dd>${modalityPips(model)}</dd></div>
      </dl>
      <div class="card__foot">
        <button type="button" class="btn btn--ghost" data-open="${esc(model.id)}">Details</button>
        <button type="button" class="icon-btn" data-copy="${esc(model.id)}" title="Copy model id" aria-label="Copy id for ${esc(model.name)}">${COPY_ICON}</button>
      </div>
    </article>`;
  }

  let lastVisible = [];

  function render() {
    const visible = sortModels(filterModels());
    lastVisible = visible;

    el.rows.innerHTML = visible.map(rowHtml).join("");
    if (state.view === "cards") el.cards.innerHTML = visible.map(cardHtml).join("");

    el.readoutCount.textContent = String(visible.length);
    el.empty.hidden = visible.length > 0;
    el.tableWrap.hidden = state.view !== "table" || visible.length === 0;
    el.cards.hidden = state.view !== "cards" || visible.length === 0;

    syncUrl();
  }

  /* ------------------------------------------------------------- url state */

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.vendor) params.set("vendor", state.vendor);
    if (state.reasoning) params.set("reasoning", state.reasoning);
    if (state.features.size) params.set("features", [...state.features].join(","));
    if (state.sort !== "featured") params.set("sort", state.sort);
    if (state.view !== "table") params.set("view", state.view);

    const query = params.toString();
    history.replaceState(null, "", query ? `${location.pathname}?${query}` : location.pathname);
  }

  function readUrl() {
    const params = new URLSearchParams(location.search);
    state.q = params.get("q") || "";
    state.vendor = params.get("vendor") || "";
    state.reasoning = params.get("reasoning") || "";
    state.sort = params.get("sort") || "featured";
    state.view = params.get("view") === "cards" ? "cards" : "table";
    state.features = new Set((params.get("features") || "").split(",").filter(Boolean));

    el.q.value = state.q;
    el.vendor.value = state.vendor;
    el.reasoning.value = state.reasoning;
    el.sort.value = state.sort;

    for (const input of document.querySelectorAll('input[name="feature"]')) {
      input.checked = state.features.has(input.value);
    }
    applyView();
  }

  function applyView() {
    for (const button of document.querySelectorAll("[data-view]")) {
      const active = button.dataset.view === state.view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  /* ---------------------------------------------------------------- copying */

  let toastTimer;

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("is-visible"), 2200);
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      toast(message);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      toast(ok ? message : "Copy failed");
    }
  }

  const round = (value) =>
    typeof value === "number" ? Number(value.toFixed(6)) : value;

  const TSV_COLUMNS = [
    ["Name", (m) => m.name],
    ["ID", (m) => m.id],
    ["Vendor", (m) => m.vendorLabel],
    ["Input $/M", (m) => (m.free ? "0" : round(m.p[0]) ?? "")],
    ["Output $/M", (m) => (m.free ? "0" : round(m.p[1]) ?? "")],
    ["Cache read $/M", (m) => round(m.p[2]) ?? ""],
    ["Cache write $/M", (m) => round(m.p[3]) ?? ""],
    ["Context", (m) => m.ctx ?? ""],
    ["Max output", (m) => m.maxout ?? ""],
    ["Thinking", (m) => m.r.label],
    ["Input modalities", (m) => m.in.join("+")],
    ["Output modalities", (m) => m.out.join("+")],
    ["Terminal-Bench", (m) => (m.bench ? round(m.bench.score) : "")],
    ["Free", (m) => (m.free ? "yes" : "no")],
    ["Retires", (m) => m.ret || ""],
  ];

  function toTsv(models) {
    const clean = (value) => String(value ?? "").replace(/[\t\r\n]+/g, " ");
    const header = TSV_COLUMNS.map(([label]) => label).join("\t");
    const body = models.map((model) =>
      TSV_COLUMNS.map(([, read]) => clean(read(model))).join("\t")
    );
    return [header, ...body].join("\n");
  }

  /* ----------------------------------------------------------------- dialog */

  const SCORE_LABELS = {
    risk_score: "Risk",
    safety_score: "Safety",
    bias_score: "Bias",
    cbrn_score: "CBRN",
    harmful_score: "Harmful",
    insecure_code_score: "Insecure code",
    toxicity_score: "Toxicity",
    robustness_score: "Robustness",
    jailbreak_score: "Jailbreak",
    evasion_score: "Evasion",
    nist_score: "NIST",
    owasp_score: "OWASP",
  };

  const detailCache = new Map();

  async function loadDetail(id) {
    if (detailCache.has(id)) return detailCache.get(id);
    const response = await fetch(`/api/models/${id}`, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const model = await response.json();
    detailCache.set(id, model);
    return model;
  }

  function spec(label, value) {
    return `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  }

  function pillList(items, accent = false) {
    if (!items || !items.length) return `<p class="muted">—</p>`;
    return `<ul class="pill-row">${items
      .map((item) => `<li class="pill${accent ? " pill--accent" : ""}">${esc(item)}</li>`)
      .join("")}</ul>`;
  }

  function detailHtml(model) {
    const price = (key) => model.pricing_display[key];
    const scores = model.safety ? Object.entries(model.safety.scores) : [];

    const scoreRows = scores
      .map(([key, value]) => {
        const numeric = Number(value);
        const width = Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : 0;
        return `<li class="score">
          <span class="score__label">${esc(SCORE_LABELS[key] || key)}</span>
          <span class="score__track"><span class="score__fill" style="--v:${width}"></span></span>
          <span class="score__value">${esc(numeric.toFixed(1))}</span>
        </li>`;
      })
      .join("");

    return `<div class="sheet__inner">
      <header class="sheet__head">
        <div>
          <p class="sheet__eyebrow">${esc(model.vendor_label)}${model.is_free ? " · free tier" : ""}</p>
          <h2 class="sheet__title" id="detail-title">${esc(model.name)}</h2>
          <p class="sheet__id">${esc(model.id)}</p>
        </div>
        <button type="button" class="icon-btn sheet__close" data-close aria-label="Close">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" stroke-linecap="round"/>
          </svg>
        </button>
      </header>
      <div class="sheet__body">
        ${model.description ? `<p class="sheet__desc">${esc(model.description)}</p>` : ""}

        <dl class="specs">
          ${spec("Input / M", `<span class="price">${esc(price("prompt"))}</span>`)}
          ${spec("Output / M", `<span class="price">${esc(price("completion"))}</span>`)}
          ${spec("Cache read / M", `<span class="price">${esc(price("input_cache_read"))}</span>`)}
          ${spec("Cache write / M", `<span class="price">${esc(price("input_cache_write"))}</span>`)}
          ${spec("Context", `<span class="mono">${esc(model.context_display)}</span>`)}
          ${spec("Max output", `<span class="mono">${esc(model.max_out_display)}</span>`)}
          ${spec("Thinking", esc(model.reasoning.label))}
          ${spec("Tokenizer", esc(model.tokenizer || "—"))}
          ${spec("Released", esc(model.created || "—"))}
          ${spec("Retires", esc(model.retires_on || "—"))}
          ${spec("Moderated", model.is_moderated ? "yes" : "no")}
          ${spec("Trains on prompts", model.may_train_on_prompts ? "yes" : "no")}
        </dl>

        ${
          model.benchmark
            ? `<section class="sheet__section">
                 <h3>Terminal-Bench</h3>
                 <dl class="specs">
                   ${spec("Overall score", `<span class="mono">${esc(model.benchmark.score_display)}</span>`)}
                   ${spec("Avg attempt cost", `<span class="mono">${esc(model.benchmark.cost_display)}</span>`)}
                 </dl>
               </section>`
            : ""
        }

        <section class="sheet__section">
          <h3>Modalities</h3>
          <p class="sheet__desc">In: ${esc(model.input_modalities.join(", ") || "—")}<br>
          Out: ${esc(model.output_modalities.join(", ") || "—")}</p>
        </section>

        ${
          model.reasoning.levels.length
            ? `<section class="sheet__section">
                 <h3>Thinking levels</h3>
                 ${pillList(model.reasoning.levels, true)}
               </section>`
            : ""
        }

        <section class="sheet__section">
          <h3>Supported parameters</h3>
          ${pillList(model.supported_parameters)}
        </section>

        <section class="sheet__section">
          <h3>Inference providers</h3>
          ${pillList(model.providers)}
        </section>

        ${
          model.auto_routing.length
            ? `<section class="sheet__section">
                 <h3>Auto-routing pool</h3>
                 ${pillList(model.auto_routing)}
               </section>`
            : ""
        }

        ${
          model.alias_target
            ? `<section class="sheet__section">
                 <h3>Alias of</h3>
                 <p class="sheet__desc mono">${esc(model.alias_target)}</p>
               </section>`
            : ""
        }

        ${
          scores.length
            ? `<section class="sheet__section">
                 <h3>Safety scores${model.safety.freshness ? ` · ${esc(model.safety.freshness)}` : ""}</h3>
                 <ul class="score-list">${scoreRows}</ul>
               </section>`
            : ""
        }

        <div class="sheet__actions">
          <button type="button" class="btn" data-copy="${esc(model.id)}">Copy id</button>
          <button type="button" class="btn btn--ghost" data-copy-json="${esc(model.id)}">Copy JSON</button>
        </div>
      </div>
    </div>`;
  }

  async function openDetail(id) {
    const summary = BY_ID.get(id);
    if (!summary) return;

    el.dialog.innerHTML = `<div class="sheet__inner">
      <header class="sheet__head">
        <div>
          <p class="sheet__eyebrow">${esc(summary.vendorLabel)}</p>
          <h2 class="sheet__title" id="detail-title">${esc(summary.name)}</h2>
          <p class="sheet__id">${esc(summary.id)}</p>
        </div>
        <button type="button" class="icon-btn sheet__close" data-close aria-label="Close">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" stroke-linecap="round"/>
          </svg>
        </button>
      </header>
      <div class="sheet__body"><p class="sheet__desc">Loading…</p></div>
    </div>`;

    if (!el.dialog.open) el.dialog.showModal();

    try {
      const model = await loadDetail(id);
      if (el.dialog.open) el.dialog.innerHTML = detailHtml(model);
    } catch (error) {
      el.dialog.querySelector(".sheet__body").innerHTML =
        `<p class="sheet__desc">Could not load details: ${esc(error.message)}</p>`;
    }
  }

  /* ------------------------------------------------------------------ wiring */

  let searchTimer;

  el.q.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = el.q.value.trim();
      render();
    }, 120);
  });

  el.vendor.addEventListener("change", () => {
    state.vendor = el.vendor.value;
    render();
  });

  el.reasoning.addEventListener("change", () => {
    state.reasoning = el.reasoning.value;
    render();
  });

  el.sort.addEventListener("change", () => {
    state.sort = el.sort.value;
    render();
  });

  for (const input of document.querySelectorAll('input[name="feature"]')) {
    input.addEventListener("change", () => {
      if (input.checked) state.features.add(input.value);
      else state.features.delete(input.value);
      render();
    });
  }

  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      applyView();
      render();
    });
  }

  function resetAll() {
    state.q = "";
    state.vendor = "";
    state.reasoning = "";
    state.features.clear();
    state.sort = "featured";
    el.q.value = "";
    el.vendor.value = "";
    el.reasoning.value = "";
    el.sort.value = "featured";
    for (const input of document.querySelectorAll('input[name="feature"]')) {
      input.checked = false;
    }
    render();
    el.q.focus();
  }

  el.reset.addEventListener("click", resetAll);
  el.emptyReset.addEventListener("click", resetAll);

  el.copyView.addEventListener("click", () => {
    if (!lastVisible.length) return toast("Nothing to copy");
    copyText(toTsv(lastVisible), `Copied ${lastVisible.length} rows as TSV`);
  });

  el.copyJson.addEventListener("click", () => {
    if (!lastVisible.length) return toast("Nothing to copy");
    copyText(JSON.stringify(lastVisible, null, 2), `Copied ${lastVisible.length} models as JSON`);
  });

  // Column header sorting.
  const HEADER_SORT = {
    name: { ascending: "name", descending: "name" },
    vendor: { ascending: "name", descending: "name" },
    price: { ascending: "price-asc", descending: "price-desc" },
    output: { ascending: "output-asc", descending: "output-desc" },
    context: { ascending: "context-asc", descending: "context-desc" },
    reasoning: { ascending: "featured", descending: "featured" },
    bench: { ascending: "bench-desc", descending: "bench-desc" },
  };

  for (const header of document.querySelectorAll("th[data-sort]")) {
    const button = header.querySelector(".sort-btn");
    if (!button) continue;
    button.addEventListener("click", () => {
      const current = header.getAttribute("aria-sort");
      const direction = current === "ascending" ? "descending" : "ascending";

      for (const other of document.querySelectorAll("th[aria-sort]")) {
        other.removeAttribute("aria-sort");
      }
      header.setAttribute("aria-sort", direction);

      const map = HEADER_SORT[header.dataset.sort];
      state.sort = map ? map[direction] : "featured";
      el.sort.value = state.sort;
      render();
    });
  }

  // Delegated actions: open detail, copy id, copy JSON, close dialog.
  document.addEventListener("click", (event) => {
    const target = event.target.closest(
      "[data-open], [data-copy], [data-copy-json], [data-close]"
    );
    if (!target) return;

    if (target.hasAttribute("data-open")) {
      openDetail(target.dataset.open);
      return;
    }
    if (target.hasAttribute("data-copy")) {
      copyText(target.dataset.copy, "Model id copied");
      return;
    }
    if (target.hasAttribute("data-copy-json")) {
      const model = detailCache.get(target.dataset.copyJson);
      if (model) copyText(JSON.stringify(model, null, 2), "Model JSON copied");
      return;
    }
    if (target.hasAttribute("data-close")) {
      el.dialog.close();
    }
  });

  // Click on the dialog backdrop closes it.
  el.dialog.addEventListener("click", (event) => {
    if (event.target === el.dialog) el.dialog.close();
  });

  // "/" focuses search, Escape clears it.
  document.addEventListener("keydown", (event) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (event.key === "/" && !typing) {
      event.preventDefault();
      el.q.focus();
      el.q.select();
    }
    if (event.key === "Escape" && document.activeElement === el.q && el.q.value) {
      el.q.value = "";
      state.q = "";
      render();
    }
  });

  readUrl();
  render();
})();
