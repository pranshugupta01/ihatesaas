import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isCancel, select } from '@clack/prompts';
import pc from 'picocolors';
import { TARGETS } from '../adapters/types.js';
import { renderAsciiReceipt } from '../receipt/render.js';
import { recordDeployment } from '../receipt/store.js';
import {
  assertRuntimeEnvironment,
  ensureProjectDependencies,
  ensureRequiredAssetsDir,
  extractCreatedDatabaseId,
  extractDatabaseIdFromJson,
  extractDeployedUrlFromOutputFile,
  isPlaceholderDatabaseId,
  loadDevVars,
  loadWranglerProject,
  resolveWranglerBin,
  runCommandCapture,
  runCommandInteractive,
  updateWranglerDatabaseId,
} from './wrangler.js';

const SECRET_KEYS = [
  'ADMIN_TOKEN',
  'ADMIN_PATH',
  'NOTIFY_WEBHOOK_URL',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'RESEND_API_KEY',
  'OWNER_EMAIL',
  'ICAL_URL',
] as const;

async function findExistingDatabaseId(
  wrangler: { command: string; baseArgs: string[] },
  projectDir: string,
  databaseName: string,
): Promise<string | null> {
  const infoRes = await runCommandCapture(
    wrangler.command,
    [...wrangler.baseArgs, 'd1', 'info', databaseName, '--json'],
    { cwd: projectDir },
  );
  if (infoRes.code === 0) {
    const id = extractDatabaseIdFromJson(infoRes.stdout, databaseName);
    if (id) return id;
  }

  const listRes = await runCommandCapture(
    wrangler.command,
    [...wrangler.baseArgs, 'd1', 'list', '--json'],
    { cwd: projectDir },
  );
  if (listRes.code === 0) {
    return extractDatabaseIdFromJson(listRes.stdout, databaseName);
  }
  return null;
}

