import { escapeHtml } from "./page";

export type UiTone = "over" | "left" | "neutral";

interface ChartItem {
  label: string;
  valueText: string;
  numeric: number;
  status?: string;
  tone: UiTone;
}

interface TidbitItem {
  label: string;
  value: string;
  detail?: string;
  tone: UiTone;
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replaceAll('"', "&quot;");
}

function inferTone(raw?: string, context = ""): UiTone {
  const text = `${raw ?? ""} ${context}`.toLowerCase();
  if (/\b(over|overbudget|over budget|deficit|warn|warning|danger|due|renews?|renewal|cancel|alert)\b/.test(text) || /^\s*-/.test(context)) {
    return "over";
  }
  if (/\b(left|under|ok|good|remaining|room|saved|positive)\b/.test(text)) {
    return "left";
  }
  return "neutral";
}

function parseNumeric(text: string): number | undefined {
  const match = text.match(/-?\d[\d,]*(?:\.\d+)?/);
  if (!match) return undefined;
  const parsed = Number(match[0].replaceAll(",", ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatStatusLabel(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === "over" || lower === "overbudget" || lower === "over budget") return "Over";
  if (lower === "left" || lower === "under" || lower === "remaining") return "Left";
  if (lower === "no category" || lower === "uncategorized") return "No category";
  if (lower === "neutral" || lower === "info" || lower === "warn" || lower === "ok") return undefined;
  return trimmed;
}

function renderInline(text: string): string {
  let out = "";
  const pattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) out += escapeHtml(text.slice(lastIndex, start));
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      out += `<strong>${escapeHtml(token.slice(2, -2))}</strong>`;
    } else if (token.startsWith("`") && token.endsWith("`")) {
      out += `<code data-slot="inline-code">${escapeHtml(token.slice(1, -1))}</code>`;
    } else if (token.startsWith("*") && token.endsWith("*")) {
      out += `<em>${escapeHtml(token.slice(1, -1))}</em>`;
    } else {
      out += escapeHtml(token);
    }
    lastIndex = start + token.length;
  }
  if (lastIndex < text.length) out += escapeHtml(text.slice(lastIndex));
  return out;
}

function parseChartBlock(body: string): { title: string; subtitle?: string; items: ChartItem[] } | undefined {
  const trimmed = body.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        title?: unknown;
        subtitle?: unknown;
        items?: { label?: unknown; value?: unknown; display?: unknown; amount?: unknown; status?: unknown; tone?: unknown }[];
      };
      if (!Array.isArray(parsed.items)) return undefined;
      const items: ChartItem[] = [];
      for (const raw of parsed.items) {
        const label = typeof raw?.label === "string" ? raw.label.trim() : "";
        const rawDisplay = typeof raw?.display === "string" ? raw.display.trim()
          : typeof raw?.amount === "string" ? raw.amount.trim()
            : typeof raw?.value === "string" ? raw.value.trim()
              : typeof raw?.value === "number" ? String(raw.value) : "";
        const numeric = typeof raw?.value === "number" && Number.isFinite(raw.value)
          ? raw.value
          : parseNumeric(rawDisplay);
        if (!label || !rawDisplay || numeric === undefined) continue;
        const rawTone = typeof raw?.tone === "string" ? raw.tone : typeof raw?.status === "string" ? raw.status : undefined;
        items.push({
          label,
          valueText: rawDisplay,
          numeric: Math.abs(numeric),
          status: formatStatusLabel(typeof raw?.status === "string" ? raw.status : rawTone),
          tone: inferTone(rawTone, `${label} ${rawDisplay}`),
        });
      }
      if (!items.length) return undefined;
      return {
        title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : "Breakdown",
        subtitle: typeof parsed.subtitle === "string" && parsed.subtitle.trim() ? parsed.subtitle.trim() : undefined,
        items,
      };
    } catch {
      return undefined;
    }
  }

  let title = "Breakdown";
  let subtitle: string | undefined;
  const items: ChartItem[] = [];

  for (const rawLine of trimmed.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const titleMatch = line.match(/^title\s*:\s*(.+)$/i);
    if (titleMatch) {
      title = titleMatch[1]!.trim();
      continue;
    }
    const subMatch = line.match(/^subtitle\s*:\s*(.+)$/i);
    if (subMatch) {
      subtitle = subMatch[1]!.trim();
      continue;
    }
    const parts = line.includes("|")
      ? line.split("|").map((p) => p.trim()).filter(Boolean)
      : line.split(/:\s+(?=(?:[A-Z]{3}\s+)?-?(?:[A-Z]{0,3}\p{Sc})?\d)/u).map((p) => p.trim());
    if (parts.length < 2) continue;
    const label = parts[0]!;
    const valueText = parts[1]!;
    const numeric = parseNumeric(valueText);
    if (!label || numeric === undefined) continue;
    const rawTone = parts[2];
    items.push({
      label,
      valueText,
      numeric: Math.abs(numeric),
      status: formatStatusLabel(rawTone),
      tone: inferTone(rawTone, `${label} ${valueText}`),
    });
  }

  return items.length ? { title, subtitle, items } : undefined;
}

