import { cancel, intro, isCancel, password, select, text } from '@clack/prompts';
import pc from 'picocolors';
import {
  TARGET_IDS,
  TARGETS,
  type TargetId,
  type ThemeName,
} from '../adapters/types.js';
import {
  generateAdminPath,
  normalizeAdminPath,
  normalizeWorkerName,
} from '../scaffold/hydrate.js';
import { runDeployCommand } from './deploy.js';
import { runDevCommand } from './dev.js';
import { runEscapeCommand } from './escape.js';

export async function runWizardCommand(): Promise<void> {
  intro(
    `${pc.bold(pc.green('ihatesaas'))} ${pc.dim('— Replace paid SaaS with $0/mo Cloudflare Workers + D1')}`,
  );

  const target = await select<TargetId>({
    message: 'Which SaaS tool do you want to replace?',
    options: TARGET_IDS.map((id) => {
      const m = TARGETS[id];
      return {
        value: id,
        label: m.displayName,
        hint: `${m.typicalPriceRange} -> $0/mo`,
      };
    }),
  });
  if (isCancel(target)) {
    cancel('Cancelled.');
    return;
  }

  const setupMode = await select<'migrate' | 'fresh' | 'demo'>({
    message: 'How do you want to set it up?',
    options: [
      {
        value: 'fresh',
        label: 'Start fresh',
        hint: 'Brand new setup with your details (no existing account needed)',
      },
      {
        value: 'migrate',
        label: 'Migrate existing account',
        hint: TARGETS[target].extractionMethod,
      },
      {
        value: 'demo',
        label: 'Preview demo',
        hint: 'Populate with sample data to explore first',
      },
    ],
  });
  if (isCancel(setupMode)) {
    cancel('Cancelled.');
    return;
  }

  let filePath: string | undefined;
  if (setupMode === 'migrate' && target !== 'linktree') {
    const sourceMode = await select<'api' | 'file'>({
      message: `How should we import your ${TARGETS[target].displayName} data?`,
      options: [
        {
          value: 'api',
          label: 'API token / key',
          hint: 'Stays in memory only',
        },
        {
          value: 'file',
          label: 'Local CSV / JSON export file',
          hint: 'No API token needed',
        },
      ],
    });
    if (isCancel(sourceMode)) {
      cancel('Cancelled.');
      return;
    }
    if (sourceMode === 'file') {
      const chosenFile = await text({
        message: 'Path to your exported .csv or .json file',
        placeholder: `./${target}-export.csv`,
        validate: (v) => (v.trim().length === 0 ? 'File path is required.' : undefined),
      });
      if (isCancel(chosenFile)) {
        cancel('Cancelled.');
        return;
      }
      filePath = chosenFile.trim();
    }
  }

  const theme = await select<ThemeName>({
    message: 'Choose a visual theme',
    options: [
      {
        value: 'midnight-dark',
        label: 'Midnight Dark',
        hint: 'Recommended — graphite surfaces, crisp white CTAs',
      },
      {
        value: 'minimal-light',
        label: 'Minimal Light',
        hint: 'Porcelain canvas, Apple / Cal.com clean light UI',
      },
      {
        value: 'paper',
        label: 'Paper',
        hint: 'Warm editorial cream & ink',
      },
    ],
  });
  if (isCancel(theme)) {
    cancel('Cancelled.');
    return;
  }

  const defaultName = TARGETS[target].defaultWorkerName;
  const rawName = await text({
    message: `App URL name (e.g. "${defaultName}" -> https://${defaultName}.<subdomain>.workers.dev)`,
    placeholder: defaultName,
    defaultValue: defaultName,
    validate: (val) => {
      try {
        normalizeWorkerName(val || defaultName);
        return undefined;
      } catch (err) {
        return err instanceof Error ? err.message : 'Invalid Worker name';
      }
    },
  });
  if (isCancel(rawName)) {
    cancel('Cancelled.');
    return;
  }

  const defaultAdminPath = generateAdminPath();
  const rawAdminPath = await text({
    message: 'Admin URL path',
    placeholder: defaultAdminPath,
    defaultValue: defaultAdminPath,
    validate: (val) => {
      try {
        normalizeAdminPath(val || defaultAdminPath);
        return undefined;
      } catch (err) {
        return err instanceof Error ? err.message : 'Invalid admin path';
      }
    },
  });
  if (isCancel(rawAdminPath)) {
    cancel('Cancelled.');
    return;
  }

  const rawAdminPassword = await password({
    message: 'Admin password (press Enter to auto-generate)',
    validate: (val) => {
      const trimmed = val.trim();
      if (trimmed.length > 0 && trimmed.length < 6) {
        return 'Use at least 6 characters, or leave blank to auto-generate.';
      }
      return undefined;
    },
  });
  if (isCancel(rawAdminPassword)) {
    cancel('Cancelled.');
    return;
  }

  const result = await runEscapeCommand(target, {
    fresh: setupMode === 'fresh',
    demo: setupMode === 'demo',
    file: filePath,
    theme,
    name: rawName || defaultName,
    adminPath: rawAdminPath || defaultAdminPath,
    adminToken: rawAdminPassword.trim() || undefined,
  });

  if (result.cancelled) {
    return;
  }

  const nextAction = await select<'deploy' | 'dev' | 'exit'>({
    message: 'What would you like to do next?',
    options: [
      {
        value: 'deploy',
        label: 'Deploy to Cloudflare Workers now ($0.00/mo)',
        hint: 'Auto-creates D1, uploads secrets, and goes live',
      },
      {
        value: 'dev',
        label: 'Preview locally first',
        hint: 'Starts local D1 + Wrangler on http://localhost:8787',
      },
      {
        value: 'exit',
        label: 'Done for now',
        hint: 'Deploy later with "npx ihatesaas deploy"',
      },
    ],
  });
  if (isCancel(nextAction) || nextAction === 'exit') {
    return;
  }

  if (nextAction === 'deploy') {
    await runDeployCommand(result.outDir);
  } else if (nextAction === 'dev') {
    await runDevCommand(result.outDir);
  }
}
