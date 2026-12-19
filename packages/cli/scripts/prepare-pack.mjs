import { existsSync } from 'node:fs';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(cliDir, '../..');

const srcTemplates = path.join(repoRoot, 'templates');
const destTemplates = path.join(cliDir, 'templates');

await rm(destTemplates, { recursive: true, force: true });
await cp(srcTemplates, destTemplates, {
  recursive: true,
  filter: (src) =>
    !src.endsWith(`${path.sep}node_modules`) &&
    !src.endsWith(`${path.sep}.wrangler`),
});

const srcReadme = path.join(repoRoot, 'README.md');
const destReadme = path.join(cliDir, 'README.md');
if (existsSync(srcReadme)) {
  const readme = await readFile(srcReadme, 'utf8');
  const rawBase = 'https://raw.githubusercontent.com/pranshugupta01/ihatesaas/main/docs/assets/';
  const npmReadme = readme.replaceAll('src="docs/assets/', `src="${rawBase}`).replaceAll('](docs/assets/', `](${rawBase}`);
  await writeFile(destReadme, npmReadme, 'utf8');
}
