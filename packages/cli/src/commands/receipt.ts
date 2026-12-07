import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pc from 'picocolors';
import { renderAsciiReceipt, renderSvgReceipt } from '../receipt/render.js';
import { loadReceiptHistory } from '../receipt/store.js';

export interface ReceiptCommandOptions {
  svg?: string;
}

export async function runReceiptCommand(
  options: ReceiptCommandOptions = {},
): Promise<void> {
  const entries = await loadReceiptHistory();
  console.log('');
  console.log(renderAsciiReceipt(entries));
  console.log('');

  if (options.svg) {
    const svgPath = path.resolve(options.svg);
    await mkdir(path.dirname(svgPath), { recursive: true });
    await writeFile(svgPath, renderSvgReceipt(entries), 'utf8');
    console.log(pc.green(`✓ Wrote SVG kill receipt to ${svgPath}`));
  }
}
