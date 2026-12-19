import { isCancel, select } from '@clack/prompts';
import pc from 'picocolors';
import type { TargetId } from '../adapters/types.js';
import { runDeployCommand } from './deploy.js';
import {
  assertRuntimeEnvironment,
  ensureProjectDependencies,
  ensureRequiredAssetsDir,
  findFreePort,
  formatNextStepCommands,
  loadDevVars,
  loadWranglerProject,
  resolveWranglerBin,
  runCommandCapture,
  runCommandInteractive,
} from './wrangler.js';

const PREFERRED_PORTS: Record<TargetId, number> = {
  linktree: 8787,
  typeform: 8788,
  bitly: 8789,
  uptimerobot: 8790,
  calendly: 8791,
};

export function getPreferredDevPort(target: TargetId | null): number {
  return target ? PREFERRED_PORTS[target] : 8787;
}

export async function runDevCommand(
  dirArg = '.',
  options: { skipPostPrompt?: boolean } = {},
): Promise<void> {
  const project = await loadWranglerProject(dirArg);
  await assertRuntimeEnvironment();
  await ensureRequiredAssetsDir(project);
  await ensureProjectDependencies(project.dir);
  const wrangler = resolveWranglerBin(project.dir);

  console.log(pc.cyan(`Applying local D1 migrations for ${project.databaseName}...`));
  const migrate = await runCommandCapture(
    wrangler.command,
    [...wrangler.baseArgs, 'd1', 'migrations', 'apply', project.databaseName, '--local', '-y'],
    { cwd: project.dir },
  );

  if (migrate.code !== 0) {
    console.error(pc.red('Failed to apply local D1 migrations:'));
    console.error(migrate.stderr || migrate.stdout);
    process.exitCode = 1;
    return;
  }

  const devVars = await loadDevVars(project.dir);
  const adminSlug = (devVars.ADMIN_PATH || 'admin').replace(/^\/+/, '');
  const preferredPort = getPreferredDevPort(project.target);
  const port = await findFreePort(preferredPort);
  const inspectorPort = await findFreePort(9229 + (port - 8787));

  if (port !== preferredPort) {
    console.log(
      pc.yellow(`Port ${preferredPort} is already in use — starting local preview on port ${port}.`),
    );
  }

  console.log('');
  console.log(pc.green('✓ Local preview ready (visible only on this computer)'));
  console.log(`  Public URL:     ${pc.bold(`http://127.0.0.1:${port}`)}`);
  console.log(`  Admin URL:      ${pc.bold(`http://127.0.0.1:${port}/${adminSlug}`)}`);
  if (devVars.ADMIN_TOKEN) {
    console.log(`  Admin password: ${pc.bold(devVars.ADMIN_TOKEN)}`);
  }
  console.log(
    pc.dim('  Note: Changes made in this local preview stay on your computer until production data import is run.'),
  );
  console.log(
    pc.dim(
      process.platform === 'win32'
        ? '  Press x to stop cleanly (Ctrl+C can leave workerd running on Windows).'
        : '  Press x or Ctrl+C when you are ready to stop the preview.',
    ),
  );
  console.log('');

  const exitCode = await runCommandInteractive(
    wrangler.command,
    [
      ...wrangler.baseArgs,
      'dev',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--inspector-port',
      String(inspectorPort),
    ],
    project.dir,
  );
  if (exitCode !== 0 && exitCode !== 130) {
    process.exitCode = exitCode;
    return;
  }

  if (options.skipPostPrompt || !process.stdin.isTTY || !process.stdout.isTTY) {
    return;
  }

  console.log('');
  const next = await select<'deploy' | 'resume' | 'exit'>({
    message: 'Local preview stopped. What would you like to do next?',
    options: [
      {
        value: 'deploy',
        label: 'Deploy to Cloudflare Workers now ($0.00/mo)',
        hint: 'Creates a live public URL anyone can visit',
      },
      {
        value: 'resume',
        label: 'Resume local preview',
        hint: 'Starts the local preview server again',
      },
      {
        value: 'exit',
        label: 'Done for now',
        hint: 'Print commands to preview or deploy later',
      },
    ],
  });

  if (isCancel(next) || next === 'exit') {
    console.log('');
    console.log(pc.bold('Next steps (run one line at a time):'));
    for (const line of formatNextStepCommands(process.cwd(), project.dir, 'deploy')) {
      console.log(`  ${pc.cyan(line)}`);
    }
    return;
  }

  if (next === 'resume') {
    await runDevCommand(project.dir, options);
  } else if (next === 'deploy') {
    await runDeployCommand(project.dir);
  }
}
