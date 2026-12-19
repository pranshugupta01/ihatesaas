import { existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cancel, intro, isCancel, password, select, text } from '@clack/prompts';
import pc from 'picocolors';
import {
  TARGET_IDS,
  TARGETS,
  type TargetId,
  type ThemeName,
} from '../adapters/types.js';
import { sanitizeHttpUrl, stripSurroundingQuotes } from '../adapters/utils.js';
import {
  generateAdminPath,
  normalizeAdminPath,
  normalizeWorkerName,
  type NotificationConfig,
} from '../scaffold/hydrate.js';
import { runDeleteCommand } from './delete.js';
import { runDeployCommand } from './deploy.js';
import { runDevCommand } from './dev.js';
import { runEscapeCommand } from './escape.js';
import {
  assertRuntimeEnvironment,
  canWriteToDirectory,
  discoverExistingProjects,
  type ExistingProjectInfo,
} from './wrangler.js';

async function promptExistingProjectAction(project: ExistingProjectInfo): Promise<void> {
  const folder = path.basename(project.dir);
  const label = project.target ? `${TARGETS[project.target].displayName} (${folder})` : folder;
  const action = await select<'dev' | 'deploy' | 'delete' | 'exit'>({
    message: `Open ${label} — what would you like to do?`,
    options: [
      {
        value: 'dev',
        label: 'Preview locally',
        hint: 'Starts your saved local preview on your computer',
      },
      {
        value: 'deploy',
        label: project.isDeployed
          ? 'Deploy / update live on Cloudflare ($0.00/mo)'
          : 'Deploy to Cloudflare Workers now ($0.00/mo)',
        hint: project.isDeployed
          ? 'Updates your existing live app (keeps database intact)'
          : 'Creates a live public URL anyone can visit',
      },
      {
        value: 'delete',
        label: 'Delete app',
        hint: 'Delete everything or choose Worker, D1, local folder, or receipt',
      },
      {
        value: 'exit',
        label: 'Exit',
      },
    ],
  });
  if (isCancel(action) || action === 'exit') return;
  if (action === 'deploy') {
    await runDeployCommand(project.dir);
  } else if (action === 'delete') {
    await runDeleteCommand(project.dir);
  } else {
    await runDevCommand(project.dir);
  }
}

