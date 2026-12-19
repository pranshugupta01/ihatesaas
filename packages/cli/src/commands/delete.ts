import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cancel, isCancel, multiselect, select, text } from '@clack/prompts';
import pc from 'picocolors';
import { removeDeployment } from '../receipt/store.js';
import {
  assertRuntimeEnvironment,
  isPlaceholderDatabaseId,
  loadWranglerProject,
  resolveWranglerBin,
  runCommandCapture,
  runCommandInteractive,
} from './wrangler.js';

type DeletePart = 'worker' | 'database' | 'local' | 'receipt';

export function isSafeToDeleteDir(
  targetDir: string,
  cwd = process.cwd(),
  homeDir = os.homedir(),
): boolean {
  const resolvedTarget = path.resolve(targetDir);
  const resolvedRoot = path.parse(resolvedTarget).root;
  const resolvedHome = path.resolve(homeDir);
  const resolvedCwd = path.resolve(cwd);

  if (resolvedTarget === resolvedRoot || resolvedTarget === resolvedHome) {
    return false;
  }
  if (
    resolvedCwd === resolvedTarget ||
    resolvedCwd.startsWith(resolvedTarget + path.sep)
  ) {
    return false;
  }
  return true;
}

function isNotFoundOutput(text: string): boolean {
  return /10090|does not exist|not found|could not find|unknown worker|no such/i.test(text);
}

