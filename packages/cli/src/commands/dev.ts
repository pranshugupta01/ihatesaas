import pc from 'picocolors';
import {
  ensureProjectDependencies,
  loadWranglerProject,
  resolveWranglerBin,
  runCommandCapture,
  runCommandInteractive,
} from './wrangler.js';

export async function runDevCommand(dirArg = '.'): Promise<void> {
  const project = await loadWranglerProject(dirArg);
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

  console.log('');
  console.log(pc.green('✓ Local D1 database ready'));
  console.log(`  Public URL: ${pc.bold('http://localhost:8787')}`);
  console.log(`  Admin URL:  ${pc.bold('http://localhost:8787/admin')}`);
  console.log('');

  const exitCode = await runCommandInteractive(
    wrangler.command,
    [...wrangler.baseArgs, 'dev', '--port', '8787'],
    project.dir,
  );
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}
