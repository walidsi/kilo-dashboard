(() => {
  const cards = [...document.querySelectorAll(".model")];
  const q = document.getElementById("q");
  const provider = document.getElementById("provider");
  const thinking = document.getElementById("thinking");
  const free = document.getElementById("free");
  const count = document.getElementById("count");
  const toast = document.getElementById("toast");
  const total = cards.length;

  function showToast(text) {
    toast.textContent = text;
    toast.classList.add("show");
    setTimeout(() => toast.classList.remove("show"), 1600);
  }

  function filter() {
    const needle = q.value.trim().toLowerCase();
    const p = provider.value;
    const t = thinking.value;
    const f = free.value;
    let shown = 0;
    for (const card of cards) {
      const okQ = !needle || card.dataset.search.toLowerCase().includes(needle);
      const okP = !p || card.dataset.provider === p;
      const okT = !t || (t === "yes" ? card.dataset.thinking === "1" : card.dataset.thinking === "0");
      const okF = !f || (f === "yes" ? card.dataset.free === "1" : card.dataset.free === "0");
      const show = okQ && okP && okT && okF;
      card.hidden = !show;
      if (show) shown += 1;
    }
    count.textContent = `Showing ${shown} of ${total} (instant filter — submit for shareable URL)`;
  }

  for (const el of [q, provider, thinking, free]) {
    el.addEventListener("input", filter);
    el.addEventListener("change", filter);
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(`${label} copied`);
  }

  document.addEventListener("click", (event) => {
    const btn = event.target.closest(".copy-id, .copy-json");
    if (!btn) return;
    if (btn.classList.contains("copy-id")) {
      copyText(btn.dataset.copy, "Model id");
    } else {
      const model = (window.MODELS || []).find((m) => m.id === btn.dataset.copy);
      copyText(JSON.stringify(model?.raw ?? model, null, 2), "Model JSON");
    }
  });

  document.getElementById("copy-all").addEventListener("click", () => {
    const visible = cards.filter((c) => !c.hidden).map((c) => c.dataset.id);
    const subset = (window.MODELS || []).filter((m) => visible.includes(m.id));
    copyText(JSON.stringify(subset.map((m) => m.raw ?? m), null, 2), `${subset.length} models JSON`);
  });

  document.getElementById("copy-csv").addEventListener("click", () => {
    const visible = cards.filter((c) => !c.hidden).map((c) => c.dataset.id);
    const subset = (window.MODELS || []).filter((m) => visible.includes(m.id));
    const head = "id,name,provider,max_input_tokens,max_completion_tokens,prompt_price_per_1m,completion_price_per_1m,is_free,thinking";
    const rows = subset.map((m) =>
      [m.id, m.name, m.provider, m.max_input_tokens ?? "", m.max_completion_tokens ?? "", m.prompt_price_per_1m ?? m.prompt_price ?? "", m.completion_price_per_1m ?? m.completion_price ?? "", m.is_free, (m.thinking || []).join("|")]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`)
        .join(","),
    );
    copyText([head, ...rows].join("\n"), "CSV");
  });
})();