function renderChart(body: string): string | undefined {
  const chart = parseChartBlock(body);
  if (!chart) return undefined;
  const max = Math.max(...chart.items.map((item) => item.numeric), 0.01);
  const hasOver = chart.items.some((item) => item.tone === "over");
  const hasLeft = chart.items.some((item) => item.tone === "left");

  const legend = hasOver || hasLeft
    ? `<div class="ui-chart-legend" aria-hidden="true">${
        hasOver ? '<span class="ui-legend-item" data-tone="over"><i></i>Over / watch</span>' : ""
      }${
        hasLeft ? '<span class="ui-legend-item" data-tone="left"><i></i>Remaining</span>' : ""
      }</div>`
    : "";

  const rows = chart.items.map((item, index) => {
    const pct = Math.max(6, Math.min(100, Math.round((item.numeric / max) * 1000) / 10));
    const isPeak = item.numeric === max && chart.items.length > 1;
    const badge = item.status
      ? `<span class="ui-badge" data-slot="badge" data-tone="${item.tone}">${escapeHtml(item.status)}</span>`
      : "";
    return `<div class="ui-chart-row" data-slot="chart-row" data-tone="${item.tone}"${isPeak ? ' data-peak="true"' : ""}>
      <div class="ui-chart-meta">
        <span class="ui-chart-label">${escapeHtml(item.label)}${badge}</span>
        <span class="ui-chart-val">${escapeHtml(item.valueText)}</span>
      </div>
      <div class="ui-chart-track" data-slot="chart-track" role="img" aria-label="${escapeAttr(`${item.label}: ${item.valueText}`)}">
        <span class="ui-chart-bar" data-slot="chart-bar" style="--pct:${pct}%;--i:${index}"></span>
      </div>
    </div>`;
  }).join("");

  return `<section class="ui-card ui-chart" data-slot="chart">
    <header class="ui-card-head">
      <div class="ui-card-titles">
        <span class="ui-card-kicker">Ledger chart</span>
        <h4 class="ui-card-title">${escapeHtml(chart.title)}</h4>
        ${chart.subtitle ? `<p class="ui-card-sub">${escapeHtml(chart.subtitle)}</p>` : ""}
      </div>
      ${legend}
    </header>
    <div class="ui-chart-rows">${rows}</div>
  </section>`;
}

function parseTidbitsBlock(body: string): TidbitItem[] | undefined {
  const trimmed = body.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown }).items))
          ? (parsed as { items: unknown[] }).items
          : [];
      const items: TidbitItem[] = [];
      for (const raw of list) {
        if (!raw || typeof raw !== "object") continue;
        const entry = raw as { label?: unknown; value?: unknown; detail?: unknown; note?: unknown; tone?: unknown };
        const label = typeof entry.label === "string" ? entry.label.trim() : "";
        const value = typeof entry.value === "string" ? entry.value.trim()
          : typeof entry.value === "number" ? String(entry.value) : "";
        if (!label || !value) continue;
        const detail = typeof entry.detail === "string" ? entry.detail.trim()
          : typeof entry.note === "string" ? entry.note.trim() : undefined;
        const rawTone = typeof entry.tone === "string" ? entry.tone : undefined;
        items.push({ label, value, detail: detail || undefined, tone: inferTone(rawTone, `${label} ${value} ${detail ?? ""}`) });
      }
      return items.length ? items : undefined;
    } catch {
      return undefined;
    }
  }

  const items: TidbitItem[] = [];
  for (const rawLine of trimmed.split("\n")) {
    const line = rawLine.trim();
    if (!line || /^title\s*:/i.test(line)) continue;
    const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const [label, value, detail, rawTone] = parts;
    items.push({
      label: label!,
      value: value!,
      detail,
      tone: inferTone(rawTone, `${label} ${value} ${detail ?? ""}`),
    });
  }
  return items.length ? items : undefined;
}