export async function runDeployCommand(dirArg = '.'): Promise<void> {
  const project = await loadWranglerProject(dirArg);
  await assertRuntimeEnvironment();
  await ensureRequiredAssetsDir(project);
  await ensureProjectDependencies(project.dir);
  const wrangler = resolveWranglerBin(project.dir);

  console.log(pc.cyan('Checking Cloudflare Wrangler authentication...'));
  const whoami = await runCommandCapture(
    wrangler.command,
    [...wrangler.baseArgs, 'whoami'],
    { cwd: project.dir },
  );

  if (whoami.code !== 0 || /not authenticated|run.*login/i.test(whoami.stdout + whoami.stderr)) {
    console.log(pc.yellow('Not logged in to Cloudflare. Launching wrangler login...'));
    const loginCode = await runCommandInteractive(
      wrangler.command,
      [...wrangler.baseArgs, 'login'],
      project.dir,
    );
    if (loginCode !== 0) {
      throw new Error('Cloudflare login failed. Run "npx wrangler login" and try again.');
    }
  }

  if (isPlaceholderDatabaseId(project.databaseId)) {
    const localStateDir = path.join(project.dir, '.wrangler', 'state');
    if (existsSync(localStateDir)) {
      console.log('');
      console.log(
        pc.yellow(
          '! Local preview data detected (.wrangler/state). Edits made in local preview are stored only on this computer and are NOT automatically copied to the new Cloudflare D1 database.',
        ),
      );
      if (process.stdin.isTTY && process.stdout.isTTY) {
        const previewChoice = await select<'continue' | 'cancel'>({
          message: 'How would you like to deploy?',
          options: [
            {
              value: 'continue',
              label: 'Deploy initial setup (migrations/0002_seed.sql)',
              hint: 'Recommended — you can edit live data in your admin panel afterward',
            },
            {
              value: 'cancel',
              label: 'Cancel for now',
              hint: 'Review or export local preview data before deploying',
            },
          ],
        });
        if (isCancel(previewChoice) || previewChoice === 'cancel') {
          console.log(pc.dim('Deploy cancelled. No remote resources were created.'));
          return;
        }
      }
    }

    console.log(pc.cyan(`Provisioning D1 database "${project.databaseName}"...`));
    const createRes = await runCommandCapture(
      wrangler.command,
      [...wrangler.baseArgs, 'd1', 'create', project.databaseName],
      { cwd: project.dir },
    );
    const combined = `${createRes.stdout}\n${createRes.stderr}`;
    let databaseId = createRes.code === 0 ? extractCreatedDatabaseId(combined) : null;

    if (!databaseId && /already exists/i.test(combined)) {
      const existingId = await findExistingDatabaseId(wrangler, project.dir, project.databaseName);
      if (existingId) {
        console.log(
          pc.yellow(
            `! A remote D1 database named "${project.databaseName}" (${existingId}) already exists in this Cloudflare account.`,
          ),
        );
        if (process.stdin.isTTY && process.stdout.isTTY) {
          const reuseChoice = await select<'reuse' | 'cancel'>({
            message: `Reuse existing database "${project.databaseName}"?`,
            options: [
              {
                value: 'cancel',
                label: 'Cancel (recommended if this is a different app)',
                hint: 'Pick a unique Worker name so each app has its own database',
              },
              {
                value: 'reuse',
                label: `Reuse ${project.databaseName} (${existingId})`,
                hint: 'Only choose this if it already belongs to this app',
              },
            ],
          });
          if (isCancel(reuseChoice) || reuseChoice === 'cancel') {
            throw new Error(
              `Cancelled before touching existing D1 database "${project.databaseName}". Change "database_name" in wrangler.toml or scaffold with a unique --name.`,
            );
          }
        }
        databaseId = existingId;
        console.log(pc.dim(`  Reusing existing D1 database (${databaseId})`));
      }
    }

    if (!databaseId) {
      throw new Error(
        `Failed to create D1 database "${project.databaseName}":\n${combined}`,
      );
    }
    await updateWranglerDatabaseId(project.tomlPath, databaseId);
    console.log(pc.green(`✓ Bound D1 database (${databaseId}) in wrangler.toml`));
  }

  console.log(pc.cyan(`Applying remote D1 migrations for ${project.databaseName}...`));
  const remoteMigrate = await runCommandCapture(
    wrangler.command,
    [...wrangler.baseArgs, 'd1', 'migrations', 'apply', project.databaseName, '--remote', '-y'],
    { cwd: project.dir },
  );
  if (remoteMigrate.code !== 0) {
    throw new Error(
      `Failed to apply remote D1 migrations:\n${remoteMigrate.stderr || remoteMigrate.stdout}`,
    );
  }
  console.log(pc.green('✓ Remote D1 migrations applied'));

  const devVars = await loadDevVars(project.dir);
  const secretsPayload: Record<string, string> = {};
  for (const key of SECRET_KEYS) {
    const val = devVars[key];
    if (val) secretsPayload[key] = val;
  }

  const secretKeysToUpload = Object.keys(secretsPayload);
  let tempSecretsFile: string | null = null;
  const tempOutputFile = path.join(
    os.tmpdir(),
    `ihatesaas-wrangler-out-${crypto.randomUUID()}.ndjson`,
  );

  try {
    const deployArgs = [...wrangler.baseArgs, 'deploy'];
    if (secretKeysToUpload.length > 0) {
      tempSecretsFile = path.join(
        os.tmpdir(),
        `ihatesaas-secrets-${crypto.randomUUID()}.json`,
      );
      await writeFile(tempSecretsFile, JSON.stringify(secretsPayload), {
        encoding: 'utf8',
        mode: 0o600,
      });
      deployArgs.push('--secrets-file', tempSecretsFile);
      console.log(
        pc.cyan(
          `Deploying "${project.name}" + ${secretKeysToUpload.length} secret(s) (${secretKeysToUpload.join(', ')}) to Cloudflare...`,
        ),
      );
    } else {
      console.log(pc.cyan(`Deploying "${project.name}" to Cloudflare...`));
    }
    console.log(
      pc.dim(
        `  Note: On a new Cloudflare account, enter a handle if asked for a subdomain (e.g. "alex" -> https://${project.name}.alex.workers.dev).`,
      ),
    );

    const deployCode = await runCommandInteractive(wrangler.command, deployArgs, project.dir, {
      WRANGLER_OUTPUT_FILE_PATH: tempOutputFile,
    });
    if (deployCode !== 0) {
      throw new Error(`Wrangler deploy failed (exit ${deployCode}).`);
    }

    const outputFileText = existsSync(tempOutputFile)
      ? await readFile(tempOutputFile, 'utf8').catch(() => '')
      : '';
    const deployedUrl = extractDeployedUrlFromOutputFile(outputFileText);
    const adminSlug = (devVars.ADMIN_PATH || 'admin').replace(/^\/+/, '');
    if (!deployedUrl) {
      console.log(
        pc.yellow(
          '✓ Deploy finished, but could not verify the exact workers.dev URL from Wrangler output.',
        ),
      );
      console.log(
        pc.dim(
          '  Copy your live URL shown above (including your account subdomain), then open /' +
            adminSlug +
            ' to manage your app.',
        ),
      );
      if (devVars.ADMIN_TOKEN) {
        console.log(`  Admin password: ${pc.bold(devVars.ADMIN_TOKEN)}`);
      }
      return;
    }

    console.log(pc.green(`✓ Deployed live at ${pc.bold(deployedUrl)}`));
    console.log(`  Admin URL:      ${pc.bold(`${deployedUrl}/${adminSlug}`)}`);
    if (devVars.ADMIN_TOKEN) {
      console.log(`  Admin password: ${pc.bold(devVars.ADMIN_TOKEN)}`);
    }

    try {
      const checkRes = await fetch(deployedUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      });
      console.log(pc.dim(`  Live check: HTTP ${checkRes.status} (${deployedUrl})`));
    } catch {
      console.log(
        pc.dim(
          '  Note: DNS for a brand-new workers.dev subdomain can take 1-2 minutes to respond.',
        ),
      );
    }

    if (project.target) {
      const meta = TARGETS[project.target];
      const entries = await recordDeployment({
        target: project.target,
        displayName: meta.displayName,
        monthlyCostUsd: meta.defaultMonthlyCostUsd,
        deployedUrl,
        outDir: project.dir,
      });

      console.log('');
      console.log(renderAsciiReceipt(entries));
      console.log('');
      console.log(pc.bold('Optional Custom Domain ($0.00/mo on Cloudflare):'));
      console.log(
        pc.dim(
          `  Cloudflare Dashboard → Workers & Pages → ${project.name} → Settings → Domains & Routes → Add "${meta.subdomainHint}"`,
        ),
      );
    }
  } finally {
    if (tempSecretsFile) {
      await rm(tempSecretsFile, { force: true }).catch(() => {});
    }
    await rm(tempOutputFile, { force: true }).catch(() => {});
  }
}
