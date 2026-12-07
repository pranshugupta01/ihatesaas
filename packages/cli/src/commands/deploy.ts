import pc from 'picocolors';
import { TARGETS } from '../adapters/types.js';
import { renderAsciiReceipt } from '../receipt/render.js';
import { recordDeployment } from '../receipt/store.js';
import {
  ensureProjectDependencies,
  extractCreatedDatabaseId,
  extractDeployedUrl,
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
  'NOTIFY_WEBHOOK_URL',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'RESEND_API_KEY',
  'OWNER_EMAIL',
  'ICAL_URL',
] as const;

export async function runDeployCommand(dirArg = '.'): Promise<void> {
  const project = await loadWranglerProject(dirArg);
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
    console.log(pc.cyan(`Creating D1 database "${project.databaseName}"...`));
    const createRes = await runCommandCapture(
      wrangler.command,
      [...wrangler.baseArgs, 'd1', 'create', project.databaseName],
      { cwd: project.dir },
    );
    const combined = `${createRes.stdout}\n${createRes.stderr}`;
    const createdId = extractCreatedDatabaseId(combined);
    if (createRes.code !== 0 || !createdId) {
      throw new Error(
        `Failed to create D1 database "${project.databaseName}":\n${combined}`,
      );
    }
    await updateWranglerDatabaseId(project.tomlPath, createdId);
    console.log(pc.green(`✓ Created D1 database (${createdId}) and updated wrangler.toml`));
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
  for (const key of SECRET_KEYS) {
    const val = devVars[key];
    if (!val) continue;
    console.log(pc.cyan(`Uploading secret ${key}...`));
    const secretRes = await runCommandCapture(
      wrangler.command,
      [...wrangler.baseArgs, 'secret', 'put', key],
      { cwd: project.dir, stdinInput: val },
    );
    if (secretRes.code !== 0) {
      throw new Error(
        `Failed to upload secret ${key}:\n${secretRes.stderr || secretRes.stdout}`,
      );
    }
  }

  console.log(pc.cyan('Deploying Worker to Cloudflare...'));
  const deployRes = await runCommandCapture(
    wrangler.command,
    [...wrangler.baseArgs, 'deploy'],
    { cwd: project.dir },
  );
  const deployOutput = `${deployRes.stdout}\n${deployRes.stderr}`;
  if (deployRes.code !== 0) {
    throw new Error(`Wrangler deploy failed:\n${deployOutput}`);
  }

  const deployedUrl = extractDeployedUrl(deployOutput) ?? `https://${project.name}.workers.dev`;
  console.log(pc.green(`✓ Deployed live at ${pc.bold(deployedUrl)}`));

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
}