function renderTidbits(body: string): string | undefined {
  const items = parseTidbitsBlock(body);
  if (!items) return undefined;
  return `<section class="ui-tidbits" data-slot="tidbits">
    ${items.map((item) => `<div class="ui-tidbit" data-slot="tidbit" data-tone="${item.tone}">
      <span class="ui-tidbit-label" data-slot="tidbit-label">${escapeHtml(item.label)}</span>
      <strong class="ui-tidbit-value" data-slot="tidbit-value">${escapeHtml(item.value)}</strong>
      ${item.detail ? `<span class="ui-tidbit-detail" data-slot="tidbit-detail">${escapeHtml(item.detail)}</span>` : ""}
    </div>`).join("")}
  </section>`;
}

function renderCallout(lines: string[]): string {
  const text = lines.join("\n").trim();
  const tone = inferTone(undefined, text);
  return `<aside class="ui-callout" data-slot="callout" data-tone="${tone}">
    <span class="ui-callout-bar" aria-hidden="true"></span>
    <div class="ui-callout-body">${lines.map((line) => `<p>${renderInline(line)}</p>`).join("")}</div>
  </aside>`;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function isNumericCell(text: string): boolean {
  return /^(?:[A-Z]{3}\s+)?-?(?:[A-Z]{0,3}\p{Sc})?\d[\d,]*(?:\.\d+)?$/u.test(text.trim()) || /^(?:\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2})$/.test(text.trim());
}

function renderTableCell(cell: string): string {
  const trimmed = cell.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "over" || lower === "over budget" || lower === "overbudget") {
    return `<span class="ui-badge" data-slot="badge" data-tone="over">${escapeHtml(trimmed)}</span>`;
  }
  if (lower === "left" || lower === "under" || lower === "remaining" || lower === "ok") {
    return `<span class="ui-badge" data-slot="badge" data-tone="left">${escapeHtml(trimmed)}</span>`;
  }
  if (lower === "no category" || lower === "uncategorized" || lower === "open" || lower === "renewal") {
    return `<span class="ui-badge" data-slot="badge" data-tone="neutral">${escapeHtml(trimmed)}</span>`;
  }
  return renderInline(trimmed);
}

function renderTable(headerLine: string, separatorLine: string, bodyLines: string[]): string {
  const headers = splitTableRow(headerLine);
  const sepCells = splitTableRow(separatorLine);
  const rows = bodyLines.map(splitTableRow);

  const alignments = headers.map((_, col) => {
    const sep = sepCells[col] ?? "";
    if (sep.startsWith(":") && sep.endsWith(":")) return "center";
    if (sep.endsWith(":")) return "right";
    if (rows.length > 0 && rows.every((row) => !row[col] || isNumericCell(row[col]!))) return "right";
    return "left";
  });

  const headHtml = headers.map((cell, col) =>
    `<th scope="col" data-align="${alignments[col]}">${renderInline(cell)}</th>`).join("");
  const bodyHtml = rows.map((row) =>
    `<tr>${headers.map((_, col) => `<td data-align="${alignments[col]}">${renderTableCell(row[col] ?? "")}</td>`).join("")}</tr>`).join("");

  return `<div class="ui-card ui-table-wrap" data-slot="table-wrap">
    <table class="ui-table" data-slot="table">
      <thead><tr>${headHtml}</tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  </div>`;
}

