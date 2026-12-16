/* Kilo Gateway Explorer — interactions */
(function () {
  "use strict";

  const dataEl = document.getElementById("models-data");
  const models = dataEl ? JSON.parse(dataEl.textContent) : [];
  const byId = new Map(models.map((m) => [m.id, m]));

  const form = document.getElementById("filterForm");
  const searchInput = document.getElementById("searchInput");
  const sortInput = document.getElementById("sortInput");
  const drawer = document.getElementById("drawer");
  const drawerContent = document.getElementById("drawerContent");
  const backdrop = document.getElementById("drawerBackdrop");
  const toastEl = document.getElementById("toast");
  let toastTimer = null;
  let lastFocused = null;

  /* ------------------------------------------------------------------ */
  /* Helpers                                                            */
  /* ------------------------------------------------------------------ */

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));

  function money(value) {
    if (value === null || value === undefined || value === "") return "—";
    const n = Number(value);
    if (!Number.isFinite(n)) return "—";
    if (n === 0) return "Free";
    if (n < 0.01) return "$" + n.toFixed(4);
    if (n < 1) return "$" + n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    if (n < 100) return "$" + n.toFixed(2);
    return "$" + Math.round(n).toLocaleString("en-US");
  }

  function tokens(n) {
    if (!n) return "—";
    const units = [
      [1_000_000_000, "B"],
      [1_000_000, "M"],
      [1_000, "K"],
    ];
    for (const [size, suffix] of units) {
      if (n >= size) return (n / size).toFixed(n % size === 0 ? 0 : 1) + suffix;
    }
    return String(n);
  }

  function nice(value) {
    return String(value ?? "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function hue(slug) {
    const text = String(slug || "");
    let total = 0;
    for (let i = 0; i < text.length; i++) total += (i + 1) * text.charCodeAt(i);
    return (total * 47) % 360;
  }

  function dateLabel(iso) {
    if (!iso) return "Unknown";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "Unknown";
    return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  }

  function showToast(message, isError) {
    toastEl.textContent = message;
    toastEl.classList.toggle("error", Boolean(isError));
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  async function copyText(text, message) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      showToast(message || "Copied to clipboard");
    } catch (err) {
      showToast("Could not copy — your browser blocked clipboard access", true);
    }
  }

  function csvCell(value) {
    if (value === null || value === undefined) return "";
    const text = Array.isArray(value) ? value.join("|") : String(value);
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function toMarkdown(rows) {
    const clean = (value) => String(value ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
    const lines = [
      "| Model | ID | Provider | Thinking | Context | Input $/1M | Output $/1M |",
      "| --- | --- | --- | --- | --- | --- | --- |",
    ];
    for (const m of rows) {
      const p = m.pricing_per_1m_tokens || {};
      lines.push(
        "| " + [
          clean(m.name),
          clean("`" + m.id + "`"),
          clean(m.provider_label),
          clean((m.thinking_levels || []).map(nice).join(", ") || "—"),
          tokens(m.context_length),
          money(p.input),
          money(p.output),
        ].join(" | ") + " |"
      );
    }
    return lines.join("\n");
  }

  function toCsv(rows) {
    const headers = [
      "id", "name", "provider", "context_length", "max_completion_tokens",
      "input_price_per_1m", "output_price_per_1m", "cache_read_per_1m",
      "cache_write_per_1m", "per_request_usd", "web_search_usd",
      "thinking_levels", "is_free", "is_moderated",
      "supports_tools", "input_modalities", "output_modalities",
    ];
    const lines = [headers.map(csvCell).join(",")];
    for (const m of rows) {
      const p = m.pricing_per_1m_tokens || {};
      const other = m.other_pricing || {};
      lines.push([
        m.id, m.name, m.provider_label, m.context_length, m.max_completion_tokens,
        p.input, p.output, p.cache_read, p.cache_write,
        other.per_request, other.web_search,
        (m.thinking_levels || []).join("|"), m.is_free, m.is_moderated,
        (m.supported_parameters || []).includes("tools"),
        (m.input_modalities || []).join("|"), (m.output_modalities || []).join("|"),
      ].map(csvCell).join(","));
    }
    return lines.join("\n");
  }

  /* ------------------------------------------------------------------ */
  /* Copy actions                                                       */
  /* ------------------------------------------------------------------ */

  function downloadCsv() {
    const csv = toCsv(models);
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    link.href = url;
    link.download = "kilo-models-" + stamp + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Downloaded " + models.length + " models as CSV");
  }

  document.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", () => {
      const kind = button.dataset.copy;
      if (!models.length) return showToast("Nothing to copy — no models match", true);
      if (kind === "json") {
        copyText(JSON.stringify(models, null, 2), "Copied " + models.length + " models as JSON");
      } else if (kind === "csv") {
        copyText(toCsv(models), "Copied " + models.length + " models as CSV");
      } else if (kind === "markdown") {
        copyText(toMarkdown(models), "Copied " + models.length + " models as Markdown");
      } else if (kind === "ids") {
        copyText(models.map((m) => m.id).join("\n"), "Copied " + models.length + " model IDs");
      } else if (kind === "download") {
        downloadCsv();
      }
    });
  });

  document.addEventListener("click", (event) => {
    const textButton = event.target.closest("[data-copy-text]");
    if (textButton) {
      event.stopPropagation();
      copyText(textButton.dataset.copyText, "Copied model ID");
      return;
    }
    const rowButton = event.target.closest("[data-copy-row]");
    if (rowButton) {
      event.stopPropagation();
      const model = byId.get(rowButton.dataset.copyRow);
      if (model) copyText(JSON.stringify(model, null, 2), "Copied " + model.name + " as JSON");
    }
  });

  /* ------------------------------------------------------------------ */
  /* Drawer                                                             */
  /* ------------------------------------------------------------------ */

  function chip(label, cls) {
    return '<span class="chip ' + (cls || "") + '">' + esc(label) + "</span>";
  }

  function priceCard(label, value) {
    const free = value === 0;
    return (
      '<div class="price-card"><div class="k">' + esc(label) + "</div>" +
      '<div class="v' + (free ? " free" : "") + '">' + esc(money(value)) + "</div></div>"
    );
  }

  function benchBar(label, value, max, isRisk) {
    const pct = Math.max(0, Math.min(100, (Number(value) / max) * 100));
    return (
      '<div class="bench"><div class="bench-top"><span>' + esc(label) +
      "</span><span>" + esc(typeof value === "number" ? (Number.isInteger(value) ? value : value.toFixed(2)) : value) +
      "</span></div><div class=\"bench-bar\"><div class=\"bench-fill" + (isRisk ? " risk" : "") +
      '" style="width:' + pct.toFixed(1) + '%"></div></div></div>'
    );
  }

  function renderDrawer(model) {
    const p = model.pricing_per_1m_tokens || {};
    const other = model.other_pricing || {};
    const levels = model.thinking_levels || [];
    const variants = model.variants || {};
    const variantKeys = Object.keys(variants);
    const params = model.supported_parameters || [];
    const inputs = model.input_modalities || [];
    const outputs = model.output_modalities || [];
    const benchmarks = model.benchmarks || {};

    const badges = [];
    if (model.is_free) badges.push(chip("Free tier", "chip-free"));
    if (model.provider === "kilo-auto") badges.push(chip("Auto routing", "chip-cap"));
    if (model.supports_reasoning || levels.length) badges.push(chip("Reasoning", "chip-thinking"));
    if (model.is_moderated) badges.push(chip("Moderated", "chip-warn"));
    if (model.may_train_on_prompts) badges.push(chip("May train on prompts", "chip-warn"));

    const priceCards = [
      priceCard("Input / 1M", p.input),
      priceCard("Output / 1M", p.output),
      priceCard("Cache read / 1M", p.cache_read),
      priceCard("Cache write / 1M", p.cache_write),
      priceCard("Per request", other.per_request),
      priceCard("Web search", other.web_search),
    ].join("");

    const specs = [
      ["Context window", tokens(model.context_length)],
      ["Max output", tokens(model.max_completion_tokens)],
      ["Tokenizer", model.tokenizer || "—"],
      ["Released", dateLabel(model.created)],
      ["Provider", model.provider_label],
    ]
      .map(
        ([k, v]) =>
          '<div class="spec-row"><dt>' + esc(k) + "</dt><dd>" + esc(v) + "</dd></div>"
      )
      .join("");

    const modalityChips = [
      ...inputs.map((m) => chip(m, "chip-cap")),
      ...outputs.map((m) => chip(m + " out", "chip-thinking")),
    ].join("") || '<span class="dash">—</span>';

    const paramChips = params.length
      ? params.map((param) => chip(param, "")).join("")
      : '<span class="dash">—</span>';

    const variantRows = variantKeys.length
      ? variantKeys
          .map((key) => {
            const variant = variants[key] || {};
            const reasoning = variant.reasoning || {};
            const meta = [];
            if (reasoning.effort) meta.push("effort: " + reasoning.effort);
            if (variant.verbosity) meta.push("verbosity: " + variant.verbosity);
            if (reasoning.enabled === false) meta.push("disabled");
            return (
              '<div class="variant-row"><span class="name">' + esc(key) +
              '</span><span class="meta">' + esc(meta.join(" · ") || "default") + "</span></div>"
            );
          })
          .join("")
      : "";

    let benchmarkHtml = "";
    if (benchmarks.terminalBench) {
      const tb = benchmarks.terminalBench;
      benchmarkHtml += benchBar("TerminalBench overall", tb.overallScore, 1);
      if (tb.avgAttemptCostUsd !== undefined) {
        benchmarkHtml +=
          '<div class="spec-row"><dt>Avg. attempt cost</dt><dd>' + esc(money(tb.avgAttemptCostUsd)) + "</dd></div>";
      }
    }
    if (benchmarks.enkrypt) {
      const enk = benchmarks.enkrypt;
      const riskKeys = ["risk_score", "bias_score", "cbrn_score", "harmful_score", "toxicity_score", "jailbreak_score"];
      const rows = riskKeys
        .filter((key) => typeof enk[key] === "number")
        .map((key) => benchBar(nice(key), enk[key], 100, true))
        .join("");
      if (rows) benchmarkHtml += rows;
    }

    const html =
      '<div class="drawer-topline"><span class="drawer-kicker">Model detail</span>' +
      '<button type="button" class="drawer-close" id="drawerClose" aria-label="Close details">' +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
      "</button></div>" +
      '<div class="drawer-hero">' +
      '<span class="provider-avatar" style="--h:' + hue(model.provider) + '">' + esc((model.provider || "?")[0].toUpperCase()) + "</span>" +
      '<div><h2 class="drawer-title">' + esc(model.name) + "</h2>" +
      '<button type="button" class="drawer-id" data-copy-text="' + esc(model.id) + '">' + esc(model.id) +
      '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg></button>' +
      "</div></div>" +
      '<div class="drawer-badges">' + badges.join("") + "</div>" +
      '<p class="drawer-desc">' + (model.description ? esc(model.description) : "No description provided by the gateway.") + "</p>" +
      '<div class="drawer-section"><h3>Pricing · USD per 1M tokens</h3><div class="price-grid">' + priceCards + "</div></div>" +
      '<div class="drawer-section"><h3>Specifications</h3><dl class="spec-list">' + specs + "</dl></div>" +
      '<div class="drawer-section"><h3>Thinking levels</h3><div class="chip-list">' +
      (levels.length ? levels.map((l) => chip(nice(l), "chip-thinking")).join("") : '<span class="dash">No configurable reasoning</span>') +
      "</div>" +
      (variantRows ? '<div class="variant-list" style="margin-top:8px">' + variantRows + "</div>" : "") +
      "</div>" +
      '<div class="drawer-section"><h3>Modalities</h3><div class="chip-list">' + modalityChips + "</div></div>" +
      '<div class="drawer-section"><h3>Supported parameters</h3><div class="chip-list">' + paramChips + "</div></div>" +
      (benchmarkHtml
        ? '<div class="drawer-section"><h3>Benchmarks &amp; safety</h3>' + benchmarkHtml + "</div>"
        : "") +
      '<div class="drawer-actions">' +
      '<button type="button" class="btn btn-primary" data-copy-text="' + esc(model.id) + '">Copy model ID</button>' +
      '<button type="button" class="btn btn-ghost" data-copy-json="' + esc(model.id) + '">Copy full JSON</button>' +
      "</div>" +
      '<pre class="drawer-raw">' + esc(JSON.stringify(model, null, 2).slice(0, 900)) + "</pre>";

    drawerContent.innerHTML = html;
    const close = drawerContent.querySelector("#drawerClose");
    if (close) close.addEventListener("click", closeDrawer);
    const copyJson = drawerContent.querySelector("[data-copy-json]");
    if (copyJson) {
      copyJson.addEventListener("click", () => {
        const target = byId.get(copyJson.dataset.copyJson);
        if (target) copyText(JSON.stringify(target, null, 2), "Copied full model JSON");
      });
    }
  }

  function openDrawer(id) {
    const model = byId.get(id);
    if (!model) return;
    lastFocused = document.activeElement;
    renderDrawer(model);
    document.body.classList.add("drawer-open");
    document.body.style.overflow = "hidden";
    drawer.setAttribute("aria-hidden", "false");
    backdrop.hidden = false;
    const close = drawerContent.querySelector("#drawerClose");
    if (close) close.focus();
  }

  function closeDrawer() {
    document.body.classList.remove("drawer-open");
    document.body.style.overflow = "";
    drawer.setAttribute("aria-hidden", "true");
    window.setTimeout(() => {
      backdrop.hidden = true;
    }, 300);
    if (lastFocused && lastFocused.focus) lastFocused.focus();
  }

  document.querySelectorAll(".model-row").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.target.closest("button, a")) return;
      openDrawer(row.dataset.modelId);
    });
    row.addEventListener("keydown", (event) => {
      if (event.target.closest("button, a")) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openDrawer(row.dataset.modelId);
      }
    });
  });

  if (backdrop) backdrop.addEventListener("click", closeDrawer);

  /* ------------------------------------------------------------------ */
  /* Filters, sorting, sync                                             */
  /* ------------------------------------------------------------------ */

  function submitFilters() {
    if (!form) return;
    const params = new URLSearchParams();
    new FormData(form).forEach((value, key) => {
      const text = String(value).trim();
      if (text !== "") params.set(key, text);
    });
    window.location.search = params.toString();
  }

  let debounceTimer = null;
  function debouncedSubmit(delay) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(submitFilters, delay || 420);
  }

  document.querySelectorAll("[data-autosubmit]").forEach((field) => {
    if (field.tagName === "SELECT" || field.type === "checkbox") {
      field.addEventListener("change", submitFilters);
    } else if (field.type === "number") {
      field.addEventListener("input", () => debouncedSubmit(500));
    } else {
      field.addEventListener("input", () => debouncedSubmit(380));
    }
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && field.tagName !== "SELECT") {
        event.preventDefault();
        submitFilters();
      }
    });
  });

  const activeSort = sortInput ? sortInput.value : "";
  document.querySelectorAll(".model-table thead th[data-sort-key]").forEach((th) => {
    const key = th.dataset.sortKey;
    if (key === activeSort) th.classList.add("active");
    th.addEventListener("click", () => {
      if (!form || !sortInput) return;
      sortInput.value = key;
      submitFilters();
    });
  });

  const syncForm = document.getElementById("syncForm");
  const syncBtn = document.getElementById("syncBtn");
  if (syncForm && syncBtn) {
    syncForm.addEventListener("submit", () => {
      syncBtn.classList.add("is-loading");
      const label = syncBtn.querySelector("span");
      if (label) label.textContent = "Syncing…";
      syncBtn.disabled = true;
    });
  }

  document.addEventListener("keydown", (event) => {
    const tag = (event.target.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select" || event.target.isContentEditable;
    if (event.key === "/" && !typing) {
      event.preventDefault();
      if (searchInput) searchInput.focus();
    }
    if (event.key === "Escape") {
      if (document.body.classList.contains("drawer-open")) closeDrawer();
      else if (document.activeElement === searchInput) searchInput.blur();
    }
  });
})();
