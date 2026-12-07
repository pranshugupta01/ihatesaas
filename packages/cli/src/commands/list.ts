import pc from 'picocolors';
import { TARGET_IDS, TARGETS } from '../adapters/types.js';

export function runListCommand(): void {
  console.log('');
  console.log(pc.bold(pc.green('ihatesaas')) + pc.dim(' — Escape paid SaaS into Cloudflare Workers Free Tier ($0/mo)'));
  console.log('');

  for (const id of TARGET_IDS) {
    const t = TARGETS[id];
    console.log(
      `  ${pc.bold(pc.cyan(t.id.padEnd(13)))} ${pc.yellow(t.typicalPriceRange.padEnd(11))} ${pc.white(t.extractionMethod)}`,
    );
    console.log(
      `  ${' '.repeat(13)} ${pc.dim('Quick start:')} ${pc.green(t.quickStart)} ${pc.dim(`(--demo for instant preview)`)}`,
    );
    console.log('');
  }
}