const hasRichSyntax = /(^|\n)\s*(```|>|\|.*\|.*|#{1,4}\s+|[-*]\s+|(?:chart|bar|bars|tidbits|tidbit|stats|metrics)\s*\n\s*(?:title:|.+\|.+))|\*\*[^*\n]+\*\*|`[^`\n]+`/i;

/**
 * Renders an assistant message into safe, CSP-compliant shadcn-style HTML.
 * Plain single-paragraph replies stay in a simple <p data-slot="bubble-content">
 * so existing plain text and Telegram messages keep their exact compact look.
 */
export function renderAssistantContent(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized || (!hasRichSyntax.test(normalized) && !normalized.includes("\n\n"))) {
    return `<p data-slot="bubble-content">${escapeHtml(text)}</p>`;
  }

  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / structured UI block (chart, tidbits, stats, callout, or plain code)
    const fence = trimmed.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fence) {
      const lang = fence[1]!.toLowerCase();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        bodyLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```
      const body = bodyLines.join("\n");
      if (lang === "chart" || lang === "bar" || lang === "bars") {
        const rendered = renderChart(body);
        if (rendered) {
          blocks.push(rendered);
          continue;
        }
      }
      if (lang === "tidbits" || lang === "tidbit" || lang === "stats" || lang === "metrics") {
        const rendered = renderTidbits(body);
        if (rendered) {
          blocks.push(rendered);
          continue;
        }
      }
      if (lang === "callout" || lang === "note") {
        const cleanLines = bodyLines.map((l) => l.trim()).filter(Boolean);
        if (cleanLines.length) {
          blocks.push(renderCallout(cleanLines));
          continue;
        }
      }
      if (body.trim()) {
        blocks.push(`<pre class="ui-code" data-slot="code-block"><code>${escapeHtml(body)}</code></pre>`);
      }
      continue;
    }

    // Unfenced structured UI block ("chart" or "tidbits" on its own line followed by title:/pipe rows)
    const bareKind = trimmed.toLowerCase();
    if (
      (bareKind === "chart" || bareKind === "bar" || bareKind === "bars"
        || bareKind === "tidbits" || bareKind === "tidbit" || bareKind === "stats" || bareKind === "metrics")
      && i + 1 < lines.length
      && (/^\s*(?:title|subtitle)\s*:/i.test(lines[i + 1]!) || lines[i + 1]!.includes("|"))
    ) {
      const bodyLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j]!.trim();
        if (!next) break;
        if (/^(?:title|subtitle)\s*:/i.test(next) || next.includes("|")) {
          bodyLines.push(lines[j]!);
          j += 1;
        } else {
          break;
        }
      }
      const body = bodyLines.join("\n");
      const rendered = bareKind === "chart" || bareKind === "bar" || bareKind === "bars"
        ? renderChart(body)
        : renderTidbits(body);
      if (rendered) {
        blocks.push(rendered);
        i = j;
        continue;
      }
    }

    // Markdown table: header row + separator row + 1+ data rows
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const header = line;
      const separator = lines[i + 1]!;
      i += 2;
      const bodyRows: string[] = [];
      while (i < lines.length && lines[i]!.trim().includes("|") && lines[i]!.trim().length > 0) {
        bodyRows.push(lines[i]!);
        i += 1;
      }
      if (bodyRows.length > 0) {
        blocks.push(renderTable(header, separator, bodyRows));
        continue;
      }
      blocks.push(`<p class="ui-p">${renderInline(header)}</p>`);
      continue;
    }

    // Blockquote -> shadcn callout card
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        const content = lines[i]!.trim().replace(/^>\s?/, "");
        if (content) quoteLines.push(content);
        i += 1;
      }
      if (quoteLines.length) blocks.push(renderCallout(quoteLines));
      continue;
    }

    // Heading (## / ### / ####)
    const heading = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      blocks.push(`<h3 class="ui-heading" data-slot="heading">${renderInline(heading[1]!)}</h3>`);
      i += 1;
      continue;
    }

    // Bullet list (- or *)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push(`<ul class="ui-list" data-slot="list">${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
      continue;
    }

    // Paragraph (collect consecutive plain lines until next block starter or blank line)
    const para: string[] = [];
    while (i < lines.length) {
      const current = lines[i]!;
      const t = current.trim();
      if (!t) break;
      if (
        t.startsWith("```")
        || t.startsWith(">")
        || /^#{1,4}\s+/.test(t)
        || /^[-*]\s+/.test(t)
        || (
          /^(?:chart|bar|bars|tidbits|tidbit|stats|metrics)$/i.test(t)
          && i + 1 < lines.length
          && (/^\s*(?:title|subtitle)\s*:/i.test(lines[i + 1]!) || lines[i + 1]!.includes("|"))
        )
        || (t.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!))
      ) {
        break;
      }
      para.push(t);
      i += 1;
    }
    if (para.length) {
      blocks.push(`<p class="ui-p">${para.map(renderInline).join("<br>")}</p>`);
    }
  }

  if (blocks.length === 0) {
    return `<p data-slot="bubble-content">${escapeHtml(text)}</p>`;
  }
  return `<div class="ui-rich" data-slot="bubble-content">${blocks.join("")}</div>`;
}
