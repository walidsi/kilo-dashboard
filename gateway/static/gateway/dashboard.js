/* ============================================================================
   Kilo Gateway — Model Catalog client app
   Vanilla JS, no build step. Progressive enhancement over native HTML:
   invoker commands for sort/copy, popover menu, native <dialog>.
   ============================================================================ */
(() => {
  "use strict";

  /* Popover API fallback (per modern-web-guidance): load the polyfill only
     when native support is missing. */
  if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
    import("https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js");
  }

  /* ---------- tiny DOM helpers ------------------------------------------------ */

  const $ = (id) => document.getElementById(id);
  const els = {};
  [
    "gateway-data", "q", "provider", "output", "cap-free", "cap-reasoning",
    "cap-tools", "cap-vision", "reset-filters", "count-shown", "count-total",
    "copy-trigger", "copy-menu", "models-table", "model-rows",
    "sort-status", "filter-status", "copy-status", "theme-toggle", "refresh-btn",
    "fetched-at", "gateway-state", "stat-models", "stat-providers", "stat-free",
    "stat-new", "stat-context", "stale-note", "error-panel", "error-message",
    "retry-btn", "empty-note", "clear-hint", "model-dialog", "dlg-title",
    "dlg-slug", "dlg-description", "dlg-ctx", "dlg-maxout", "dlg-tokenizer",
    "dlg-modality", "dlg-price-in", "dlg-price-out", "dlg-price-cache",
    "dlg-price-extra", "dlg-think", "dlg-created", "dlg-expiry", "dlg-moderated",
    "dlg-providers", "dlg-params", "dlg-routing-section", "dlg-routing",
    "dlg-copy-id", "dlg-copy-json",
    "select-visible", "clear-selection", "compare-btn", "compare-count",
    "compare-status", "compare-dialog", "compare-sub", "compare-caption",
    "compare-table", "compare-head", "compare-rows", "compare-wrap", "compare-clear",
    "table-wrap",
  ].forEach((id) => { els[id] = $(id); });

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const DAY_SECONDS = 86_400;

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else node.setAttribute(k, v);
    }
    for (const child of children) node.append(child);
    return node;
  }

  /* ---------- data normalization ------------------------------------------------- */

  const MOD_ABBR = { text: "T", image: "I", audio: "A", video: "V", file: "F", pdf: "P" };
  const MOD_WORD = { text: "text", image: "image", audio: "audio", video: "video", file: "file", pdf: "PDF" };

  function abbrModality(mod) {
    if (!mod) return [null, null];
    return mod.split("->").map((side) =>
      side.split("+").map((p) => MOD_ABBR[p] ?? p[0] ?? "?").join("+"));
  }

  function fullModality(mod) {
    if (!mod) return "";
    return mod.split("->").map((side) =>
      side.split("+").map((p) => MOD_WORD[p] ?? p).join(" and ")).join(" to ");
  }

  function num(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null; // -1 sentinels fall through
  }

  // Upstream expiry fields arrive as unix seconds (number) or ISO date
  // strings ("2027-01-10"); normalize everything to unix seconds.
  function epochSeconds(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
    const ms = Date.parse(String(v));
    return Number.isFinite(ms) ? ms / 1000 : null;
  }

  function perMillion(v) {
    const n = num(v);
    return n === null ? null : n * 1e6;
  }

  function formatPrice(perM) {
    if (perM === null) return { text: "var", cls: "price-null" };
    if (perM === 0) return { text: "Free", cls: "price-zero" };
    const dp = perM >= 100 ? 0 : perM >= 1 ? 2 : perM >= 0.01 ? 3 : 4;
    return {
      text: `$${perM.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`,
      cls: "",
    };
  }

  // Absolute USD amounts (per image, per request, per web search) — not
  // per-million-token rates, so they need their own precision rules.
  function formatUsd(v) {
    if (v === null || v === undefined) return { text: "var", cls: "price-null" };
    if (v === 0) return { text: "Free", cls: "price-zero" };
    let text;
    if (v >= 100) {
      text = v.toLocaleString("en-US", { maximumFractionDigits: 0 });
    } else if (v >= 1) {
      text = v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } else if (v >= 0.01) {
      text = v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    } else {
      text = v.toLocaleString("en-US", { maximumSignificantDigits: 3 });
    }
    return { text: `$${text}`, cls: "" };
  }

  function formatTokens(t) {
    if (t === null || t <= 0) return "—";
    if (t >= 1e6) return `${+(t / 1e6).toFixed(2)}M`;
    if (t >= 1e3) return `${+(t / 1e3).toFixed(0)}K`;
    return `${t}`;
  }

  function formatDate(sec) {
    if (!sec) return "—";
    return new Date(sec * 1000).toLocaleDateString("en-US",
      { month: "short", day: "numeric", year: "numeric" });
  }

  function authorOf(id) {
    const slash = id.indexOf("/");
    return slash > 0 ? id.slice(0, slash) : "other";
  }

  function thinkingInfo(m) {
    const oc = m.opencode ?? {};
    const opts = Array.isArray(oc.reasoning_options) ? oc.reasoning_options : [];
    const params = m.supported_parameters ?? [];
    const first = opts[0];
    if (first && first.type === "effort" && Array.isArray(first.values) && first.values.length) {
      return { kind: "effort", levels: first.values };
    }
    if (first && first.type === "toggle") return { kind: "toggle", levels: [] };
    if (params.some((p) => p === "reasoning" || p === "reasoning_effort" || p === "include_reasoning")) {
      return { kind: "default", levels: [] };
    }
    return { kind: "none", levels: [] };
  }

  // Turn upstream markdown-ish description text into clean prose (text only —
  // never HTML — so untrusted content can never inject markup).
  function plainDescription(desc) {
    return String(desc ?? "")
      .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, "$1 ($2)")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function normalize(m) {
    const arch = m.architecture ?? {};
    const pricing = m.pricing ?? {};
    const top = m.top_provider ?? {};
    const created = num(m.created);
    const expires = epochSeconds(m.expiration_date) ?? epochSeconds(m.retires_on);
    const nowSec = Date.now() / 1000;
    const ageDays = created !== null && created > 0
      ? (nowSec - created) / DAY_SECONDS
      : Infinity;
    const inPerM = perMillion(pricing.prompt);
    const outPerM = perMillion(pricing.completion);
    return {
      id: String(m.id ?? ""),
      name: String(m.name ?? m.id ?? ""),
      desc: String(m.description ?? ""),
      author: authorOf(String(m.id ?? "")),
      modality: arch.modality ?? "",
      inputs: arch.input_modalities ?? [],
      outputs: arch.output_modalities ?? [],
      tokenizer: arch.tokenizer ?? "—",
      maxOut: num(top.max_completion_tokens),
      ctx: num(m.context_length) ?? num(top.context_length),
      inPerM,
      outPerM,
      cacheRead: perMillion(pricing.input_cache_read),
      // Unit prices: the gateway already quotes these per image / per search /
      // per request, so they must not be scaled to a per-million rate.
      image: num(pricing.image),
      webSearch: num(pricing.web_search),
      reasoningPrice: perMillion(pricing.internal_reasoning),
      perReq: num(pricing.request),
      thinking: thinkingInfo(m),
      free: m.isFree === true || (inPerM === 0 && outPerM === 0),
      tools: (m.supported_parameters ?? []).includes("tools"),
      vision: (arch.input_modalities ?? []).includes("image"),
      params: m.supported_parameters ?? [],
      providers: m.inference_provider_ids ?? [],
      aliasTarget: m.alias_target ?? null,
      routing: m.autoRouting?.models ?? [],
      moderated: top.is_moderated === true,
      mayTrain: m.mayTrainOnYourPrompts === true,
      created,
      expires,
      isNew: ageDays <= 30,
      retiringSoon: expires !== null && expires > nowSec && expires - nowSec <= 180 * DAY_SECONDS,
    };
  }

  /* ---------- row construction --------------------------------------------------- */

  const ROW_MAP = new WeakMap(); // tr -> { raw, norm }
  const selectedIds = new Set(); // model ids picked for comparison
  let rawModels = [];
  let models = [];

  const COPY_ICON =
    '<span class="ico-copy" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></span>' +
    '<span class="ico-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg></span>';

  function buildRow(raw, norm, index) {
    const slugId = `mid-${index}`;
    const copyBtn = el("button", {
      class: "copy-btn row-copy-btn",
      type: "button",
      "aria-label": `Copy model id ${norm.id}`,
      commandfor: slugId,
      command: "--copy",
    });
    copyBtn.innerHTML = COPY_ICON;

    const titleBlock = el("div", { class: "model-title" }, [
      el("span", { class: "model-name", text: norm.name }),
      el("span", { class: "row-copy" }, [
        el("code", { class: "model-slug", id: slugId, text: norm.id }),
        copyBtn,
        el("span", { class: "tip", role: "status" }),
      ]),
    ]);

    const badges = [];
    if (norm.free) badges.push(el("span", { class: "badge badge-free", text: "free" }));
    if (norm.isNew) badges.push(el("span", { class: "badge badge-new", text: "new" }));
    if (norm.aliasTarget) badges.push(el("span", { class: "badge badge-alias", text: "alias" }));
    if (norm.routing.length) badges.push(el("span", { class: "badge badge-router", text: `router·${norm.routing.length}` }));
    if (norm.retiringSoon) {
      badges.push(el("span", {
        class: "badge badge-retire",
        text: `retires ${formatDate(norm.expires)}`,
      }));
    }
    if (badges.length) titleBlock.append(el("span", { class: "badges" }, badges));

    let thinkCell;
    if (norm.thinking.kind === "effort") {
      thinkCell = el("span", { class: "chips" },
        norm.thinking.levels.map((lvl) => el("span", { class: "chip", text: lvl })));
    } else if (norm.thinking.kind === "toggle") {
      thinkCell = el("span", { class: "chips" }, [el("span", { class: "chip", text: "on⇄off" })]);
    } else if (norm.thinking.kind === "default") {
      thinkCell = el("span", { class: "chips" }, [el("span", { class: "chip", text: "std" })]);
    } else {
      thinkCell = el("span", {}, [
        el("span", { class: "think-none", "aria-hidden": "true", text: "—" }),
        el("span", { class: "visually-hidden", text: "No thinking support" }),
      ]);
    }

    const [inAb, outAb] = abbrModality(norm.modality);
    const ioParts = [];
    if (inAb || outAb) {
      ioParts.push(el("span", { "aria-hidden": "true", text: `${inAb ?? "?"}→${outAb ?? "?"}` }));
      ioParts.push(el("span", {
        class: "visually-hidden",
        text: `${fullModality(norm.modality)}${norm.tools ? ", supports tool calls" : ""}`,
      }));
    } else {
      ioParts.push(el("span", { text: "—" }));
    }
    if (norm.tools) ioParts.push(el("span", { class: "io-tools", text: "tools" }));

    const inPrice = formatPrice(norm.inPerM);
    const outPrice = formatPrice(norm.outPerM);

    const compareBox = el("input", { type: "checkbox", class: "compare-check" });
    compareBox.checked = selectedIds.has(norm.id);
    const selectCell = el("td", { class: "col-select" }, [
      el("label", { class: "row-select" }, [
        compareBox,
        el("span", { class: "visually-hidden", text: `Select ${norm.name} for comparison` }),
      ]),
    ]);

    const tr = el("tr", {}, [
      selectCell,
      el("th", { scope: "row", class: "cell-model", "data-value": norm.name }, [titleBlock]),
      el("td", { class: "cell-provider", "data-value": norm.author, text: norm.author }),
      el("td", { class: "num col-ctx", "data-value": String(norm.ctx ?? ""), text: formatTokens(norm.ctx) }),
      el("td", { class: `num col-in ${inPrice.cls}`, "data-value": String(norm.inPerM ?? ""), text: inPrice.text }),
      el("td", { class: `num col-out ${outPrice.cls}`, "data-value": String(norm.outPerM ?? ""), text: outPrice.text }),
      el("td", { class: "col-think" }, [thinkCell]),
      el("td", { class: "cell-io" }, ioParts),
      el("td", { class: "cell-actions" }, [
        el("button", {
          class: "info-btn",
          type: "button",
          "aria-label": `View details for ${norm.name}`,
          text: "i",
        }),
      ]),
    ]);
    tr.style.setProperty("--i", index < 60 ? index : 0);
    ROW_MAP.set(tr, { raw, norm });
    return tr;
  }

  function rebuildRows() {
    models = rawModels.map(normalize);
    const knownIds = new Set(models.map((m) => m.id));
    for (const id of [...selectedIds]) {
      if (!knownIds.has(id)) selectedIds.delete(id);
    }
    const frag = document.createDocumentFragment();
    models.forEach((norm, i) => frag.append(buildRow(rawModels[i], norm, i)));
    els["model-rows"].replaceChildren(frag);
  }

  /* ---------- providers & stats ------------------------------------------------------ */

  function populateProviders() {
    const counts = new Map();
    for (const m of models) counts.set(m.author, (counts.get(m.author) ?? 0) + 1);
    const previous = els.provider.value;
    els.provider.replaceChildren(
      el("option", { value: "", text: "All" }),
      [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))
        .map(([author, n]) => el("option", { value: author, text: `${author} · ${n}` })),
    );
    if (previous && counts.has(previous)) els.provider.value = previous;
  }

  function setStats() {
    let maxCtx = 0;
    let free = 0;
    let fresh = 0;
    const authors = new Set();
    for (const m of models) {
      if (m.ctx > maxCtx) maxCtx = m.ctx;
      if (m.free) free += 1;
      if (m.isNew) fresh += 1;
      authors.add(m.author);
    }
    els["stat-models"].textContent = models.length;
    els["stat-providers"].textContent = authors.size;
    els["stat-free"].textContent = free;
    els["stat-new"].textContent = fresh;
    els["stat-context"].textContent = models.length ? formatTokens(maxCtx) : "—";
  }

  /* ---------- filtering -------------------------------------------------------------------- */

  let filterTimer = 0;

  function visibleRows() {
    return [...els["model-rows"].children].filter((tr) => !tr.hidden && ROW_MAP.has(tr));
  }

  function rowPasses(norm, state) {
    if (state.q) {
      const hay = `${norm.name} ${norm.id} ${norm.desc}`.toLowerCase();
      if (!state.q.split(/\s+/).every((t) => hay.includes(t))) return false;
    }
    if (state.provider && norm.author !== state.provider) return false;
    if (state.output && !norm.outputs.includes(state.output)) return false;
    if (state.free && !norm.free) return false;
    if (state.reasoning && norm.thinking.kind === "none") return false;
    if (state.tools && !norm.tools) return false;
    if (state.vision && !norm.vision) return false;
    return true;
  }

  function filterState() {
    return {
      q: els.q.value.trim().toLowerCase(),
      provider: els.provider.value,
      output: els.output.value,
      free: els["cap-free"].checked,
      reasoning: els["cap-reasoning"].checked,
      tools: els["cap-tools"].checked,
      vision: els["cap-vision"].checked,
    };
  }

  function applyFilters() {
    const state = filterState();
    let shown = 0;
    const total = els["model-rows"].children.length;
    for (const tr of els["model-rows"].children) {
      const rec = ROW_MAP.get(tr);
      if (!rec) continue;
      const ok = rowPasses(rec.norm, state);
      tr.hidden = !ok;
      if (ok) shown += 1;
    }
    els["count-shown"].textContent = shown;
    els["count-total"].textContent = total;
    els["empty-note"].hidden = shown !== 0;
    els["filter-status"].textContent = `${shown} of ${total} models shown`;
    syncSelectAll();
    return shown;
  }

  function resetFilters() {
    els.q.value = "";
    els.provider.value = "";
    els.output.value = "";
    for (const id of ["cap-free", "cap-reasoning", "cap-tools", "cap-vision"]) {
      els[id].checked = false;
    }
    applyFilters();
    els.q.focus();
  }

  /* ---------- sorting (sortable-table guide) --------------------------------------------- */

  const move = Object.hasOwn(Element.prototype, "moveBefore")
    ? (tbody, node) => tbody.moveBefore(node, null)
    : (tbody, node) => tbody.append(node);

  function runSort(th, desiredDirection) {
    const table = els["models-table"];
    const tbody = els["model-rows"];
    const direction = desiredDirection
      ?? (th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending");
    for (const header of table.tHead.rows[0].cells) header.removeAttribute("aria-sort");
    th.setAttribute("aria-sort", direction);

    const index = th.cellIndex;
    const type = th.dataset.type;
    const factor = direction === "ascending" ? 1 : -1;
    const value = (row) => row.cells[index].dataset.value ?? row.cells[index].textContent.trim();
    const ordered = [...tbody.rows].sort((a, b) => {
      if (type === "number") {
        const an = Number.isFinite(parseFloat(value(a))) ? parseFloat(value(a)) : -Infinity;
        const bn = Number.isFinite(parseFloat(value(b))) ? parseFloat(value(b)) : -Infinity;
        return factor * (an - bn);
      }
      return factor * collator.compare(value(a), value(b));
    });
    for (const row of ordered) move(tbody, row);

    const label = th.querySelector("button")?.textContent.trim() ?? th.textContent.trim();
    els["sort-status"].textContent =
      `Sorted by ${label}, ${direction === "ascending" ? "low to high" : "high to low"}, ${visibleRows().length} rows`;
  }

  /* ---------- clipboard ---------------------------------------------------------------------- */

  let lastCopyMessage = "";
  const timers = new WeakMap();
  let pointerAt = -1e9;
  document.addEventListener("pointerdown", () => { pointerAt = performance.now(); }, true);

  function legacyCopy(text) {
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    try { return document.execCommand("copy"); } finally { field.remove(); }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try { return legacyCopy(text); } catch { return false; }
    }
  }

  function reportCopy(button, ok) {
    const tip = button.parentElement?.querySelector(".tip");
    clearTimeout(timers.get(button));
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    let message = ok ? "Copied" : "Copy failed";
    if (message === lastCopyMessage) message += "\u00A0"; // VoiceOver repeat guard
    lastCopyMessage = message;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    if (tip) {
      tip.textContent = "";
      void button.offsetWidth; // restart the CSS animation
      requestAnimationFrame(() => { tip.textContent = ok ? "Copied" : "Copy failed"; });
      timers.set(button, setTimeout(() => {
        button.removeAttribute("data-copied");
        button.removeAttribute("data-failed");
        tip.textContent = "";
      }, 2000));
    }
  }

  function announceCopy(text) {
    let message = text;
    if (message === lastCopyMessage) message += "\u00A0";
    lastCopyMessage = message;
    els["copy-status"].textContent = message;
  }

  /* ----- serializers for the filtered set ----- */

  function csvEscape(v) {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  }

  function serialize(format) {
    const records = visibleRows().map((tr) => ROW_MAP.get(tr));
    if (format === "json") return JSON.stringify(records.map((r) => r.raw), null, 2);
    if (format === "ids") return records.map((r) => r.norm.id).join("\n");
    if (format === "csv") {
      const head = ["id", "name", "provider", "context_tokens", "in_per_m_usd", "out_per_m_usd",
        "cache_read_per_m_usd", "free", "thinking_levels", "tools", "vision"];
      const lines = [head.join(",")];
      for (const { norm } of records) {
        lines.push([
          norm.id, norm.name, norm.author, norm.ctx, norm.inPerM, norm.outPerM, norm.cacheRead,
          norm.free, norm.thinking.levels.join("/") || norm.thinking.kind, norm.tools, norm.vision,
        ].map(csvEscape).join(","));
      }
      return lines.join("\n");
    }
    if (format === "markdown") {
      const esc = (s) => String(s ?? "").replaceAll("|", "\\|");
      const lines = [
        "| Model | ID | In $/M | Out $/M | Context | Thinking |",
        "| --- | --- | --- | --- | --- | --- |",
      ];
      for (const { norm } of records) {
        const think = norm.thinking.levels.join(" / ")
          || (norm.thinking.kind === "toggle" ? "on/off" : "—");
        lines.push(`| ${esc(norm.name)} | \`${esc(norm.id)}\` | ${esc(formatPrice(norm.inPerM).text)} ` +
          `| ${esc(formatPrice(norm.outPerM).text)} | ${formatTokens(norm.ctx)} | ${esc(think)} |`);
      }
      return lines.join("\n");
    }
    return "";
  }

  /* ---------- copy menu (popover + focusgroup) ----------------------------------------------- */

  const menu = els["copy-menu"];
  const menuItems = [...menu.querySelectorAll(".menu-item")];
  let keyboardOpen = false;

  function menuIsOpen() {
    try { return menu.matches(":popover-open"); } catch { /* unsupported pseudo-class */ }
    try { return menu.classList.contains(":popover-open"); } catch { return false; }
  }

  function positionMenu() {
    if (CSS.supports("position-area", "block-end")) return;
    const t = els["copy-trigger"].getBoundingClientRect();
    const w = menu.offsetWidth || 240;
    const h = menu.offsetHeight || 180;
    menu.style.top = `${Math.max(4, Math.min(t.bottom + 6, innerHeight - h - 8))}px`;
    menu.style.left = `${Math.max(4, Math.min(t.right - w, innerWidth - w - 8))}px`;
  }

  function setMenuOpen(open) {
    els["copy-trigger"].setAttribute("aria-expanded", String(open));
    if (open) {
      positionMenu();
      if (keyboardOpen) menuItems[0]?.focus();
      keyboardOpen = false;
    }
  }

  function showMenu() {
    if (typeof menu.showPopover === "function") menu.showPopover({ source: els["copy-trigger"] });
    else menu.hidden = false;
    setMenuOpen(true);
  }

  function closeMenu({ fromPointer = false } = {}) {
    els["copy-trigger"].focus({ focusVisible: !fromPointer });
    if (typeof menu.hidePopover === "function" && menuIsOpen()) menu.hidePopover();
    else if (typeof menu.showPopover !== "function") menu.hidden = true;
    setMenuOpen(false);
  }

  menu.addEventListener("toggle", () => {
    setMenuOpen(menuIsOpen() || menu.hidden === false);
  });

  els["copy-trigger"].addEventListener("click", (e) => {
    if (e.detail === 0) keyboardOpen = true;
  });

  els["copy-trigger"].addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown") return;
    e.preventDefault();
    if (!menuIsOpen()) {
      keyboardOpen = true;
      if (!("CommandEvent" in window)) { showMenu(); return; }
      els["copy-trigger"].click();
    } else {
      menuItems[0]?.focus();
    }
  });

  // focusgroup fallback: roles + arrow keys for engines without native support.
  if (!("focusGroup" in HTMLElement.prototype)) {
    const group = menu.querySelector(".menu-list");
    group.setAttribute("role", "menu");
    menuItems.forEach((item) => item.setAttribute("role", "menuitem"));
    menu.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(event.key)) return;
      const items = menuItems.filter((item) => item.getAttribute("aria-disabled") !== "true");
      const current = items.indexOf(document.activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const fromPointer = performance.now() - pointerAt < 500;
        closeMenu({ fromPointer });
        return;
      }
      if (current < 0) return;
      const next = event.key === "Home" ? 0
        : event.key === "End" ? items.length - 1
          : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
      event.preventDefault();
      items[next].focus({ preventScroll: true });
    });
  }

  // Without the Popover API (and before the async polyfill lands), keep it
  // out of the flow until asked for.
  if (!Object.hasOwn(HTMLElement.prototype, "popover")) menu.hidden = true;

  /* ---------- command dispatcher (invokers + click fallback) ---------------------------------- */

  function doCopy(button, text) {
    if (!text) {
      reportCopy(button, false);
      if (button.classList.contains("menu-item")) {
        closeMenu({ fromPointer: performance.now() - pointerAt < 500 });
        setTimeout(() => announceCopy("Nothing to copy"), 550);
      }
      return;
    }
    copyText(text).then((ok) => {
      reportCopy(button, ok);
      if (button.classList.contains("menu-item")) {
        const count = visibleRows().length;
        const label = button.firstChild.textContent.trim().replace(/^Copy\s+/, "").toLowerCase();
        const fromPointer = performance.now() - pointerAt < 500;
        closeMenu({ fromPointer });
        const message = ok
          ? `Copied ${count} models as ${label}`
          : `Copy failed (${count} models)`;
        setTimeout(() => announceCopy(message), fromPointer ? 550 : 0);
      }
    });
  }

  function handleCommand(source, command) {
    if (command === "--sort") {
      runSort(source.closest("th"));
      return;
    }
    if (command === "--copy") {
      const target = document.getElementById(source.getAttribute("commandfor") ?? "");
      if (target) doCopy(source, target.innerText.trim());
      return;
    }
    if (command === "--copy-json") {
      doCopy(source, JSON.stringify(currentModel?.raw ?? {}, null, 2));
      return;
    }
    if (command === "--copy-filtered") {
      doCopy(source, serialize(source.dataset.format));
    }
  }

  // command events do not bubble → one capturing listener on the document.
  document.addEventListener("command", (event) => {
    handleCommand(event.source, event.command);
  }, true);

  // Fallback for engines without invoker commands: mirror the same semantics
  // through click, including the menu trigger's toggle-popover.
  if (!("CommandEvent" in window)) {
    document.addEventListener("click", (event) => {
      const button = event.target.closest("button[command]");
      if (!button) return;
      const command = button.getAttribute("command");
      event.preventDefault();
      if (command === "toggle-popover") {
        if (menuIsOpen() || menu.hidden === false) closeMenu({ fromPointer: event.detail > 0 });
        else showMenu();
        return;
      }
      handleCommand(button, command);
    });
  }

  /* ---------- details dialog ------------------------------------------------------------------- */

  const dialog = els["model-dialog"];
  let currentModel = null;

  function fillDialog(tr) {
    const rec = ROW_MAP.get(tr);
    if (!rec) return;
    currentModel = rec;
    const { norm, raw } = rec;
    const p = (v) => formatPrice(v).text;

    els["dlg-title"].textContent = norm.name;
    els["dlg-slug"].textContent = norm.id;
    els["dlg-description"].textContent = plainDescription(norm.desc) || "No description provided.";
    els["dlg-ctx"].textContent = formatTokens(norm.ctx);
    els["dlg-maxout"].textContent = formatTokens(norm.maxOut);
    els["dlg-tokenizer"].textContent = norm.tokenizer;
    els["dlg-modality"].textContent = fullModality(norm.modality) || "—";
    els["dlg-price-in"].textContent = `${p(norm.inPerM)} / 1M tokens in`;
    els["dlg-price-out"].textContent = `${p(norm.outPerM)} / 1M tokens out`;
    els["dlg-price-cache"].textContent = norm.cacheRead !== null
      ? `${p(norm.cacheRead)} / 1M cached` : "—";

    const extras = [];
    const usd = (v) => formatUsd(v).text;
    if (norm.image !== null && norm.image > 0) extras.push(`image ${usd(norm.image)}/img`);
    if (norm.webSearch !== null && norm.webSearch > 0) extras.push(`web search ${usd(norm.webSearch)}/search`);
    if (norm.reasoningPrice !== null && norm.reasoningPrice > 0) extras.push(`reasoning ${p(norm.reasoningPrice)}/1M`);
    if (norm.perReq !== null && norm.perReq > 0) extras.push(`${usd(norm.perReq)}/request`);
    els["dlg-price-extra"].textContent = extras.length ? extras.join(" · ") : "—";

    const thinkText = norm.thinking.levels.join(" · ")
      || (norm.thinking.kind === "toggle" ? "on/off switch"
        : norm.thinking.kind === "default" ? "standard (no levels)" : "—");
    els["dlg-think"].textContent = thinkText;
    els["dlg-created"].textContent = formatDate(norm.created);
    els["dlg-expiry"].textContent = norm.expires ? formatDate(norm.expires) : "—";
    els["dlg-moderated"].textContent =
      `${norm.moderated ? "yes" : "no"}${norm.mayTrain ? " · upstream may log prompts for training" : ""}`;

    const chip = (text) => el("li", {}, [el("span", { class: "chip", text })]);
    els["dlg-providers"].replaceChildren(...(norm.providers.length
      ? norm.providers.map(chip)
      : [el("li", { text: "—" })]));
    els["dlg-params"].replaceChildren(...norm.params.map(chip));

    const routing = [];
    if (norm.aliasTarget) routing.push(`alias of ${norm.aliasTarget}`);
    for (const routed of norm.routing) routing.push(`routes to ${routed}`);
    els["dlg-routing-section"].hidden = routing.length === 0;
    els["dlg-routing"].replaceChildren(...routing.map(chip));
  }

  els["model-rows"].addEventListener("click", (event) => {
    const info = event.target.closest(".info-btn");
    if (!info) return;
    fillDialog(info.closest("tr"));
    dialog.showModal();
  });

  /* ---------- model comparison ----------------------------------------------------------- */

  let lastCompareMessage = "";

  function announceCompare(text) {
    let message = text;
    if (message === lastCompareMessage) message += "\u00A0";
    lastCompareMessage = message;
    els["compare-status"].textContent = message;
  }

  function thinkingLabel(m) {
    const t = m.thinking;
    if (t.kind === "effort") return t.levels.join(" · ") || "standard";
    if (t.kind === "toggle") return "on/off";
    if (t.kind === "default") return "standard";
    return "—";
  }

  function thinkingRank(m) {
    const t = m.thinking;
    if (t.kind === "none") return null;
    if (t.kind === "effort") return t.levels.length || 1;
    return 1;
  }

  function priceUnit(v, unit) {
    const f = formatPrice(v);
    if (f.text === "var") return { text: "var", cls: f.cls };
    return { text: `${f.text} ${unit}`, cls: f.cls };
  }

  function unitPrice(v, unit) {
    const f = formatUsd(v);
    return { text: `${f.text} ${unit}`, cls: f.cls };
  }

  function optionalPrice(v, unit) {
    if (v === null || v === undefined || v <= 0) return { text: "—", cls: "price-null" };
    return unitPrice(v, unit);
  }

  const positive = (v) => (v !== null && v !== undefined && v > 0 ? v : null);
  const yesNo = (ok) => ({ text: ok ? "Yes" : "No", cls: ok ? "cmp-yes" : "cmp-no" });

  // Each scored row declares a numeric `value` and whether higher or lower wins.
  // Rows without `value` (or with `scored: false`) are informational only.
  const COMPARE_ROWS = [
    {
      key: "ctx", label: "Context window", hint: "Higher is better", better: "high",
      value: (m) => m.ctx,
      cell: (m) => ({ text: formatTokens(m.ctx), cls: m.ctx > 0 ? "" : "price-null" }),
    },
    {
      key: "maxOut", label: "Max output", hint: "Higher is better", better: "high",
      value: (m) => m.maxOut,
      cell: (m) => ({ text: formatTokens(m.maxOut), cls: m.maxOut > 0 ? "" : "price-null" }),
    },
    {
      key: "in", label: "Input price", hint: "Lower is better · per 1M tokens", better: "low",
      value: (m) => m.inPerM,
      cell: (m) => priceUnit(m.inPerM, "/ 1M"),
    },
    {
      key: "out", label: "Output price", hint: "Lower is better · per 1M tokens", better: "low",
      value: (m) => m.outPerM,
      cell: (m) => priceUnit(m.outPerM, "/ 1M"),
    },
    {
      key: "cache", label: "Cached input price", hint: "Lower is better · per 1M tokens", better: "low",
      when: (chosen) => chosen.some((m) => m.cacheRead !== null),
      value: (m) => m.cacheRead,
      cell: (m) => (m.cacheRead === null ? { text: "—", cls: "price-null" } : priceUnit(m.cacheRead, "/ 1M")),
    },
    {
      key: "thinking", label: "Thinking / reasoning", hint: "More levels is better", better: "high",
      value: (m) => thinkingRank(m),
      cell: (m) => ({ text: thinkingLabel(m), cls: m.thinking.kind === "none" ? "price-null" : "" }),
    },
    {
      key: "tools", label: "Tool calls", hint: "Supported is better", better: "high",
      value: (m) => (m.tools ? 1 : null),
      cell: (m) => yesNo(m.tools),
    },
    {
      key: "vision", label: "Vision (image input)", hint: "Supported is better", better: "high",
      value: (m) => (m.vision ? 1 : null),
      cell: (m) => yesNo(m.vision),
    },
    {
      key: "modality", label: "Modality", hint: "Input → output", scored: false,
      cell: (m) => ({ text: fullModality(m.modality) || "—", cls: m.modality ? "" : "price-null" }),
    },
    {
      key: "image", label: "Image price", hint: "Lower is better · per input image", better: "low",
      when: (chosen) => chosen.some((m) => positive(m.image) !== null),
      value: (m) => positive(m.image),
      cell: (m) => optionalPrice(m.image, "/ img"),
    },
    {
      key: "webSearch", label: "Web search price", hint: "Lower is better · per web search", better: "low",
      when: (chosen) => chosen.some((m) => positive(m.webSearch) !== null),
      value: (m) => positive(m.webSearch),
      cell: (m) => optionalPrice(m.webSearch, "/ search"),
    },
    {
      key: "reasoningPrice", label: "Reasoning price", hint: "Lower is better · per 1M tokens", better: "low",
      when: (chosen) => chosen.some((m) => positive(m.reasoningPrice) !== null),
      value: (m) => positive(m.reasoningPrice),
      cell: (m) => optionalPrice(m.reasoningPrice, "/ 1M"),
    },
    {
      key: "perReq", label: "Per-request price", hint: "Lower is better · per request", better: "low",
      when: (chosen) => chosen.some((m) => positive(m.perReq) !== null),
      value: (m) => positive(m.perReq),
      cell: (m) => optionalPrice(m.perReq, "/ request"),
    },
  ];

  function selectedModels() {
    const byId = new Map(models.map((m) => [m.id, m]));
    const chosen = [];
    for (const id of selectedIds) {
      const m = byId.get(id);
      if (m) chosen.push(m);
    }
    return chosen;
  }

  function syncRowChecks() {
    for (const tr of els["model-rows"].children) {
      const rec = ROW_MAP.get(tr);
      if (!rec) continue;
      const box = tr.querySelector(".compare-check");
      if (box) box.checked = selectedIds.has(rec.norm.id);
    }
  }

  function syncSelectAll() {
    const box = els["select-visible"];
    const visible = visibleRows().map((tr) => ROW_MAP.get(tr)?.norm.id).filter(Boolean);
    const picked = visible.filter((id) => selectedIds.has(id)).length;
    box.disabled = visible.length === 0;
    box.checked = visible.length > 0 && picked === visible.length;
    box.indeterminate = picked > 0 && picked < visible.length;
  }

  function syncCompareUI({ announce = false } = {}) {
    const n = selectedIds.size;
    els["compare-count"].textContent = String(n);
    const btn = els["compare-btn"];
    btn.disabled = n < 2;
    btn.setAttribute("aria-label", n < 2
      ? `Compare selected models (${n} selected; select at least 2)`
      : `Compare ${n} selected models`);
    btn.title = n < 2 ? "Select at least 2 models to compare" : `Compare ${n} selected models`;
    els["clear-selection"].hidden = n === 0;
    syncSelectAll();
    if (announce) {
      announceCompare(n === 0
        ? "Comparison selection cleared"
        : n === 1
          ? "1 model selected — select at least one more to compare"
          : `${n} models selected for comparison`);
    }
  }

  function renderCompare(chosen) {
    els["compare-sub"].textContent = `${chosen.length} models · best value per row highlighted`;
    els["compare-caption"].textContent =
      `Side-by-side comparison of ${chosen.length} models: ${chosen.map((m) => m.name).join(", ")}`;

    const headRow = el("tr", {}, [
      el("th", { scope: "col", class: "cmp-corner", text: "Attribute" }),
    ]);
    for (const m of chosen) {
      const remove = el("button", {
        type: "button",
        class: "cmp-remove",
        "aria-label": `Remove ${m.name} from comparison`,
        text: "Remove",
      });
      remove.dataset.removeId = m.id;
      headRow.append(el("th", { scope: "col", class: "cmp-model" }, [
        el("div", { class: "cmp-head-card" }, [
          el("span", { class: "model-name", text: m.name }),
          el("code", { class: "cmp-id", text: m.id }),
          el("span", { class: "cell-provider", text: m.author }),
          remove,
        ]),
      ]));
    }
    els["compare-head"].replaceChildren(headRow);

    const frag = document.createDocumentFragment();
    for (const row of COMPARE_ROWS) {
      if (row.when && !row.when(chosen)) continue;
      const tr = el("tr", {}, [
        el("th", { scope: "row", class: "cmp-attr" }, [
          el("span", { class: "cmp-attr-name", text: row.label }),
          ...(row.hint ? [el("span", { class: "cmp-dir", text: row.hint })] : []),
        ]),
      ]);

      let winners = new Set();
      if (row.scored !== false) {
        const vals = chosen
          .map((m) => ({ id: m.id, v: row.value(m) }))
          .filter((x) => x.v !== null && x.v !== undefined);
        if (vals.length) {
          const best = row.better === "high"
            ? Math.max(...vals.map((x) => x.v))
            : Math.min(...vals.map((x) => x.v));
          winners = new Set(vals.filter((x) => x.v === best).map((x) => x.id));
          // All selected models share the same value: no single winner to flag.
          if (winners.size === chosen.length) winners.clear();
        }
      }

      for (const m of chosen) {
        const c = row.cell(m);
        const isBest = winners.has(m.id);
        const td = el("td", { class: `cmp-val ${c.cls ?? ""}${isBest ? " is-best" : ""}`.trim() });
        td.append(el("span", { class: "cmp-val-text", text: c.text }));
        if (isBest) {
          td.append(el("span", {
            class: "best-flag",
            text: winners.size > 1 ? "Best (tie)" : "Best",
          }));
        }
        tr.append(td);
      }
      frag.append(tr);
    }
    els["compare-rows"].replaceChildren(frag);
    els["compare-wrap"].scrollTop = 0;
    els["compare-wrap"].scrollLeft = 0;
  }

  function openCompare() {
    const chosen = selectedModels();
    if (chosen.length < 2) return;
    renderCompare(chosen);
    els["compare-dialog"].showModal();
  }

  function closeCompare() {
    const d = els["compare-dialog"];
    if (typeof d.close === "function" && d.open) d.close();
    else d.removeAttribute("open");
  }

  function clearSelection({ focusCatalog = false } = {}) {
    selectedIds.clear();
    syncRowChecks();
    syncCompareUI({ announce: true });
    if (focusCatalog) els["table-wrap"].focus();
  }

  els["model-rows"].addEventListener("change", (event) => {
    const box = event.target.closest(".compare-check");
    if (!box) return;
    const tr = box.closest("tr");
    const rec = ROW_MAP.get(tr);
    if (!rec) return;
    if (box.checked) selectedIds.add(rec.norm.id);
    else selectedIds.delete(rec.norm.id);
    syncCompareUI({ announce: true });
  });

  els["select-visible"].addEventListener("change", () => {
    const ids = visibleRows().map((tr) => ROW_MAP.get(tr)?.norm.id).filter(Boolean);
    if (els["select-visible"].checked) ids.forEach((id) => selectedIds.add(id));
    else ids.forEach((id) => selectedIds.delete(id));
    syncRowChecks();
    syncCompareUI({ announce: true });
  });

  els["compare-btn"].addEventListener("click", openCompare);

  els["clear-selection"].addEventListener("click", () => {
    clearSelection({ focusCatalog: true });
  });

  els["compare-clear"].addEventListener("click", () => {
    selectedIds.clear();
    syncRowChecks();
    syncCompareUI({ announce: true });
    closeCompare();
    els["table-wrap"].focus();
  });

  els["compare-table"].addEventListener("click", (event) => {
    const btn = event.target.closest(".cmp-remove");
    if (!btn) return;
    const id = btn.dataset.removeId;
    if (!id || !selectedIds.has(id)) return;
    selectedIds.delete(id);
    syncRowChecks();
    syncCompareUI();
    const chosen = selectedModels();
    if (chosen.length >= 2) {
      renderCompare(chosen);
      const next = els["compare-head"].querySelector(".cmp-remove");
      (next ?? els["compare-dialog"].querySelector("button")).focus();
    } else {
      closeCompare();
      announceCompare("Comparison closed — select at least 2 models to compare");
      els["table-wrap"].focus();
    }
  });

  /* ---------- theme toggle (two-state, system-aware) ------------------------------------------- */

  const themeMeta = document.querySelector('meta[name="color-scheme"]');
  const systemDark = matchMedia("(prefers-color-scheme: dark)");

  function storedScheme() {
    try {
      const s = localStorage.getItem("kilo-color-scheme");
      return s === "light" || s === "dark" ? s : null;
    } catch { return null; }
  }

  function resolvedScheme() {
    return storedScheme() ?? (systemDark.matches ? "dark" : "light");
  }

  function paintTheme() {
    const resolved = resolvedScheme();
    els["theme-toggle"].dataset.scheme = resolved;
    els["theme-toggle"].setAttribute("aria-label",
      resolved === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }

  els["theme-toggle"].addEventListener("click", () => {
    const target = resolvedScheme() === "dark" ? "light" : "dark";
    const systemNow = systemDark.matches ? "dark" : "light";
    try {
      if (target === systemNow) localStorage.removeItem("kilo-color-scheme");
      else localStorage.setItem("kilo-color-scheme", target);
    } catch { /* storage unavailable */ }
    themeMeta.content = target;
    paintTheme();
  });

  addEventListener("storage", paintTheme);
  systemDark.addEventListener("change", paintTheme);
  paintTheme();

  /* ---------- refresh ------------------------------------------------------------------------------ */

  function stampTime(epochSeconds) {
    if (!epochSeconds) {
      els["fetched-at"].textContent = "—";
      els["fetched-at"].removeAttribute("datetime");
      return;
    }
    const d = new Date(epochSeconds * 1000);
    els["fetched-at"].textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    els["fetched-at"].setAttribute("datetime", d.toISOString());
  }

  function present(payload) {
    rawModels = Array.isArray(payload.models) ? payload.models : [];
    rebuildRows();
    populateProviders();
    setStats();
    stampTime(payload.fetched_at);
    els["stale-note"].hidden = !payload.stale;
    if (!rawModels.length && payload.error) {
      els["error-panel"].hidden = false;
      els["error-message"].textContent = payload.error;
      els["gateway-state"].textContent = "unreachable";
    } else {
      els["error-panel"].hidden = true;
      els["gateway-state"].textContent = payload.stale ? "cached" : "online";
    }
    applyFilters();
    // Re-apply any active sort to the freshly built rows.
    const active = document.querySelector("#models-table thead th[aria-sort]");
    if (active) runSort(active, active.getAttribute("aria-sort"));
    syncCompareUI();
  }

  async function refresh() {
    const btn = els["refresh-btn"];
    if (btn.getAttribute("aria-disabled") === "true") return;
    btn.setAttribute("aria-disabled", "true");
    btn.dataset.busy = "true";
    try {
      const res = await fetch("api/models/?refresh=1", { headers: { Accept: "application/json" } });
      present(await res.json());
      announceCopy(`Catalog refreshed: ${rawModels.length} models`);
    } catch {
      els["stale-note"].hidden = false;
      announceCopy("Refresh failed");
    } finally {
      btn.removeAttribute("aria-disabled");
      btn.dataset.busy = "false";
    }
  }

  els["refresh-btn"].addEventListener("click", refresh);
  els["retry-btn"].addEventListener("click", refresh);

  /* ---------- wiring --------------------------------------------------------------------------------- */

  els.q.addEventListener("input", () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(applyFilters, 120);
  });

  els.q.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.q.value) {
      els.q.value = "";
      clearTimeout(filterTimer);
      applyFilters();
    }
  });

  document.addEventListener("keydown", (e) => {
    const active = document.activeElement;
    const inField = active && (/^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)
      || active.isContentEditable);
    if (e.key === "/" && !inField && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      els.q.focus();
    }
  });

  for (const id of ["provider", "output", "cap-free", "cap-reasoning", "cap-tools", "cap-vision"]) {
    els[id].addEventListener("change", applyFilters);
  }
  els["reset-filters"].addEventListener("click", resetFilters);
  els["clear-hint"].addEventListener("click", resetFilters);

  /* ---------- boot ------------------------------------------------------------------------------------- */

  let payload;
  try {
    payload = JSON.parse(els["gateway-data"].textContent);
  } catch {
    payload = { models: [], fetched_at: null, error: "Embedded catalog data failed to parse." };
  }
  present(payload);
})();
