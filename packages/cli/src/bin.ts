#!/usr/bin/env node
import { Command } from 'commander';
import pc from 'picocolors';
import { TARGET_IDS, TARGETS } from './adapters/types.js';
import { runDeleteCommand } from './commands/delete.js';
import { runDeployCommand } from './commands/deploy.js';
import { runDevCommand } from './commands/dev.js';
import { runEscapeCommand, type EscapeCommandOptions } from './commands/escape.js';
import { runListCommand } from './commands/list.js';
import { runReceiptCommand } from './commands/receipt.js';
import { runWizardCommand } from './commands/wizard.js';
import { assertSupportedNodeVersion } from './commands/wrangler.js';

assertSupportedNodeVersion();

const program = new Command();

program
  .name('ihatesaas')
  .description(
    'Escape paid SaaS subscriptions by migrating your data into self-hosted Cloudflare Workers + D1 micro-apps.',
  )
  .version('0.1.6')
  .action(async () => {
    await runWizardCommand();
  });

program
  .command('list')
  .description('Show supported SaaS targets, estimated savings, and quick-start commands')
  .action(() => {
    runListCommand();
  });

program
  .command('receipt')
  .description('Print your SaaS Kill Receipt and optionally export a 1200x675 SVG card')
  .option('--svg <path>', 'Write a shareable 1200x675 SVG kill receipt')
  .action(async (opts: { svg?: string }) => {
    await runReceiptCommand(opts);
  });

program
  .command('dev [dir]')
  .description('Apply local D1 migrations and start a local preview server')
  .action(async (dir?: string) => {
    await runDevCommand(dir);
  });

program
  .command('deploy [dir]')
  .description('Provision D1, push secrets, deploy to Cloudflare Workers, and log receipt')
  .action(async (dir?: string) => {
    await runDeployCommand(dir);
  });

program
  .command('delete [dir]')
  .description('Delete Cloudflare Worker, D1 database, local folder, and/or Kill Receipt entry')
  .action(async (dir?: string) => {
    await runDeleteCommand(dir);
  });

function addEscapeOptions(cmd: Command): Command {
  return cmd
    .option('--out <dir>', 'Output directory (default: ./ihatesaas-<target>)')
    .option('--name <worker>', 'Cloudflare Worker URL prefix (default: links/forms/go/status/cal)')
    .option('--admin-path <slug>', 'Custom admin URL path (default: random manage-<hex>)')
    .option('--theme <name>', 'Theme: minimal-light | midnight-dark | paper', 'midnight-dark')
    .option('--csv <path>', 'Local CSV export file fallback')
    .option('--file <path>', 'Local JSON/CSV export file fallback')
    .option('--fresh', 'Start fresh with your own details (no existing SaaS account required)')
    .option('--demo', 'Generate app with realistic sample data (no credentials required)');
}

addEscapeOptions(
  program
    .command('escape <target>')
    .description('Extract data from a SaaS target and scaffold a Cloudflare Worker app'),
).action(async (target: string, opts: EscapeCommandOptions) => {
  await runEscapeCommand(target, opts);
});

for (const target of TARGET_IDS) {
  const meta = TARGETS[target];
  addEscapeOptions(
    program
      .command(target)
      .description(`Escape ${meta.displayName} (${meta.typicalPriceRange} -> $0/mo)`),
  ).action(async (opts: EscapeCommandOptions) => {
    await runEscapeCommand(target, opts);
  });
}

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(pc.red(`Error: ${message}`));
  process.exit(1);
});
