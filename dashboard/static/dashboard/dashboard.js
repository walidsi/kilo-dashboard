(() => {
  const models = JSON.parse(document.getElementById("models-data").textContent);
  const $ = (id) => document.getElementById(id);
  const rowsEl = $("rows");
  const filterIds = ["q", "provider", "thinking", "price", "modality", "context", "maxprice"];
  const checkIds = ["tools", "structured", "notrain"];
  let sortKey = "name";
  let sortDir = 1;
  let visible = models;

  const fmtPrice = (m, key) => {
    if (m.is_auto) return "auto";
    const v = m[key];
    if (v === null || v === undefined) return "—";
    if (v === 0) return "Free";
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  };
  const fmtTokens = (n) => {
    if (!n) return "—";
    if (n >= 1e6) return +(n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return Math.round(n / 1e3) + "K";
    return String(n);
  };
  const thinkingLabel = (m) => {
    const t = m.thinking;
    if (t.kind === "effort") return t.levels.join(" / ");
    if (t.kind === "toggle") return "on / off";
    if (t.kind === "fixed") return "yes";
    return "";
  };

  let toastTimer;
  const toast = (msg) => {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  };
  const copy = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast(`Copied ${label}`);
  };

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const tag = (text, cls = "") => el("span", `tag ${cls}`.trim(), text);

  // Providers dropdown
  const providers = [...new Set(models.map((m) => m.provider).filter(Boolean))].sort();
  for (const p of providers) {
    const o = el("option", "", p);
    o.value = p;
    $("provider").append(o);
  }

  const state = () => {
    const s = {};
    for (const id of filterIds) s[id] = $(id).value.trim();
    for (const id of checkIds) s[id] = $(id).checked;
    return s;
  };

  const matches = (m, s, terms) => {
    if (terms.length) {
      const hay = `${m.name} ${m.id} ${m.provider} ${m.description}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    if (s.provider && m.provider !== s.provider) return false;
    if (s.thinking === "yes" && !m.thinking.supported) return false;
    if (s.thinking === "no" && m.thinking.supported) return false;
    if ((s.thinking === "effort" || s.thinking === "toggle") && m.thinking.kind !== s.thinking) return false;
    if (s.price === "free" && !m.is_free) return false;
    if (s.price === "paid" && (m.is_free || m.is_auto)) return false;
    if (s.price === "auto" && !m.is_auto) return false;
    if (s.modality && !m.input_modalities.includes(s.modality)) return false;
    if (+s.context && (m.context || 0) < +s.context) return false;
    if (s.maxprice !== "" && (m.is_auto || m.price_input === null || m.price_input > +s.maxprice)) return false;
    if (s.tools && !m.tools) return false;
    if (s.structured && !m.structured) return false;
    if (s.notrain && m.train_on_prompts) return false;
    return true;
  };

  const cmp = (a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    const an = av === null || av === undefined || av === "";
    const bn = bv === null || bv === undefined || bv === "";
    if (an || bn) return an === bn ? 0 : an ? 1 : -1; // empties always last
    if (typeof av === "number") return (av - bv) * sortDir;
    return String(av).localeCompare(String(bv)) * sortDir;
  };

  const buildRow = (m) => {
    const tr = el("tr");

    const name = el("td", "name");
    const open = el("button", "open", m.name);
    open.type = "button";
    open.addEventListener("click", () => showDetail(m));
    const id = el("button", "id", m.id);
    id.type = "button";
    id.title = "Click to copy ID";
    id.addEventListener("click", () => copy(m.id, "model ID"));
    name.append(open, el("br"), id);

    const think = el("td");
    if (m.thinking.supported) think.append(tag(thinkingLabel(m), "think"));

    const caps = el("td");
    if (m.is_free) caps.append(tag("free", "free"));
    if (m.is_auto) caps.append(tag("auto-routed", "auto"));
    if (m.tools) caps.append(tag("tools"));
    if (m.structured) caps.append(tag("json"));
    for (const mod of m.input_modalities) if (mod !== "text") caps.append(tag(mod));
    if (m.train_on_prompts) caps.append(tag("trains on prompts", "warn"));
    if (m.expires) caps.append(tag("retires " + m.expires, "warn"));

    const act = el("td");
    const btn = el("button", "btn", "Copy");
    btn.type = "button";
    btn.setAttribute("aria-label", `Copy JSON for ${m.name}`);
    btn.addEventListener("click", () => copy(JSON.stringify(m, null, 2), "model JSON"));
    act.append(btn);

    tr.append(
      name,
      el("td", "", m.provider),
      el("td", "num", fmtPrice(m, "price_input")),
      el("td", "num", fmtPrice(m, "price_output")),
      el("td", "num", fmtTokens(m.context)),
      el("td", "num", fmtTokens(m.max_output)),
      think,
      caps,
      act,
    );
    return tr;
  };

  const renderStats = () => {
    const box = $("stats");
    box.replaceChildren();
    const items = [
      [visible.length, "shown"],
      [visible.filter((m) => m.is_free).length, "free"],
      [visible.filter((m) => m.thinking.supported).length, "with thinking"],
      [visible.filter((m) => m.input_modalities.includes("image")).length, "vision input"],
      [new Set(visible.map((m) => m.provider)).size, "providers"],
    ];
    for (const [n, label] of items) {
      const d = el("div", "stat");
      d.append(el("b", "", String(n)), el("span", "", label));
      box.append(d);
    }
  };

  const render = () => {
    const s = state();
    const terms = s.q.toLowerCase().split(/\s+/).filter(Boolean);
    visible = models.filter((m) => matches(m, s, terms)).sort(cmp);
    rowsEl.replaceChildren(...visible.map(buildRow));
    $("empty").hidden = visible.length > 0;
    $("count").textContent = `${visible.length} of ${models.length} models`;
    renderStats();
    for (const th of document.querySelectorAll("th")) {
      const b = th.querySelector("[data-sort]");
      if (b) th.setAttribute("aria-sort", b.dataset.sort === sortKey ? (sortDir > 0 ? "ascending" : "descending") : "none");
    }
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(s)) if (v && v !== "0") p.set(k, v === true ? "1" : v);
    history.replaceState(null, "", p.size ? `?${p}` : location.pathname);
  };

  // Export formats (always the currently filtered + sorted set)
  const csvCell = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const exportRows = () =>
    visible.map((m) => ({
      id: m.id,
      name: m.name,
      provider: m.provider,
      input_usd_per_1m: m.is_auto ? "auto" : m.price_input,
      output_usd_per_1m: m.is_auto ? "auto" : m.price_output,
      context: m.context,
      max_output: m.max_output,
      thinking: m.thinking.supported ? thinkingLabel(m) : "none",
      free: m.is_free,
      tools: m.tools,
      input_modalities: m.input_modalities.join("+"),
    }));
  const toCSV = () => {
    const rows = exportRows();
    const keys = Object.keys(rows[0] || {});
    return [keys.join(","), ...rows.map((r) => keys.map((k) => csvCell(r[k])).join(","))].join("\n");
  };
  const toMarkdown = () => {
    const rows = exportRows();
    const keys = Object.keys(rows[0] || {});
    const cell = (v) => String(v ?? "").replaceAll("|", "\\|");
    return [
      `| ${keys.join(" | ")} |`,
      `| ${keys.map(() => "---").join(" | ")} |`,
      ...rows.map((r) => `| ${keys.map((k) => cell(r[k])).join(" | ")} |`),
    ].join("\n");
  };

  $("copy-json").addEventListener("click", () => copy(JSON.stringify(visible, null, 2), `${visible.length} models as JSON`));
  $("copy-csv").addEventListener("click", () => copy(toCSV(), `${visible.length} models as CSV`));
  $("copy-md").addEventListener("click", () => copy(toMarkdown(), `${visible.length} models as Markdown`));

  // Detail dialog
  const dlg = $("detail");
  let current = null;
  const showDetail = (m) => {
    current = m;
    $("d-title").textContent = m.name;
    $("d-desc").textContent = m.description;
    const rows = [
      ["ID", m.id],
      ["Provider", m.provider],
      ["Input price", fmtPrice(m, "price_input") + (m.is_auto ? "" : " / 1M tokens")],
      ["Output price", fmtPrice(m, "price_output") + (m.is_auto ? "" : " / 1M tokens")],
      ["Cache read", fmtPrice(m, "price_cache_read")],
      ["Cache write", fmtPrice(m, "price_cache_write")],
      ["Context", m.context ? m.context.toLocaleString() : "—"],
      ["Max output", m.max_output ? m.max_output.toLocaleString() : "—"],
      ["Thinking", m.thinking.supported ? thinkingLabel(m) : "not supported"],
      ["Input", m.input_modalities.join(", ")],
      ["Output", m.output_modalities.join(", ")],
      ["Trains on prompts", m.train_on_prompts ? "may" : "no"],
      ["Terminal-Bench", m.bench_score != null ? `${(m.bench_score * 100).toFixed(1)}%` : "—"],
      ["Retires", m.expires || "—"],
      ["Parameters", m.parameters.join(", ") || "—"],
    ];
    const dl = $("d-list");
    dl.replaceChildren();
    for (const [k, v] of rows) dl.append(el("dt", "", k), el("dd", "", v));
    dlg.showModal();
  };
  $("d-copy-id").addEventListener("click", () => copy(current.id, "model ID"));
  $("d-copy-json").addEventListener("click", () => copy(JSON.stringify(current, null, 2), "model JSON"));
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });

  // Wiring
  let timer;
  for (const id of filterIds) {
    $(id).addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(render, id === "q" ? 120 : 0);
    });
  }
  for (const id of checkIds) $(id).addEventListener("change", render);
  $("reset").addEventListener("click", () => {
    for (const id of filterIds) $(id).value = id === "context" ? "0" : "";
    for (const id of checkIds) $(id).checked = false;
    render();
  });
  for (const b of document.querySelectorAll("[data-sort]")) {
    b.addEventListener("click", () => {
      const k = b.dataset.sort;
      sortDir = sortKey === k ? -sortDir : 1;
      sortKey = k;
      render();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault();
      $("q").focus();
    }
  });

  // Restore state from URL
  const params = new URLSearchParams(location.search);
  for (const id of filterIds) if (params.has(id)) $(id).value = params.get(id);
  for (const id of checkIds) $(id).checked = params.get(id) === "1";

  if (window.FETCHED_AT) {
    const d = new Date(window.FETCHED_AT * 1000);
    $("fetched").textContent = d.toLocaleTimeString();
    $("fetched").dateTime = d.toISOString();
  }
  render();
})();