export async function runWizardCommand(): Promise<void> {
  intro(
    `${pc.bold(pc.green('ihatesaas'))} ${pc.dim('— Replace paid SaaS with $0/mo Cloudflare Workers + D1')}`,
  );
  await assertRuntimeEnvironment();

  let baseDir = process.cwd();
  const initialProjects = await discoverExistingProjects(baseDir);
  if (initialProjects.length === 1 && initialProjects[0]!.isCurrentDir) {
    await promptExistingProjectAction(initialProjects[0]!);
    return;
  }

  if (initialProjects.length > 0) {
    const pick = await select<string>({
      message: 'Existing apps found — resume one or set up a new tool?',
      options: [
        ...initialProjects.map((p) => {
          const folder = path.basename(p.dir);
          const toolName = p.target ? TARGETS[p.target].displayName : p.name;
          return {
            value: p.dir,
            label: `${folder} (${toolName})`,
            hint: p.isDeployed ? 'Deployed — preview or update live' : 'Local — preview or deploy live',
          };
        }),
        {
          value: '__new__',
          label: 'Set up a new SaaS replacement',
          hint: 'Linktree, Typeform, Bitly, UptimeRobot, or Calendly',
        },
      ],
    });
    if (isCancel(pick)) {
      cancel('Cancelled.');
      return;
    }
    if (pick !== '__new__') {
      const selected = initialProjects.find((p) => p.dir === pick);
      if (selected) {
        await promptExistingProjectAction(selected);
        return;
      }
    }
  }
  if (!(await canWriteToDirectory(baseDir))) {
    const suggestedDir = path.join(os.homedir(), 'ihatesaas-apps');
    console.log(
      pc.yellow(
        `! Current folder (${baseDir}) is not writable. Let's pick another folder before setup starts.`,
      ),
    );
    const chosenDir = await text({
      message: 'Where should we save your app folder?',
      placeholder: suggestedDir,
      defaultValue: suggestedDir,
      validate: (val) => {
        const cleaned = stripSurroundingQuotes(val);
        return cleaned.length === 0 ? 'Please enter a writable folder path.' : undefined;
      },
    });
    if (isCancel(chosenDir)) {
      cancel('Cancelled.');
      return;
    }
    baseDir = path.resolve(stripSurroundingQuotes(chosenDir));
    if (!(await canWriteToDirectory(baseDir))) {
      throw new Error(
        `Cannot write to "${baseDir}". Choose a writable folder (for example your Documents or Desktop folder).`,
      );
    }
  }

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

  let outDir = path.join(baseDir, `ihatesaas-${target}`);
  let allowOverwrite = false;
  if (existsSync(path.join(outDir, 'wrangler.toml'))) {
    let suffix = 2;
    while (existsSync(path.join(baseDir, `ihatesaas-${target}-${suffix}`))) {
      suffix += 1;
    }
    const altDir = path.join(baseDir, `ihatesaas-${target}-${suffix}`);
    const existingAction = await select<'open' | 'new-folder' | 'backup' | 'cancel'>({
      message: `An existing project was found at ${outDir}. What should we do?`,
      options: [
        {
          value: 'open',
          label: 'Use existing project',
          hint: 'Skip setup and jump to preview / deploy',
        },
        {
          value: 'new-folder',
          label: `Create a new folder (${path.basename(altDir)})`,
          hint: 'Keeps your existing project untouched',
        },
        {
          value: 'backup',
          label: 'Back up existing folder and recreate',
          hint: 'Renames old folder to .backup-<timestamp>',
        },
        {
          value: 'cancel',
          label: 'Cancel',
        },
      ],
    });
    if (isCancel(existingAction) || existingAction === 'cancel') {
      cancel('Cancelled.');
      return;
    }
    if (existingAction === 'open') {
      const openAction = await select<'dev' | 'deploy' | 'exit'>({
        message: 'What would you like to do with the existing project?',
        options: [
          { value: 'dev', label: 'Preview locally' },
          { value: 'deploy', label: 'Deploy to Cloudflare Workers' },
          { value: 'exit', label: 'Cancel' },
        ],
      });
      if (isCancel(openAction) || openAction === 'exit') return;
      if (openAction === 'deploy') {
        await runDeployCommand(outDir);
      } else {
        await runDevCommand(outDir);
      }
      return;
    }
    if (existingAction === 'new-folder') {
      outDir = altDir;
    } else if (existingAction === 'backup') {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const backupDir = `${outDir}.backup-${stamp}`;
      await rename(outDir, backupDir);
      console.log(pc.dim(`  Backed up previous folder to ${backupDir}`));
      allowOverwrite = true;
    }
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
        message: 'Path to your exported .csv or .json file (quotes are fine)',
        placeholder: `./${target}-export.csv`,
        validate: (v) => {
          const cleaned = stripSurroundingQuotes(v);
          if (cleaned.length === 0) return 'File path is required.';
          if (!existsSync(cleaned)) return `File not found: ${cleaned}`;
          return undefined;
        },
      });
      if (isCancel(chosenFile)) {
        cancel('Cancelled.');
        return;
      }
      filePath = stripSurroundingQuotes(chosenFile);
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

  let notifications: NotificationConfig | undefined;
  if (target === 'calendly' || target === 'typeform' || target === 'uptimerobot') {
    const channel = await select<'skip' | 'email' | 'telegram' | 'webhook'>({
      message: 'Notifications (optional — get alerted on new bookings / events)',
      options: [
        {
          value: 'skip',
          label: 'Skip for now',
          hint: 'Check entries anytime in your admin dashboard',
        },
        {
          value: 'email',
          label: 'Email (Resend free tier)',
          hint: 'Emails you on every new booking / submission / alert',
        },
        {
          value: 'telegram',
          label: 'Telegram Bot',
          hint: 'Instant Telegram DM via Bot Token + Chat ID',
        },
        {
          value: 'webhook',
          label: 'Discord / Slack Webhook',
          hint: 'Posts updates to any webhook URL',
        },
      ],
    });
    if (isCancel(channel)) {
      cancel('Cancelled.');
      return;
    }

    if (channel === 'email') {
      const ownerEmail = await text({
        message: 'Your email address to receive notifications',
        placeholder: 'you@gmail.com',
        validate: (v) =>
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? undefined : 'Enter a valid email.',
      });
      if (isCancel(ownerEmail)) {
        cancel('Cancelled.');
        return;
      }
      const resendKey = await password({
        message: 'Resend API Key (from resend.com/api-keys)',
        validate: (v) => (v.trim().length > 0 ? undefined : 'API key is required.'),
      });
      if (isCancel(resendKey)) {
        cancel('Cancelled.');
        return;
      }
      notifications = {
        ownerEmail: ownerEmail.trim(),
        resendApiKey: resendKey.trim(),
      };
    } else if (channel === 'telegram') {
      const botToken = await password({
        message: 'Telegram Bot Token (from @BotFather)',
        validate: (v) => (v.trim().length > 0 ? undefined : 'Bot token is required.'),
      });
      if (isCancel(botToken)) {
        cancel('Cancelled.');
        return;
      }
      const chatId = await text({
        message: 'Telegram Chat ID',
        placeholder: '123456789',
        validate: (v) => (v.trim().length > 0 ? undefined : 'Chat ID is required.'),
      });
      if (isCancel(chatId)) {
        cancel('Cancelled.');
        return;
      }
      notifications = {
        telegramBotToken: botToken.trim(),
        telegramChatId: chatId.trim(),
      };
    } else if (channel === 'webhook') {
      const webhookUrl = await text({
        message: 'Discord / Slack / Webhook URL',
        placeholder: 'https://discord.com/api/webhooks/...',
        validate: (v) =>
          sanitizeHttpUrl(v) ? undefined : 'Enter a valid http:// or https:// webhook URL.',
      });
      if (isCancel(webhookUrl)) {
        cancel('Cancelled.');
        return;
      }
      notifications = {
        notifyWebhookUrl: sanitizeHttpUrl(webhookUrl) ?? undefined,
      };
    }
  }

  const result = await runEscapeCommand(target, {
    out: outDir,
    allowOverwrite,
    fresh: setupMode === 'fresh',
    demo: setupMode === 'demo',
    file: filePath,
    theme,
    name: rawName || defaultName,
    adminPath: rawAdminPath || defaultAdminPath,
    adminToken: rawAdminPassword.trim() || undefined,
    notifications,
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
        hint: 'Starts a local-only preview server on your computer',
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
