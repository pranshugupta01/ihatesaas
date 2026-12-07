import type { ReceiptEntry } from './store.js';

function formatMoney(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function padRight(value: string, width: number): string {
  if (value.length > width) {
    return value.slice(0, Math.max(0, width - 1)) + (width > 1 ? '…' : '');
  }
  return value + ' '.repeat(width - value.length);
}

function padLeft(value: string, width: number): string {
  if (value.length >= width) return value;
  return ' '.repeat(width - value.length) + value;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function calculateSavings(entries: ReceiptEntry[]): {
  monthlyTotal: number;
  annualTotal: number;
} {
  const monthlyTotal = entries.reduce((sum, entry) => sum + entry.monthlyCostUsd, 0);
  return {
    monthlyTotal,
    annualTotal: monthlyTotal * 12,
  };
}

export function renderAsciiReceipt(entries: ReceiptEntry[]): string {
  const width = 68;
  const inner = width - 4;
  const top = `┌${'─'.repeat(width - 2)}┐`;
  const sep = `├${'─'.repeat(width - 2)}┤`;
  const bot = `└${'─'.repeat(width - 2)}┘`;
  const row = (content: string) => `│ ${padRight(content, inner)} │`;

  const lines: string[] = [
    top,
    row('IHATESAAS — SAAS KILL RECEIPT'),
    row('Hosted on Cloudflare Workers Free Tier ($0.00/mo)'),
    sep,
  ];

  if (entries.length === 0) {
    lines.push(row('No escaped SaaS deployments recorded yet.'));
    lines.push(row('Run: npx ihatesaas <target> && npx ihatesaas deploy'));
    lines.push(bot);
    return lines.join('\n');
  }

  const header = `${padRight('KILLED SAAS', 16)} ${padLeft('WAS/MO', 10)} ${padLeft('NOW/MO', 10)}  ${padRight('LIVE URL', inner - 40)}`;
  lines.push(row(header));
  lines.push(row('─'.repeat(inner)));

  for (const entry of entries) {
    const line = `${padRight(entry.displayName, 16)} ${padLeft(formatMoney(entry.monthlyCostUsd), 10)} ${padLeft('$0.00', 10)}  ${padRight(entry.deployedUrl, inner - 40)}`;
    lines.push(row(line));
  }

  const { monthlyTotal, annualTotal } = calculateSavings(entries);
  lines.push(sep);
  lines.push(
    row(
      `${padRight('MONTHLY SAVINGS', 30)}${padLeft(`${formatMoney(monthlyTotal)}/mo`, inner - 30)}`,
    ),
  );
  lines.push(
    row(
      `${padRight('ANNUAL SAVINGS', 30)}${padLeft(`${formatMoney(annualTotal)}/yr`, inner - 30)}`,
    ),
  );
  lines.push(sep);
  lines.push(row('saas.ihate.in — Zero AI dependencies. 100% yours.'));
  lines.push(bot);

  return lines.join('\n');
}

export function renderSvgReceipt(entries: ReceiptEntry[]): string {
  const { monthlyTotal, annualTotal } = calculateSavings(entries);
  const visibleEntries = entries.slice(0, 7);
  const overflowCount = Math.max(0, entries.length - visibleEntries.length);
  const dateLabel = new Date().toISOString().slice(0, 10);

  const rowMarkup =
    visibleEntries.length === 0
      ? `<text x="88" y="300" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="20">No escaped SaaS deployments yet — run npx ihatesaas &lt;target&gt; &amp;&amp; npx ihatesaas deploy</text>`
      : visibleEntries
          .map((entry, idx) => {
            const y = 266 + idx * 38;
            const urlDisplay =
              entry.deployedUrl.length > 42
                ? entry.deployedUrl.slice(0, 41) + '…'
                : entry.deployedUrl;
            return `
    <g>
      <text x="88" y="${y}" fill="#F8FAFC" font-family="ui-sans-serif, -apple-system, sans-serif" font-size="20" font-weight="600">${escapeXml(entry.displayName)}</text>
      <text x="300" y="${y}" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="18">${escapeXml(urlDisplay)}</text>
      <text x="900" y="${y}" text-anchor="end" fill="#F87171" text-decoration="line-through" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="20">${escapeXml(formatMoney(entry.monthlyCostUsd))}/mo</text>
      <text x="1112" y="${y}" text-anchor="end" fill="#22C55E" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="20" font-weight="700">$0.00/mo</text>
    </g>`;
          })
          .join('');

  const overflowMarkup =
    overflowCount > 0
      ? `<text x="88" y="534" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="16">+ ${overflowCount} more escaped tool${overflowCount === 1 ? '' : 's'}</text>`
      : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675" role="img" aria-label="ihatesaas Kill Receipt">
  <defs>
    <linearGradient id="bg-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B1120" />
      <stop offset="100%" stop-color="#0F172A" />
    </linearGradient>
  </defs>
  <rect width="1200" height="675" fill="url(#bg-grad)" />
  <rect x="44" y="40" width="1112" height="595" rx="20" fill="#1B2336" stroke="#334155" stroke-width="2" />

  <text x="88" y="102" fill="#22C55E" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="18" font-weight="700" letter-spacing="2">SAAS KILL RECEIPT</text>
  <text x="88" y="146" fill="#F8FAFC" font-family="ui-sans-serif, -apple-system, sans-serif" font-size="38" font-weight="800">ihatesaas</text>
  <text x="1112" y="102" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="16">${escapeXml(dateLabel)}</text>
  <rect x="932" y="118" width="180" height="34" rx="8" fill="#0F172A" stroke="#334155" />
  <text x="1022" y="140" text-anchor="middle" fill="#F8FAFC" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="16" font-weight="600">saas.ihate.in</text>

  <line x1="88" y1="180" x2="1112" y2="180" stroke="#334155" stroke-width="1.5" />
  <text x="88" y="216" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="14" font-weight="700">SUBSCRIPTION</text>
  <text x="300" y="216" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="14" font-weight="700">SELF-HOSTED WORKER</text>
  <text x="900" y="216" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="14" font-weight="700">OLD COST</text>
  <text x="1112" y="216" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="14" font-weight="700">NEW COST</text>
  <line x1="88" y1="230" x2="1112" y2="230" stroke="#334155" stroke-width="1" stroke-dasharray="6 6" />

  ${rowMarkup}
  ${overflowMarkup}

  <line x1="88" y1="544" x2="1112" y2="544" stroke="#334155" stroke-width="1.5" />
  <text x="88" y="592" fill="#94A3B8" font-family="ui-sans-serif, -apple-system, sans-serif" font-size="20">Monthly Saved: <tspan fill="#F8FAFC" font-family="ui-monospace, Menlo, Consolas, monospace" font-weight="700">${escapeXml(formatMoney(monthlyTotal))}/mo</tspan></text>
  <text x="1112" y="594" text-anchor="end" fill="#22C55E" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="34" font-weight="800">${escapeXml(formatMoney(annualTotal))}/yr saved</text>
</svg>
`;
}
