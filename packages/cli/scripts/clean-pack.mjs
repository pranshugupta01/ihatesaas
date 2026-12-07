import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

await rm(path.join(cliDir, 'templates'), { recursive: true, force: true });
await rm(path.join(cliDir, 'README.md'), { force: true });
