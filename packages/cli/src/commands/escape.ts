import { existsSync } from 'node:fs';
import path from 'node:path';
import { cancel, intro, outro } from '@clack/prompts';
import pc from 'picocolors';
import { bitlyAdapter } from '../adapters/bitly.js';
import { calendlyAdapter, type CalendlyData } from '../adapters/calendly.js';
import { linktreeAdapter } from '../adapters/linktree.js';
import {
  isTargetId,
  isThemeName,
  TARGET_IDS,
  TARGETS,
  THEME_NAMES,
  type EscapeAdapter,
  type TargetId,
  type ThemeName,
} from '../adapters/types.js';
import { typeformAdapter } from '../adapters/typeform.js';
import { uptimerobotAdapter } from '../adapters/uptimerobot.js';
import { AdapterUserCancelledError, stripSurroundingQuotes } from '../adapters/utils.js';
import { hydrateProject, type NotificationConfig } from '../scaffold/hydrate.js';
import { assertWritableDirectory, formatNextStepCommands } from './wrangler.js';

export interface EscapeCommandOptions {
  out?: string;
  name?: string;
  adminPath?: string;
  adminToken?: string;
  notifications?: NotificationConfig;
  theme?: string;
  csv?: string;
  file?: string;
  demo?: boolean;
  fresh?: boolean;
  allowOverwrite?: boolean;
}

export interface EscapeCommandResult {
  outDir: string;
  adminPath: string;
  adminToken: string;
  cancelled?: boolean;
}

const ADAPTER_REGISTRY: Record<TargetId, EscapeAdapter<any>> = {
  linktree: linktreeAdapter,
  typeform: typeformAdapter,
  bitly: bitlyAdapter,
  uptimerobot: uptimerobotAdapter,
  calendly: calendlyAdapter,
};

export function getAdapter(target: TargetId): EscapeAdapter<any> {
  return ADAPTER_REGISTRY[target];
}

export async function runEscapeCommand(
  rawTarget: string,
  options: EscapeCommandOptions = {},
): Promise<EscapeCommandResult> {
  if (!isTargetId(rawTarget)) {
    throw new Error(
      `Unknown target "${rawTarget}". Supported targets: ${TARGET_IDS.join(', ')}.`,
    );
  }

  const theme: ThemeName = options.theme
    ? isThemeName(options.theme)
      ? options.theme
      : (() => {
          throw new Error(
            `Unknown theme "${options.theme}". Supported themes: ${THEME_NAMES.join(', ')}.`,
          );
        })()
    : 'midnight-dark';

  const adapter = getAdapter(rawTarget);
  const meta = TARGETS[rawTarget];
  const outDir = path.resolve(options.out ?? `./ihatesaas-${rawTarget}`);
  await assertWritableDirectory(outDir);
  if (!options.allowOverwrite && existsSync(path.join(outDir, 'wrangler.toml'))) {
    throw new Error(
      `Existing project detected at "${outDir}". Move/back it up first or pass --out <new-folder> so your existing config and seed data are not overwritten.`,
    );
  }
  const rawFilePath = options.csv ?? options.file;
  const filePath = rawFilePath ? stripSurroundingQuotes(rawFilePath) : undefined;
  const warnings: string[] = [];
  const infos: string[] = [];

  intro(
    `${pc.bold(pc.green('ihatesaas'))} ${pc.dim('→')} Escaping ${pc.bold(meta.displayName)} (${meta.typicalPriceRange} → $0/mo)`,
  );

  let data: unknown;
  try {
    data = await adapter.extract({
      demo: Boolean(options.demo),
      fresh: Boolean(options.fresh),
      filePath,
      theme,
      outDir,
      onWarn: (msg) => warnings.push(msg),
      onInfo: (msg) => infos.push(msg),
    });
  } catch (err) {
    if (err instanceof AdapterUserCancelledError) {
      cancel('Escape cancelled.');
      return {
        outDir,
        adminPath: options.adminPath ?? 'admin',
        adminToken: options.adminToken ?? '',
        cancelled: true,
      };
    }
    throw err;
  }

  for (const w of warnings) {
    console.log(pc.yellow(`! ${w}`));
  }
  for (const info of infos) {
    console.log(pc.dim(`  ${info}`));
  }

  const seedSql = adapter.toSeedSql(data);
  const assets = adapter.getAssets ? adapter.getAssets(data) : undefined;
  const icalUrl =
    rawTarget === 'calendly' ? (data as CalendlyData).icalUrl : undefined;

  const result = await hydrateProject({
    target: rawTarget,
    outDir,
    workerName: options.name,
    adminPath: options.adminPath,
    adminToken: options.adminToken,
    notifications: options.notifications,
    theme,
    seedSql,
    assets,
    icalUrl,
  });

  const summary = adapter.summarize
    ? adapter.summarize(data)
    : `Scaffolded ${adapter.displayName} replacement`;

  console.log('');
  console.log(pc.green(`✓ ${summary}`));
  console.log(pc.dim(`  Directory:      ${result.outDir}`));
  console.log(pc.dim(`  Admin path:     /${result.adminPath}`));
  console.log(`  Admin password: ${pc.bold(result.adminToken)} ${pc.dim('(saved in .dev.vars)')}`);
  console.log('');
  console.log('');
  console.log(pc.bold('Next steps (run one line at a time):'));
  for (const line of formatNextStepCommands(process.cwd(), result.outDir, 'dev')) {
    console.log(`  ${pc.cyan(line)}`);
  }
  outro('Zero AI dependencies. 100% yours.');
  return {
    outDir: result.outDir,
    adminPath: result.adminPath,
    adminToken: result.adminToken,
  };
}
