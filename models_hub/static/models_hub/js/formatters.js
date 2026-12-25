/**
 * Formatting, escaping, copy payload generators, and snippet builders.
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderSafeMarkdown(text) {
  const escaped = escapeHtml(text || '');
  return escaped
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

export function formatPricePerM(price, options = {}) {
  const { isDynamic = false, isFree = false } = options;
  if (isDynamic) return 'Dynamic';
  if (isFree) return 'Free';
  if (price === null || price === undefined || Number.isNaN(Number(price))) return '—';
  const n = Number(price);
  if (n === 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3).replace(/0$/, '')}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(0)}`;
}

export function formatUnitCost(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  if (n === 0) return '$0.00';
  if (n < 0.001) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

export function formatUsd(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '$0.00';
  if (value < 0.0001) return `$${value.toFixed(6)}`;
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

export function formatTokens(tokens) {
  if (!tokens || Number(tokens) <= 0) return '—';
  const n = Number(tokens);
  if (n >= 1_000_000) {
    const val = n / 1_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (n >= 1_000) {
    const val = n / 1_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return n.toLocaleString();
}

export function formatDate(timestampOrIso) {
  if (!timestampOrIso) return '—';
  let date;
  if (typeof timestampOrIso === 'number') {
    if (timestampOrIso <= 0) return '—';
    date = new Date(timestampOrIso * 1000);
  } else {
    date = new Date(timestampOrIso);
  }
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatRelativeTime(isoString) {
  if (!isoString) return 'never';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'unknown';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function thinkingSummary(thinking) {
  if (!thinking || !thinking.supported) return 'None';
  const parts = [];
  if (thinking.levels && thinking.levels.length > 0) {
    const first = thinking.levels[0];
    const last = thinking.levels[thinking.levels.length - 1];
    parts.push(first === last ? first : `${first}–${last}`);
  }
  if (thinking.has_toggle) parts.push('toggle');
  if (parts.length === 0) return 'Supported';
  return parts.join(', ');
}

export function buildPythonSnippet(model, baseUrl, effort = null) {
  const reasoningBlock = effort && effort !== 'none'
    ? `\n    extra_body={"reasoning": {"effort": "${effort}"}},`
    : '';
  return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="YOUR_KILO_API_KEY",
)

response = client.chat.completions.create(
    model="${model.id}",
    messages=[{"role": "user", "content": "Hello from Kilo Gateway!"}],${reasoningBlock}
)

print(response.choices[0].message.content)`;
}

export function buildNodeSnippet(model, baseUrl, effort = null) {
  const reasoningBlock = effort && effort !== 'none'
    ? `\n  reasoning: { effort: "${effort}" },`
    : '';
  return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: process.env.KILO_API_KEY,
});

const completion = await client.chat.completions.create({
  model: "${model.id}",
  messages: [{ role: "user", content: "Hello from Kilo Gateway!" }],${reasoningBlock}
});

console.log(completion.choices[0].message.content);`;
}

export function buildCurlSnippet(model, baseUrl, effort = null) {
  const payload = {
    model: model.id,
    messages: [{ role: 'user', content: 'Hello from Kilo Gateway!' }],
  };
  if (effort && effort !== 'none') {
    payload.reasoning = { effort };
  }
  return `curl -sS "${baseUrl}/chat/completions" \\
  -H "Authorization: Bearer $KILO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(payload, null, 2)}'`;
}

export function buildModelMarkdown(model) {
  const p = model.pricing;
  const promptStr = formatPricePerM(p.prompt_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
  const compStr = formatPricePerM(p.completion_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
  const lines = [
    `### ${model.name}`,
    `- **ID**: \`${model.id}\``,
    `- **Provider**: ${model.provider}`,
    `- **Pricing**: ${promptStr} input / ${compStr} output per 1M tokens`,
    `- **Context**: ${formatTokens(model.context_length)} (Max output: ${formatTokens(model.max_completion_tokens)})`,
    `- **Thinking Level**: ${thinkingSummary(model.thinking)}`,
    `- **Modalities**: ${model.input_modalities.join(', ')} → ${model.output_modalities.join(', ')}`,
    `- **May Train on Prompts**: ${model.may_train_on_prompts ? 'Yes' : 'No'}`,
  ];
  if (model.terminal_bench) {
    lines.push(`- **TerminalBench**: ${model.terminal_bench.overall_score}% (avg $${model.terminal_bench.avg_attempt_cost_usd})`);
  }
  if (model.retirement_date) {
    lines.push(`- **Retires**: ${model.retirement_date}`);
  }
  return lines.join('\n');
}

export function buildMarkdownTable(models) {
  const header = '| Model | ID | Input / 1M | Output / 1M | Context | Thinking | Modalities |';
  const sep = '| :--- | :--- | ---: | ---: | ---: | :--- | :--- |';
  const rows = models.map((m) => {
    const p = m.pricing;
    const inp = formatPricePerM(p.prompt_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
    const out = formatPricePerM(p.completion_per_m, { isDynamic: p.is_dynamic, isFree: p.is_free });
    const name = m.name.replace(/\|/g, '\\|');
    return `| ${name} | \`${m.id}\` | ${inp} | ${out} | ${formatTokens(m.context_length)} | ${thinkingSummary(m.thinking)} | ${m.input_modalities.join('+')} → ${m.output_modalities.join('+')} |`;
  });
  return [header, sep, ...rows].join('\n');
}

export function estimateCost(model, { inputTokens, outputTokens, cacheRatio = 0, requests = 1 }) {
  const p = model.pricing;
  if (p.is_dynamic) return { dynamic: true, total: null };
  if (p.is_free) return { dynamic: false, total: 0, inputCost: 0, cacheCost: 0, outputCost: 0, reqCost: 0 };
  const promptRate = (p.prompt_per_m || 0) / 1_000_000;
  const cacheRate = p.cache_read_per_m !== null && p.cache_read_per_m !== undefined
    ? p.cache_read_per_m / 1_000_000
    : promptRate;
  const outRate = (p.completion_per_m || 0) / 1_000_000;
  const perReqFee = p.request_cost || 0;

  const clampedRatio = Math.min(1, Math.max(0, cacheRatio));
  const cachedTokens = inputTokens * clampedRatio;
  const uncachedTokens = inputTokens - cachedTokens;

  const inputCost = uncachedTokens * promptRate * requests;
  const cacheCost = cachedTokens * cacheRate * requests;
  const outputCost = outputTokens * outRate * requests;
  const reqCost = perReqFee * requests;
  return {
    dynamic: false,
    total: inputCost + cacheCost + outputCost + reqCost,
    inputCost,
    cacheCost,
    outputCost,
    reqCost,
  };
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function getCsrfToken() {
  const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export function buildPresetSummary(filters, sort) {
  const parts = [];
  if (filters.query) parts.push(`Query: "${filters.query}"`);
  if (filters.view !== 'all') parts.push(`View: ${filters.view}`);
  if (filters.collectionId) parts.push('Collection filter');
  if (filters.priceTier !== 'all') parts.push(`Price: ${filters.priceTier}`);
  if (filters.minContext > 0) parts.push(`Context >= ${formatTokens(filters.minContext)}`);
  if (filters.thinkingLevels.length) parts.push(`Thinking: ${filters.thinkingLevels.join(', ')}`);
  if (filters.providers.length) parts.push(`Providers: ${filters.providers.length}`);
  if (filters.inputModalities.length) parts.push(`In: ${filters.inputModalities.join(', ')}`);
  if (filters.outputModalities.length) parts.push(`Out: ${filters.outputModalities.join(', ')}`);
  if (filters.capabilities.length) parts.push(`Caps: ${filters.capabilities.join(', ')}`);
  if (filters.noTraining) parts.push('No prompt training');
  if (filters.hideAliases) parts.push('Hide aliases');
  if (filters.onlyRouters) parts.push('Auto-routers only');
  if (filters.onlyThinking) parts.push('Thinking only');
  parts.push(`Sort: ${sort}`);
  return parts.join(' · ');
}