export async function runDeleteCommand(dirArg = '.'): Promise<void> {
  const project = await loadWranglerProject(dirArg);
  const hasRemoteDb = !isPlaceholderDatabaseId(project.databaseId);

  const scope = await select<'all' | 'custom' | 'cancel'>({
    message: `What do you want to delete for "${project.name}"?`,
    options: [
      {
        value: 'custom',
        label: 'Choose specific parts to delete',
        hint: 'Pick Worker, D1 database, local folder, or receipt individually',
      },
      {
        value: 'all',
        label: 'Delete everything',
        hint: hasRemoteDb
          ? 'Cloudflare Worker + D1 database + local folder + receipt'
          : 'Cloudflare Worker (if any) + local folder + receipt',
      },
      {
        value: 'cancel',
        label: 'Cancel',
      },
    ],
  });

  if (isCancel(scope) || scope === 'cancel') {
    cancel('Nothing deleted.');
    return;
  }

  let selected: DeletePart[];
  if (scope === 'all') {
    selected = hasRemoteDb
      ? ['worker', 'database', 'local', 'receipt']
      : ['worker', 'local', 'receipt'];
  } else {
    const partOptions: Array<{ value: DeletePart; label: string; hint: string }> = [
      {
        value: 'worker',
        label: `Cloudflare Worker (${project.name})`,
        hint: 'Removes the live public URL from Cloudflare',
      },
      {
        value: 'database',
        label: `Cloudflare D1 database (${project.databaseName})`,
        hint: hasRemoteDb
          ? 'Permanently deletes all remote saved data'
          : 'Not deployed yet (no database_id bound)',
      },
      {
        value: 'local',
        label: `Local project folder (${project.dir})`,
        hint: 'Deletes code, .dev.vars, and local preview data on this computer',
      },
      {
        value: 'receipt',
        label: 'Kill Receipt history entry',
        hint: 'Removes this app from ~/.ihatesaas/history.json',
      },
    ];
    const picked = await multiselect<DeletePart>({
      message: 'Select parts to delete (Space to toggle, Enter to continue)',
      options: partOptions,
      required: true,
    });
    if (isCancel(picked)) {
      cancel('Nothing deleted.');
      return;
    }
    selected = picked;
  }

  const labels: Record<DeletePart, string> = {
    worker: `Cloudflare Worker: ${project.name}`,
    database: `Cloudflare D1 database: ${project.databaseName}`,
    local: `Local folder: ${project.dir}`,
    receipt: 'Kill Receipt history entry',
  };

  console.log('');
  console.log(pc.yellow('Will permanently delete:'));
  for (const part of selected) {
    console.log(`  - ${labels[part]}`);
  }
  console.log('');

  const confirmName = await text({
    message: `Type "${project.name}" to confirm deletion`,
    placeholder: project.name,
    validate: (val) =>
      val.trim() === project.name
        ? undefined
        : `Please type "${project.name}" exactly (or press Esc/Ctrl+C to cancel).`,
  });
  if (isCancel(confirmName)) {
    cancel('Nothing deleted.');
    return;
  }

  const needsCloudflare = selected.includes('worker') || selected.includes('database');
  if (needsCloudflare) {
    await assertRuntimeEnvironment();
    const wrangler = resolveWranglerBin(project.dir);

    console.log(pc.cyan('Checking Cloudflare authentication...'));
    const whoami = await runCommandCapture(
      wrangler.command,
      [...wrangler.baseArgs, 'whoami'],
      { cwd: project.dir },
    );
    if (whoami.code !== 0 || /not authenticated|run.*login/i.test(whoami.stdout + whoami.stderr)) {
      console.log(pc.yellow('Not logged in to Cloudflare. Launching login...'));
      const loginCode = await runCommandInteractive(
        wrangler.command,
        [...wrangler.baseArgs, 'login'],
        project.dir,
      );
      if (loginCode !== 0) {
        throw new Error('Cloudflare login failed. Nothing on Cloudflare was deleted.');
      }
    }

    if (selected.includes('worker')) {
      console.log(pc.cyan(`Deleting Cloudflare Worker "${project.name}"...`));
      const res = await runCommandCapture(
        wrangler.command,
        [...wrangler.baseArgs, 'delete', project.name, '--force'],
        { cwd: project.dir },
      );
      const output = `${res.stdout}\n${res.stderr}`;
      if (res.code === 0) {
        console.log(pc.green(`✓ Deleted Worker "${project.name}"`));
      } else if (isNotFoundOutput(output)) {
        console.log(pc.dim(`  Worker "${project.name}" was already deleted or never deployed.`));
      } else {
        console.error(pc.red(`! Failed to delete Worker "${project.name}":\n${output.trim()}`));
      }
    }

    if (selected.includes('database')) {
      if (!hasRemoteDb) {
        console.log(pc.dim(`  Skipping D1 database "${project.databaseName}" (no deployed database_id in wrangler.toml).`));
      } else {
        console.log(pc.cyan(`Deleting Cloudflare D1 database "${project.databaseName}"...`));
        const res = await runCommandCapture(
          wrangler.command,
          [...wrangler.baseArgs, 'd1', 'delete', project.databaseName, '-y'],
          { cwd: project.dir },
        );
        const output = `${res.stdout}\n${res.stderr}`;
        if (res.code === 0) {
          console.log(pc.green(`✓ Deleted D1 database "${project.databaseName}"`));
        } else if (isNotFoundOutput(output)) {
          console.log(pc.dim(`  D1 database "${project.databaseName}" was already deleted.`));
        } else {
          console.error(
            pc.red(`! Failed to delete D1 database "${project.databaseName}":\n${output.trim()}`),
          );
        }
      }
    }
  }

  if (selected.includes('receipt')) {
    const { removed } = await removeDeployment({ outDir: project.dir });
    if (removed > 0) {
      console.log(pc.green(`✓ Removed ${removed} Kill Receipt entry`));
    } else {
      console.log(pc.dim('  No matching Kill Receipt entry found.'));
    }
  }

  if (selected.includes('local')) {
    if (!isSafeToDeleteDir(project.dir)) {
      console.log(
        pc.yellow(
          `! Cannot delete "${project.dir}" while your terminal is inside it (or if it is a root/home directory). Run "cd .." and remove the folder manually.`,
        ),
      );
    } else {
      await rm(project.dir, { recursive: true, force: true });
      console.log(pc.green(`✓ Deleted local folder "${project.dir}"`));
    }
  }

  console.log('');
  console.log(pc.bold('Done.'));
}
