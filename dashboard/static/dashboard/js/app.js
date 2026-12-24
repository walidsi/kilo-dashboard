/* Kilo Gateway Model Explorer — vanilla JS.
   Modules: store(persistence+URL) · api · filters/sort · renderers · drawer ·
   compare · export/copy · toasts · events. No framework, no build step. */
(function () {
  "use strict";
  var STORE_KEY = "kilo-dash-v1";
  var PAGE = 48;
  var COMPARE_MAX = 4;
  var CAPS = ["reasoning", "vision", "tools", "streaming"];
  var CAP_LABEL = { reasoning: "Thinking", vision: "Vision", tools: "Tools", streaming: "Streaming", structuredOutputs: "JSON mode", audio: "Audio" };

  function $(s, r) { return (r || document).querySelector(s); }
  function $all(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function icon(name, cls) { return '<svg class="ic ' + (cls || "") + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  function fmtMoney(v) {
    if (v == null || isNaN(v) || v < 0) return "—";
    if (v === 0) return "$0";
    return "$" + (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toFixed(v >= 0.1 ? 2 : 3));
  }
  // Live gateway marks auto-routed models with variable ("-1" sentinel) pricing.
  function fmtPrice(m, key) {
    if (m.pricing && m.pricing.variable) return "Variable";
    return fmtMoney(m.pricing ? m.pricing[key] : null);
  }
  function fmtTokens(n) {
    if (n == null || isNaN(n)) return "—";
    if (n >= 1000000) return (Math.round((n / 1000000) * 10) / 10).toString().replace(/\.0$/, "") + "M";
    if (n >= 1000) return Math.round(n / 1000) + "K";
    return String(n);
  }
  function initials(provider) {
    return esc((provider || "?").replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "?");
  }
  var AVATAR_COLORS = ["#4f46e5", "#0e7490", "#15803d", "#b45309", "#be185d", "#0369a1", "#6d28d9", "#c2410c"];
  function avatarColor(provider) {
    var h = 0, s = String(provider || "");
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }
  function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }

  /* ---------------- State store ---------------- */
  var state = {
    query: "", providers: [], caps: { reasoning: false, vision: false, tools: false, streaming: false },
    pricing: "all", context: 0, sort: "recommended", view: "cards", onlyFav: false,
    favorites: [], notes: {}, compare: [], theme: null,
  };
  var app = { models: [], meta: null, filtered: [], visible: PAGE, detailId: null, loading: true };

  function loadStored() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      ["query", "providers", "caps", "pricing", "context", "sort", "view", "onlyFav", "favorites", "notes", "compare", "theme"].forEach(function (k) {
        if (raw[k] !== undefined) state[k] = raw[k];
      });
    } catch (e) { /* corrupted storage -> defaults */ }
    // URL params win over stored filters (shareable views).
    var p = new URLSearchParams(location.search);
    if (p.has("q")) state.query = p.get("q") || "";
    if (p.has("provider")) state.providers = (p.get("provider") || "").split(",").filter(Boolean);
    if (p.has("pricing")) state.pricing = p.get("pricing");
    if (p.has("context")) state.context = parseInt(p.get("context"), 10) || 0;
    if (p.has("sort")) state.sort = p.get("sort");
    if (p.has("view")) state.view = p.get("view") === "table" ? "table" : "cards";
    if (p.has("fav")) state.onlyFav = p.get("fav") === "1";
    if (p.has("cap")) (p.get("cap") || "").split(",").forEach(function (c) { if (CAPS.indexOf(c) >= 0) state.caps[c] = true; });
  }
  var saveStored = debounce(function () {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  }, 120);
  var syncUrl = debounce(function () {
    var p = new URLSearchParams();
    if (state.query) p.set("q", state.query);
    if (state.providers.length) p.set("provider", state.providers.join(","));
    var caps = CAPS.filter(function (c) { return state.caps[c]; });
    if (caps.length) p.set("cap", caps.join(","));
    if (state.pricing !== "all") p.set("pricing", state.pricing);
    if (state.context) p.set("context", String(state.context));
    if (state.sort !== "recommended") p.set("sort", state.sort);
    if (state.view !== "cards") p.set("view", state.view);
    if (state.onlyFav) p.set("fav", "1");
    var qs = p.toString();
    history.replaceState(null, "", qs ? "?" + qs : location.pathname);
  }, 200);
  function persist() { saveStored(); syncUrl(); }

  /* ---------------- Filtering / sorting ---------------- */
  function haystack(m) {
    return [m.id, m.name, m.provider, m.description, (m.tags || []).join(" "), (m.aliases || []).join(" ")]
      .join(" ").toLowerCase();
  }
  function applyFilters() {
    var q = state.query.trim().toLowerCase();
    var favs = state.favorites;
    var out = app.models.filter(function (m) {
      if (q && haystack(m).indexOf(q) === -1) return false;
      if (state.providers.length && state.providers.indexOf(m.provider) === -1) return false;
      for (var i = 0; i < CAPS.length; i++) if (state.caps[CAPS[i]] && !m.capabilities[CAPS[i]]) return false;
      if (state.pricing === "free" && !m.isFree) return false;
      if (state.pricing === "paid" && m.isFree) return false;
      if (state.context && !(m.contextLength >= state.context)) return false;
      if (state.onlyFav && favs.indexOf(m.id) === -1) return false;
      return true;
    });
    var byPrice = function (a, b, key) {
      var av = a.pricing[key], bv = b.pricing[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1; if (bv == null) return -1;
      return av - bv;
    };
    var cmp = {
      "name-asc": function (a, b) { return a.name.localeCompare(b.name); },
      "name-desc": function (a, b) { return b.name.localeCompare(a.name); },
      "price-asc": function (a, b) { return byPrice(a, b, "inputPer1M"); },
      "price-desc": function (a, b) { return byPrice(b, a, "inputPer1M"); },
      "output-asc": function (a, b) { return byPrice(a, b, "outputPer1M"); },
      "context-desc": function (a, b) { return (b.contextLength || 0) - (a.contextLength || 0); },
      "provider-asc": function (a, b) { return a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name); },
    }[state.sort];
    if (cmp) out.sort(cmp);
    else { // recommended: favourites first, then upstream order
      var order = {}; app.models.forEach(function (m, i) { order[m.id] = i; });
      out.sort(function (a, b) {
        var fa = favs.indexOf(a.id) >= 0 ? 0 : 1, fb = favs.indexOf(b.id) >= 0 ? 0 : 1;
        return fa - fb || order[a.id] - order[b.id];
      });
    }
    app.filtered = out;
  }
  function byId(id) {
    for (var i = 0; i < app.models.length; i++) if (app.models[i].id === id) return app.models[i];
    return null;
  }

  /* ---------------- Clipboard / downloads / toasts ---------------- */
  function copyText(text, label) {
    function done() { toast((label || "Copied") + " to clipboard", "check"); }
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { toast("Copy failed — select the text manually", "alert"); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
  }
  function download(name, content, type) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type: type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
    toast("Downloaded " + name, "download");
  }
  function toast(message, ic, action) {
    var wrap = $("#toasts");
    var el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = icon(ic || "check") + "<span>" + esc(message) + "</span>";
    if (action) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = action.label;
      b.addEventListener("click", function () { action.fn(); dismiss(); });
      el.appendChild(b);
    }
    wrap.appendChild(el);
    var timer = setTimeout(dismiss, action ? 6000 : 2600);
    function dismiss() { clearTimeout(timer); if (el.parentNode) el.remove(); }
  }

  /* ---------------- Snippets & exports ---------------- */
  function curlSnippet(m) {
    return "# Kilo gateway — adjust base URL / auth to your deployment\n" +
      "curl https://ai-gateway.kilo.ai/api/v1/chat/completions \\\n" +
      '  -H "Content-Type: application/json" \\\n' +
      '  -H "Authorization: Bearer $KILO_API_KEY" \\\n' +
      "  -d '{\n" +
      '    "model": "' + m.id + '",\n' +
      '    "messages": [{"role": "user", "content": "Hello"}]\n' +
      "  }'";
  }
  function pythonSnippet(m) {
    return 'import os, requests\n\n' +
      'resp = requests.post(\n' +
      '    "https://ai-gateway.kilo.ai/api/v1/chat/completions",\n' +
      '    headers={"Authorization": f"Bearer {os.environ[\'KILO_API_KEY\']}"},\n' +
      '    json={\n        "model": "' + m.id + '",\n' +
      '        "messages": [{"role": "user", "content": "Hello"}],\n    },\n    timeout=60,\n)\nresp.raise_for_status()\nprint(resp.json())';
  }
  function pricingLabel(m) {
    var p = m.pricing || {};
    if (p.inputPer1M == null && p.outputPer1M == null) {
      return (p.display || []).map(function (d) { return d.label + ": " + d.value; }).join("; ") || "—";
    }
    if (p.variable) return "Variable (auto-routed)";
    return fmtMoney(p.inputPer1M) + " in / " + fmtMoney(p.outputPer1M) + " out";
  }
  function exportCsv(rows) {
    var head = ["id", "name", "provider", "input_per_1m_usd", "output_per_1m_usd", "context_length", "max_output_tokens", "thinking_supported", "thinking_levels", "vision", "tools", "free", "tags"];
    var q = function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; };
    var lines = [head.join(",")];
    rows.forEach(function (m) {
      lines.push([m.id, m.name, m.provider, m.pricing.inputPer1M, m.pricing.outputPer1M, m.contextLength,
        m.maxOutputTokens, m.thinking.supported, (m.thinking.levels || []).join("|"),
        m.capabilities.vision, m.capabilities.tools, m.isFree, (m.tags || []).join("|")].map(q).join(","));
    });
    download("kilo-models.csv", lines.join("\n"), "text/csv");
  }
  function exportMd(rows) {
    var lines = ["| Model | Provider | Input /1M | Output /1M | Context | Thinking |", "|---|---|---|---|---|---|"];
    rows.forEach(function (m) {
      lines.push("| `" + m.id + "` | " + m.provider + " | " + fmtPrice(m, "inputPer1M") +
        " | " + fmtPrice(m, "outputPer1M") + " | " + fmtTokens(m.contextLength) +
        " | " + (m.thinking.supported ? (m.thinking.levels.join(", ") || "yes") : "—") + " |");
    });
    lines.push("", "_Exported from Kilo Gateway Model Explorer (" + rows.length + " models)._");
    download("kilo-models.md", lines.join("\n"), "text/markdown");
    copyText(lines.join("\n"), "Markdown table");
  }

  /* ---------------- Renderers ---------------- */
  function capTags(m) {
    var tags = [];
    if (m.isFree) tags.push('<span class="tag tag-free">Free</span>');
    if (m.capabilities.reasoning) tags.push('<span class="tag tag-think">' + icon("brain") + "Thinking" +
      (m.thinking.levels.length ? ": " + esc(m.thinking.levels.join(" · ")) : "") + "</span>");
    if (m.capabilities.vision) tags.push('<span class="tag">' + icon("eye") + "Vision</span>");
    if (m.capabilities.tools) tags.push('<span class="tag">' + icon("wrench") + "Tools</span>");
    if (m.expiresOn) tags.push('<span class="tag tag-warn">Retires ' + esc(m.expiresOn) + "</span>");
    if (m.mayTrainOnYourPrompts) tags.push('<span class="tag tag-warn">May train on prompts</span>');
    (m.tags || []).slice(0, 3).forEach(function (t) { tags.push('<span class="tag">' + esc(t) + "</span>"); });
    return tags.join("");
  }
  function renderStats() {
    var ms = app.models;
    var providers = {};
    ms.forEach(function (m) { providers[m.provider] = 1; });
    var stats = [
      { label: "Models", icon: "layers", value: ms.length, active: false, action: "reset" },
      { label: "Providers", icon: "grid", value: Object.keys(providers).length, active: state.providers.length > 0, action: "providers" },
      { label: "Free", icon: "coins", value: ms.filter(function (m) { return m.isFree; }).length, active: state.pricing === "free", action: "free" },
      { label: "Thinking", icon: "brain", value: ms.filter(function (m) { return m.capabilities.reasoning; }).length, active: !!state.caps.reasoning, action: "cap:reasoning" },
      { label: "Vision", icon: "eye", value: ms.filter(function (m) { return m.capabilities.vision; }).length, active: !!state.caps.vision, action: "cap:vision" },
      { label: "Tool calling", icon: "wrench", value: ms.filter(function (m) { return m.capabilities.tools; }).length, active: !!state.caps.tools, action: "cap:tools" },
    ];
    $("#stats").innerHTML = stats.map(function (s) {
      return '<button type="button" class="stat' + (s.active ? " is-active" : "") + '" data-stat="' + s.action + '">' +
        '<span class="stat-num">' + s.value + '</span><span class="stat-label">' + icon(s.icon) + esc(s.label) + "</span></button>";
    }).join("");
  }
  function renderProviderMenu() {
    var counts = {};
    app.models.forEach(function (m) { counts[m.provider] = (counts[m.provider] || 0) + 1; });
    var names = Object.keys(counts).sort();
    $("#providerMenu").innerHTML =
      '<label><input type="checkbox" data-provider-all ' + (state.providers.length ? "" : "checked") + "> All providers</label>" +
      names.map(function (n) {
        return '<label><input type="checkbox" value="' + esc(n) + '" data-provider="' + esc(n) + '"' +
          (state.providers.indexOf(n) >= 0 ? " checked" : "") + "> <span style='flex:1'>" + esc(n) +
          '</span><span class="muted small">' + counts[n] + "</span></label>";
      }).join("");
    $("#providerBtnLabel").textContent = state.providers.length === 0 ? "All providers"
      : state.providers.length === 1 ? state.providers[0] : state.providers.length + " providers";
  }
  function renderActiveChips() {
    var chips = [];
    function chip(label, action) { chips.push({ label: label, action: action }); }
    if (state.query.trim()) chip('“' + state.query.trim().slice(0, 28) + '”', "clear-q");
    state.providers.forEach(function (p) { chip(p, "rm-provider:" + p); });
    CAPS.forEach(function (c) { if (state.caps[c]) chip(CAP_LABEL[c], "rm-cap:" + c); });
    if (state.pricing !== "all") chip(state.pricing === "free" ? "Free only" : "Paid only", "pricing-all");
    if (state.context) chip(fmtTokens(state.context) + "+ context", "context-0");
    if (state.onlyFav) chip("Favourites", "fav-off");
    var box = $("#activeChips");
    if (!chips.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }
    box.classList.remove("hidden");
    box.innerHTML = '<span>Active:</span>' + chips.map(function (c) {
      return '<span class="af-chip">' + esc(c.label) +
        '<button type="button" data-remove="' + esc(c.action) + '" aria-label="Remove filter ' + esc(c.label) + '">' + icon("x") + "</button></span>";
    }).join("") + '<button type="button" class="btn btn-ghost btn-small" data-remove="reset">Clear all</button>';
  }
  function cardHtml(m) {
    var fav = state.favorites.indexOf(m.id) >= 0;
    var inCompare = state.compare.indexOf(m.id) >= 0;
    var note = state.notes[m.id];
    return '<article class="card' + (inCompare ? " is-compare" : "") + '" data-card="' + esc(m.id) + '">' +
      '<div class="card-top">' +
        '<span class="avatar" style="background:' + avatarColor(m.provider) + '" aria-hidden="true">' + initials(m.provider) + "</span>" +
        '<div class="card-title"><span class="card-provider">' + esc(m.provider) + "</span><h3>" + esc(m.name) + "</h3></div>" +
        '<button type="button" class="icon-btn' + (fav ? " is-fav" : "") + '" data-action="fav" data-id="' + esc(m.id) + '" aria-pressed="' + fav + '" aria-label="' + (fav ? "Unfavourite" : "Favourite") + ' ' + esc(m.name) + '">' + icon("star") + "</button>" +
      "</div>" +
      '<div class="id-row"><code title="' + esc(m.id) + '">' + esc(m.id) + "</code>" +
        '<button type="button" class="icon-btn" data-action="copy-id" data-id="' + esc(m.id) + '" aria-label="Copy model id">' + icon("copy") + "</button></div>" +
      (m.description ? '<p class="card-desc">' + esc(m.description) + "</p>" : '<p class="card-desc is-empty">No description provided</p>') +
      '<div class="tag-row">' + (capTags(m) || '<span class="tag">Text only</span>') + "</div>" +
      '<div class="price-grid">' +
        '<div class="price-cell"><span class="k">Input /1M</span><span class="v">' + fmtPrice(m, "inputPer1M") + '</span>' + (m.pricing.variable ? "" : ' <span class="u">USD</span>') + "</div>" +
        '<div class="price-cell"><span class="k">Output /1M</span><span class="v">' + fmtPrice(m, "outputPer1M") + '</span>' + (m.pricing.variable ? "" : ' <span class="u">USD</span>') + "</div>" +
        '<div class="price-cell"><span class="k">Context</span><span class="v">' + fmtTokens(m.contextLength) + "</span>" +
          (m.maxOutputTokens ? ' <span class="u">· out ' + fmtTokens(m.maxOutputTokens) + "</span>" : "") + "</div>" +
      "</div>" +
      (note ? '<p class="small muted"><strong>Note:</strong> ' + esc(note) + "</p>" : "") +
      '<div class="card-foot">' +
        '<label class="compare-check"><input type="checkbox" data-action="compare" data-id="' + esc(m.id) + '"' + (inCompare ? " checked" : "") + "> Compare</label>" +
        '<span class="spacer"></span>' +
        '<button type="button" class="btn btn-small" data-action="copy-id" data-id="' + esc(m.id) + '">' + icon("copy") + "Copy ID</button>" +
        '<button type="button" class="btn btn-small btn-primary" data-action="details" data-id="' + esc(m.id) + '">Details</button>' +
      "</div></article>";
  }
  function renderCards() {
    var rows = app.filtered.slice(0, app.visible);
    $("#cardsGrid").innerHTML = rows.map(cardHtml).join("");
    $("#loadMoreBtn").classList.toggle("hidden", app.filtered.length <= app.visible);
    $("#loadMoreBtn").textContent = "Show more models (" + Math.max(0, app.filtered.length - app.visible) + " remaining)";
  }
  function renderTable() {
    $("#modelTableBody").innerHTML = app.filtered.map(function (m) {
      var fav = state.favorites.indexOf(m.id) >= 0;
      var inCompare = state.compare.indexOf(m.id) >= 0;
      return "<tr data-action-row='details' data-id='" + esc(m.id) + "'" + (inCompare ? " class='is-compare'" : "") + ">" +
        '<td><input type="checkbox" data-action="compare" data-id="' + esc(m.id) + '"' + (inCompare ? " checked" : "") + ' aria-label="Compare ' + esc(m.name) + '"></td>' +
        "<td><strong>" + esc(m.name) + '</strong><br><code class="small muted">' + esc(m.id) + "</code>" +
          (m.isFree ? ' <span class="tag tag-free">Free</span>' : "") + "</td>" +
        "<td>" + esc(m.provider) + "</td>" +
        "<td>" + fmtPrice(m, "inputPer1M") + "</td><td>" + fmtPrice(m, "outputPer1M") + "</td>" +
        "<td>" + fmtTokens(m.contextLength) + "</td>" +
        "<td>" + (m.capabilities.reasoning ? '<span class="tag tag-think">' + icon("brain") + esc(m.thinking.levels.join(", ") || "Yes") + "</span>" : "—") + "</td>" +
        '<td><div class="tag-row">' + capTags(m) + "</div></td>" +
        '<td><div class="cell-actions">' +
          '<button type="button" class="icon-btn' + (fav ? " is-fav" : "") + '" data-action="fav" data-id="' + esc(m.id) + '" aria-pressed="' + fav + '" aria-label="Favourite">' + icon("star") + "</button>" +
          '<button type="button" class="icon-btn" data-action="copy-id" data-id="' + esc(m.id) + '" aria-label="Copy id">' + icon("copy") + "</button>" +
        "</div></td></tr>";
    }).join("");
  }
  function renderMeta() {
    var meta = app.meta;
    var badge = $("#sourceBadge");
    if (!meta) { badge.textContent = "Loading…"; return; }
    if (meta.source === "live") { badge.className = "badge badge-live badge-dot"; badge.textContent = "Live · " + meta.count + " models"; }
    else if (meta.source === "cache-stale") { badge.className = "badge badge-warn badge-dot"; badge.textContent = "Cached (stale)"; }
    else { badge.className = "badge badge-warn"; badge.textContent = "Sample data"; }
    $("#updatedAt").textContent = meta.fetchedAt ? "Updated " + relTime(meta.fetchedAt) : "";
    var banner = $("#sourceBanner");
    if (meta.source === "live") { banner.classList.add("hidden"); }
    else {
      banner.classList.remove("hidden");
      banner.querySelector(".banner-text").innerHTML =
        "<strong>" + (meta.source === "sample" ? "Showing bundled sample data." : "Showing last cached live data.") + "</strong> " +
        "The Kilo gateway could not be reached" + (meta.error ? " (<code>" + esc(meta.error) + "</code>)" : "") +
        ". Your deployment fetches <code>" + esc(meta.upstreamUrl || "") + "</code> server-side — check network access or set <code>KILO_MODELS_URL</code>.";
    }
  }
  function relTime(iso) {
    var s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    return Math.floor(s / 86400) + "d ago";
  }
  function render() {
    applyFilters();
    renderStats(); renderProviderMenu(); renderActiveChips(); renderMeta();
    var isTable = state.view === "table";
    $("#cardsView").classList.toggle("hidden", isTable);
    $("#tableView").classList.toggle("hidden", !isTable);
    $("#viewCardsBtn").setAttribute("aria-pressed", String(!isTable));
    $("#viewTableBtn").setAttribute("aria-pressed", String(isTable));
    if (isTable) renderTable(); else renderCards();
    var none = app.filtered.length === 0 && !app.loading;
    $("#emptyState").classList.toggle("hidden", !none);
    $("#resultCount").textContent = app.loading ? "Loading models…"
      : "Showing " + app.filtered.length + " of " + app.models.length + " models" +
        (state.favorites.length ? " · " + state.favorites.length + " favourited" : "");
    renderCompareTray();
  }
  function renderSkeleton() {
    $("#skeleton").innerHTML = "";
    for (var i = 0; i < 6; i++) {
      var d = document.createElement("div"); d.className = "skeleton-card"; $("#skeleton").appendChild(d);
    }
    $("#skeleton").classList.remove("hidden");
  }

  /* ---------------- Drawer ---------------- */
  function openDrawer(id) {
    var m = byId(id); if (!m) return;
    app.detailId = id;
    $("#drawerTitle").textContent = m.name;
    $("#drawerId").textContent = m.id;
    var p = m.pricing || {};
    var caps = Object.keys(CAP_LABEL).filter(function (k) { return m.capabilities[k]; });
    var priceExtra = (p.display || []).filter(function (d) {
      return /cach|request/i.test(d.label);
    });
    var kv = [
      ["Provider", m.provider], ["Context window", fmtTokens(m.contextLength) + (m.contextLength ? " tokens" : "")],
      ["Max output", m.maxOutputTokens ? fmtTokens(m.maxOutputTokens) + " tokens" : "—"],
      ["Input pricing", p.variable ? "Variable (auto-routed)" : fmtMoney(p.inputPer1M) + " /1M"],
      ["Output pricing", p.variable ? "Variable (auto-routed)" : fmtMoney(p.outputPer1M) + " /1M"],
      ["Cached input", p.cachedInputPer1M != null ? fmtMoney(p.cachedInputPer1M) + " /1M" : "—"],
      ["Released", m.created || "—"], ["Free tier", m.isFree ? "Yes" : "No"],
      ["Input modalities", (m.modalities.input || []).join(", ") || "text"],
      ["Output modalities", (m.modalities.output || []).join(", ") || "text"],
    ];
    if (m.tokenizer) kv.push(["Tokenizer", m.tokenizer]);
    if (m.mayTrainOnYourPrompts != null) kv.push(["May train on prompts", m.mayTrainOnYourPrompts ? "Yes" : "No"]);
    if (m.expiresOn) kv.push(["Retires / expires", m.expiresOn]);
    if (m.aliasTarget) kv.push(["Alias of", m.aliasTarget]);
    if ((m.inferenceProviders || []).length) kv.push(["Hosted by", m.inferenceProviders.join(", ")]);
    var fav = state.favorites.indexOf(id) >= 0;
    $("#drawerBody").innerHTML =
      (m.description ? "<p>" + esc(m.description) + "</p>" : '<p class="muted">No description provided by the gateway for this model.</p>') +
      '<div class="tag-row">' + capTags(m) + "</div>" +
      "<section><h3>Overview</h3><div class='kv-grid'>" +
        kv.map(function (x) { return '<div class="kv"><span class="k">' + esc(x[0]) + '</span><span class="v">' + esc(x[1]) + "</span></div>"; }).join("") +
      "</div>" +
        (priceExtra.length ? '<p class="small muted" style="margin-top:8px">Other pricing: ' + esc(priceExtra.map(function (d) { return d.label + " = " + fmtMoney(d.value); }).join("; ")) + "</p>" : "") +
      "</section>" +
      "<section><h3>Thinking / reasoning</h3>" +
        (m.thinking.supported
          ? '<p><span class="tag tag-think">' + icon("brain") + "Supported</span> " +
            (m.thinking.levels.length ? '<span class="muted small">Levels: ' + esc(m.thinking.levels.join(" · ")) + "</span>" : '<span class="muted small">On/off toggle — no discrete effort levels reported.</span>')
          : '<p class="muted small">This model does not report thinking/reasoning support.</p>') +
      "</section>" +
      "<section><h3>Capabilities</h3><div class='tag-row'>" +
        (caps.length ? caps.map(function (c) { return '<span class="tag">' + esc(CAP_LABEL[c]) + "</span>"; }).join("") : '<span class="muted small">None reported beyond text generation.</span>') +
      "</div></section>" +
      ((m.autoRoutingModels || []).length
        ? "<section><h3>Auto-routing candidates</h3><p class='small muted' style='margin-bottom:8px'>This virtual model routes each request to one of:</p><div class='tag-row'>" +
          m.autoRoutingModels.map(function (x) { return '<span class="tag mono">' + esc(x) + "</span>"; }).join("") + "</div></section>"
        : "") +
      "<section><h3>My note <span style='text-transform:none;letter-spacing:0'>(stored locally, survives refresh)</span></h3>" +
        '<textarea id="noteArea" class="note-area" placeholder="e.g. Best for long refactors; use high thinking for reviews…" aria-label="Private note for this model">' + esc(state.notes[id] || "") + "</textarea>" +
        '<div class="row-gap" style="margin-top:8px"><button type="button" class="btn btn-small btn-primary" id="saveNoteBtn">Save note</button><button type="button" class="btn btn-small" id="clearNoteBtn">Clear</button><span id="noteState" class="small muted"></span></div></section>' +
      "<section><h3>Copy</h3><div class='copy-grid'>" +
        '<button type="button" class="btn btn-small" data-copy="id">' + icon("copy") + "Model ID</button>" +
        '<button type="button" class="btn btn-small" data-copy="name">' + icon("copy") + "Name</button>" +
        '<button type="button" class="btn btn-small" data-copy="json">' + icon("code") + "JSON (normalised)</button>" +
        '<button type="button" class="btn btn-small" data-copy="raw">' + icon("code") + "JSON (raw gateway)</button>" +
        '<button type="button" class="btn btn-small" data-copy="curl">' + icon("zap") + "cURL snippet</button>" +
        '<button type="button" class="btn btn-small" data-copy="python">' + icon("code") + "Python snippet</button>" +
      "</div></section>" +
      "<section><h3>Quick actions</h3><div class='row-gap'>" +
        '<button type="button" class="btn btn-small" id="drawerFavBtn">' + icon("star") + (fav ? "Unfavourite" : "Favourite") + "</button>" +
        '<button type="button" class="btn btn-small" id="drawerCompareBtn">' + icon("scale") + (state.compare.indexOf(id) >= 0 ? "Remove from compare" : "Add to compare") + "</button>" +
      "</div></section>" +
      "<section><h3>Raw gateway payload</h3><pre class='raw-json'>" + esc(JSON.stringify(m.raw, null, 2)) + "</pre></section>";
    $("#drawer").classList.remove("hidden");
    $("#backdrop").classList.remove("hidden");
    document.body.style.overflow = "hidden";
    $("#drawerCloseBtn").focus();

    $all("[data-copy]").forEach(function (b) {
      b.addEventListener("click", function () {
        var kind = b.getAttribute("data-copy");
        if (kind === "id") copyText(m.id, "Model ID");
        else if (kind === "name") copyText(m.name, "Name");
        else if (kind === "json") copyText(JSON.stringify(withoutRaw(m), null, 2), "JSON");
        else if (kind === "raw") copyText(JSON.stringify(m.raw, null, 2), "Raw JSON");
        else if (kind === "curl") copyText(curlSnippet(m), "cURL snippet");
        else if (kind === "python") copyText(pythonSnippet(m), "Python snippet");
      });
    });
    function saveNote(clear) {
      var prev = state.notes[id] || "";
      var next = clear ? "" : $("#noteArea").value.trim();
      if (next) state.notes[id] = next; else delete state.notes[id];
      saveStored();
      $("#noteState").textContent = clear ? "Note cleared." : "Saved.";
      toast(clear ? "Note cleared" : "Note saved", "check", {
        label: "Undo", fn: function () {
          if (prev) state.notes[id] = prev; else delete state.notes[id];
          saveStored(); openDrawer(id); render(false);
        },
      });
      render(false);
    }
    $("#saveNoteBtn").addEventListener("click", function () { saveNote(false); });
    $("#clearNoteBtn").addEventListener("click", function () { saveNote(true); });
    // Preserve an unsaved note across the drawer re-render triggered by fav/compare.
    function withNoteStashed(fn) {
      var ta = $("#noteArea"), stash = ta ? ta.value : null;
      fn();
      var after = $("#noteArea");
      if (after && stash !== null && !after.value) after.value = stash;
    }
    $("#drawerFavBtn").addEventListener("click", function () { withNoteStashed(function () { toggleFav(id, true); }); });
    $("#drawerCompareBtn").addEventListener("click", function () { withNoteStashed(function () { toggleCompare(id, true); }); });
  }
  function withoutRaw(m) { var c = Object.assign({}, m); delete c.raw; return c; }
  function closeDrawer() {
    $("#drawer").classList.add("hidden");
    if ($("#compareModal").classList.contains("hidden") && $("#helpModal").classList.contains("hidden")) {
      $("#backdrop").classList.add("hidden"); document.body.style.overflow = "";
    }
    app.detailId = null;
  }

  /* ---------------- Favourites & compare ---------------- */
  function toggleFav(id, fromDrawer) {
    var i = state.favorites.indexOf(id);
    var was = i >= 0;
    if (was) state.favorites.splice(i, 1); else state.favorites.push(id);
    saveStored(); render(false);
    if (fromDrawer && app.detailId === id) openDrawer(id);
    toast(was ? "Removed from favourites" : "Added to favourites", "star", {
      label: "Undo", fn: function () { toggleFav(id, fromDrawer); },
    });
  }
  function toggleCompare(id, fromDrawer) {
    var i = state.compare.indexOf(id);
    if (i >= 0) state.compare.splice(i, 1);
    else {
      if (state.compare.length >= COMPARE_MAX) { toast("Compare holds up to " + COMPARE_MAX + " models — remove one first", "alert"); return; }
      state.compare.push(id);
    }
    saveStored(); render(false);
    if (fromDrawer && app.detailId === id) openDrawer(id);
  }
  function renderCompareTray() {
    var tray = $("#compareTray");
    var items = state.compare.map(byId).filter(Boolean);
    tray.classList.toggle("hidden", items.length === 0);
    $("#compareTrayItems").innerHTML = items.map(function (m) {
      return '<span class="tray-chip"><span>' + esc(m.name) + '</span><button type="button" data-tray-remove="' + esc(m.id) + '" aria-label="Remove ' + esc(m.name) + ' from compare">' + icon("x") + "</button></span>";
    }).join("");
    $("#openCompareBtn").disabled = items.length < 2;
    $("#openCompareBtn").querySelector("span:last-child").textContent = items.length >= 2 ? "Compare (" + items.length + ")" : "Select 2+ to compare";
  }
  function compareRows(models) {
    function row(label, fn) { return "<tr><th>" + esc(label) + "</th>" + models.map(function (m) { return "<td>" + fn(m) + "</td>"; }).join("") + "</tr>"; }
    return row("Provider", function (m) { return esc(m.provider); }) +
      row("Model ID", function (m) { return "<code>" + esc(m.id) + "</code>"; }) +
      row("Input /1M", function (m) { return fmtPrice(m, "inputPer1M"); }) +
      row("Output /1M", function (m) { return fmtPrice(m, "outputPer1M"); }) +
      row("Cached input /1M", function (m) { return m.pricing.cachedInputPer1M != null ? fmtMoney(m.pricing.cachedInputPer1M) : "—"; }) +
      row("Context", function (m) { return fmtTokens(m.contextLength); }) +
      row("Max output", function (m) { return fmtTokens(m.maxOutputTokens); }) +
      row("Thinking", function (m) { return m.thinking.supported ? esc(m.thinking.levels.join(", ") || "Supported") : "—"; }) +
      row("Capabilities", function (m) {
        var c = Object.keys(CAP_LABEL).filter(function (k) { return m.capabilities[k]; });
        return c.length ? c.map(function (k) { return esc(CAP_LABEL[k]); }).join(", ") : "—";
      }) +
      row("Modalities in → out", function (m) { return esc((m.modalities.input || []).join(", ")) + " → " + esc((m.modalities.output || []).join(", ")); }) +
      row("Free", function (m) { return m.isFree ? "Yes" : "No"; });
  }
  function openCompare() {
    var models = state.compare.map(byId).filter(Boolean);
    if (models.length < 2) return;
    $("#compareBody").innerHTML = '<table class="compare-table"><thead><tr><th></th>' +
      models.map(function (m) { return "<th>" + esc(m.name) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + compareRows(models) + "</tbody></table>";
    $("#compareModal").classList.remove("hidden");
    $("#backdrop").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }
  function closeCompare() {
    $("#compareModal").classList.add("hidden");
    if ($("#drawer").classList.contains("hidden")) { $("#backdrop").classList.add("hidden"); document.body.style.overflow = ""; }
  }
  function compareMarkdown() {
    var models = state.compare.map(byId).filter(Boolean);
    var lines = ["| | " + models.map(function (m) { return m.name; }).join(" | ") + " |", "|" + models.map(function () { return "---"; }).join("|") + "|"];
    var rows = [
      ["Provider", function (m) { return m.provider; }],
      ["Model ID", function (m) { return "`" + m.id + "`"; }],
      ["Input /1M", function (m) { return fmtPrice(m, "inputPer1M"); }],
      ["Output /1M", function (m) { return fmtPrice(m, "outputPer1M"); }],
      ["Context", function (m) { return fmtTokens(m.contextLength); }],
      ["Thinking", function (m) { return m.thinking.supported ? (m.thinking.levels.join(", ") || "Yes") : "—"; }],
      ["Free", function (m) { return m.isFree ? "Yes" : "No"; }],
    ];
    rows.forEach(function (r) { lines.push("| " + r[0] + " | " + models.map(r[1]).join(" | ") + " |"); });
    return lines.join("\n");
  }

  /* ---------------- Data loading ---------------- */
  function loadModels(force) {
    app.loading = true;
    renderSkeleton();
    $("#resultCount").textContent = "Loading models…";
    $("#refreshBtn").querySelector("svg").classList.add("spin");
    var url = "/api/models/" + (force ? "?refresh=1" : "");
    return fetch(url, { headers: { Accept: "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (data) {
        app.models = data.models || [];
        app.meta = data.meta || null;
        app.loading = false;
        app.visible = PAGE;
        // Prune favourites/compare/notes for models the gateway no longer lists.
        var ids = {}; app.models.forEach(function (m) { ids[m.id] = 1; });
        state.compare = state.compare.filter(function (id) { return ids[id]; });
        state.favorites = state.favorites.filter(function (id) { return ids[id]; });
        Object.keys(state.notes).forEach(function (id) { if (!ids[id]) delete state.notes[id]; });
        saveStored();
        $("#skeleton").classList.add("hidden");
        render();
        if (force) toast("Catalogue refreshed (" + app.models.length + " models)", "refresh");
      })
      .catch(function (err) {
        app.loading = false;
        $("#skeleton").classList.add("hidden");
        $("#sourceBadge").className = "badge badge-warn"; $("#sourceBadge").textContent = "Load failed";
        $("#sourceBanner").classList.remove("hidden");
        bannerText("Could not load models from the dashboard server (" + err.message + "). Check the server is running, then retry.");
        if (!app.models.length) { $("#emptyState").classList.remove("hidden"); $("#emptyState").querySelector("h2").textContent = "Couldn't load models"; }
        render();
      })
      .finally(function () {
        $("#refreshBtn").querySelector("svg").classList.remove("spin");
      });
  }
  function bannerText(html) { $("#sourceBanner").querySelector(".banner-text").innerHTML = html; }

  /* ---------------- Filter controls sync ---------------- */
  function syncControls() {
    var si = $("#searchInput");
    if (!(document.activeElement === si && si.value === state.query)) si.value = state.query;
    $("#clearSearchBtn").classList.toggle("hidden", !state.query);
    $("#pricingSelect").value = state.pricing;
    $("#contextSelect").value = String(state.context || 0);
    $("#sortSelect").value = state.sort;
    $("#favToggle").setAttribute("aria-pressed", String(state.onlyFav));
    CAPS.forEach(function (c) {
      var b = $('[data-cap="' + c + '"]'); if (b) b.setAttribute("aria-pressed", String(!!state.caps[c]));
    });
    renderProviderMenu();
  }
  function resetFilters(announce) {
    var snapshot = JSON.stringify({ q: state.query, p: state.providers, c: state.caps, pr: state.pricing, ctx: state.context, fav: state.onlyFav });
    state.query = ""; state.providers = []; state.caps = { reasoning: false, vision: false, tools: false, streaming: false };
    state.pricing = "all"; state.context = 0; state.onlyFav = false;
    app.visible = PAGE; syncControls(); persist(); render();
    if (announce) toast("Filters cleared", "filter", {
      label: "Undo", fn: function () {
        var s = JSON.parse(snapshot);
        state.query = s.q; state.providers = s.p; state.caps = s.c; state.pricing = s.pr; state.context = s.ctx; state.onlyFav = s.fav;
        syncControls(); persist(); render();
      },
    });
  }
  function afterFilterChange() { app.visible = PAGE; syncControls(); persist(); render(); }

  /* ---------------- Events ---------------- */
  function wire() {
    var search = $("#searchInput");
    search.addEventListener("input", debounce(function () {
      state.query = search.value; $("#clearSearchBtn").classList.toggle("hidden", !state.query);
      afterFilterChange();
    }, 140));
    $("#clearSearchBtn").addEventListener("click", function () {
      state.query = ""; search.value = ""; search.focus(); afterFilterChange();
    });
    $("#pricingSelect").addEventListener("change", function (e) { state.pricing = e.target.value; afterFilterChange(); });
    $("#contextSelect").addEventListener("change", function (e) { state.context = parseInt(e.target.value, 10) || 0; afterFilterChange(); });
    $("#sortSelect").addEventListener("change", function (e) { state.sort = e.target.value; afterFilterChange(); });
    $all("[data-cap]").forEach(function (b) {
      b.addEventListener("click", function () {
        var c = b.getAttribute("data-cap"); state.caps[c] = !state.caps[c]; afterFilterChange();
      });
    });
    $("#favToggle").addEventListener("click", function () { state.onlyFav = !state.onlyFav; afterFilterChange(); });
    $("#resetBtn").addEventListener("click", function () { resetFilters(true); });
    $("#emptyResetBtn").addEventListener("click", function () { resetFilters(false); });
    $("#refreshBtn").addEventListener("click", function () { loadModels(true); });
    $("#retryBtn").addEventListener("click", function () { loadModels(true); });
    $("#viewCardsBtn").addEventListener("click", function () { state.view = "cards"; persist(); render(); });
    $("#viewTableBtn").addEventListener("click", function () { state.view = "table"; persist(); render(); });
    $("#loadMoreBtn").addEventListener("click", function () { app.visible += PAGE; renderCards(); });

    // Provider dropdown
    var pBtn = $("#providerBtn"), pMenu = $("#providerMenu");
    pBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = pMenu.classList.toggle("hidden") === false;
      pBtn.setAttribute("aria-expanded", String(open));
    });
    pMenu.addEventListener("change", function (e) {
      var t = e.target;
      if (t.hasAttribute("data-provider-all")) {
        if (t.checked) state.providers = [];
      } else if (t.hasAttribute("data-provider")) {
        var v = t.value, i = state.providers.indexOf(v);
        if (t.checked && i < 0) state.providers.push(v);
        if (!t.checked && i >= 0) state.providers.splice(i, 1);
      }
      afterFilterChange();
    });
    document.addEventListener("click", function (e) {
      if (!pMenu.classList.contains("hidden") && !pMenu.contains(e.target) && e.target !== pBtn && !pBtn.contains(e.target)) {
        pMenu.classList.add("hidden"); pBtn.setAttribute("aria-expanded", "false");
      }
    });

    // Stats shortcuts
    $("#stats").addEventListener("click", function (e) {
      var b = e.target.closest("[data-stat]"); if (!b) return;
      var a = b.getAttribute("data-stat");
      if (a === "reset") resetFilters(false);
      else if (a === "providers") { pMenu.classList.remove("hidden"); pBtn.focus(); window.scrollTo({ top: 0, behavior: "smooth" }); }
      else if (a === "free") { state.pricing = state.pricing === "free" ? "all" : "free"; afterFilterChange(); }
      else if (a.indexOf("cap:") === 0) { var c = a.slice(4); state.caps[c] = !state.caps[c]; afterFilterChange(); }
    });

    // Active chips
    $("#activeChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-remove]"); if (!b) return;
      var a = b.getAttribute("data-remove");
      if (a === "clear-q") state.query = "";
      else if (a === "pricing-all") state.pricing = "all";
      else if (a === "context-0") state.context = 0;
      else if (a === "fav-off") state.onlyFav = false;
      else if (a === "reset") { resetFilters(true); return; }
      else if (a.indexOf("rm-provider:") === 0) state.providers = state.providers.filter(function (p) { return p !== a.slice(12); });
      else if (a.indexOf("rm-cap:") === 0) state.caps[a.slice(7)] = false;
      afterFilterChange();
    });

    // Card + table actions (delegation)
    function handleAction(e) {
      var el = e.target.closest("[data-action]");
      if (!el) return false;
      var action = el.getAttribute("data-action"), id = el.getAttribute("data-id");
      if (action === "fav") { e.stopPropagation(); toggleFav(id, false); }
      else if (action === "copy-id") { e.stopPropagation(); copyText(id, "Model ID"); }
      else if (action === "details") { openDrawer(id); }
      else if (action === "compare") { e.stopPropagation(); /* checkbox carries state */ }
      return true;
    }
    $("#cardsGrid").addEventListener("click", handleAction);
    $("#modelTableBody").addEventListener("click", function (e) {
      if (handleAction(e)) return;
      var tr = e.target.closest("[data-action-row]");
      if (tr) openDrawer(tr.getAttribute("data-id"));
    });
    document.addEventListener("change", function (e) {
      var el = e.target.closest('[data-action="compare"]');
      if (el) toggleCompare(el.getAttribute("data-id"), false);
    });

    // Export
    $("#exportCsvBtn").addEventListener("click", function () { exportCsv(app.filtered); });
    $("#exportJsonBtn").addEventListener("click", function () {
      download("kilo-models.json", JSON.stringify(app.filtered.map(withoutRaw), null, 2), "application/json");
    });
    $("#exportMdBtn").addEventListener("click", function () { exportMd(app.filtered); });

    // Drawer / modals
    $("#drawerCloseBtn").addEventListener("click", closeDrawer);
    $("#backdrop").addEventListener("click", function () { closeDrawer(); closeCompare(); closeHelp(); });
    $("#compareCloseBtn").addEventListener("click", closeCompare);
    $("#openCompareBtn").addEventListener("click", openCompare);
    $("#copyCompareBtn").addEventListener("click", function () { copyText(compareMarkdown(), "Comparison Markdown"); });
    $("#clearCompareBtn").addEventListener("click", function () {
      var prev = state.compare.slice(); state.compare = []; saveStored(); render(false);
      toast("Comparison cleared", "scale", { label: "Undo", fn: function () { state.compare = prev; saveStored(); render(false); } });
    });
    $("#compareTray").addEventListener("click", function (e) {
      var b = e.target.closest("[data-tray-remove]"); if (!b) return;
      toggleCompare(b.getAttribute("data-tray-remove"), false);
    });
    function closeHelp() { $("#helpModal").classList.add("hidden"); if ($("#drawer").classList.contains("hidden")) { $("#backdrop").classList.add("hidden"); document.body.style.overflow = ""; } }
    $("#helpBtn").addEventListener("click", function () {
      $("#helpModal").classList.remove("hidden"); $("#backdrop").classList.remove("hidden"); document.body.style.overflow = "hidden";
    });
    $("#helpCloseBtn").addEventListener("click", closeHelp);

    // Theme
    $("#themeBtn").addEventListener("click", function () {
      state.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = state.theme;
      saveStored();
    });

    // Keyboard: "/" focuses search, Esc closes overlays.
    document.addEventListener("keydown", function (e) {
      var typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName || "");
      if (e.key === "/" && !typing) { e.preventDefault(); search.focus(); search.select(); }
      else if (e.key === "Escape") {
        if (!$("#compareModal").classList.contains("hidden")) closeCompare();
        else if (!$("#helpModal").classList.contains("hidden")) closeHelp();
        else if (!$("#drawer").classList.contains("hidden")) closeDrawer();
        else if (!pMenu.classList.contains("hidden")) { pMenu.classList.add("hidden"); pBtn.setAttribute("aria-expanded", "false"); }
      }
    });

    // Keep "updated Xm ago" fresh.
    setInterval(function () { if (app.meta && app.meta.fetchedAt) renderMeta(); }, 30000);
  }

  /* ---------------- Init ---------------- */
  loadStored();
  if (state.theme) document.documentElement.dataset.theme = state.theme;
  wire();
  syncControls();
  renderSkeleton();
  loadModels(false);
})();
