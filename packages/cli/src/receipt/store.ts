import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { TARGET_IDS, type TargetId } from '../adapters/types.js';

const ReceiptEntrySchema = z.object({
  id: z.string().min(1),
  target: z.enum(TARGET_IDS),
  displayName: z.string().min(1),
  monthlyCostUsd: z.number().nonnegative(),
  deployedUrl: z.string().min(1),
  outDir: z.string().optional(),
  deployedAt: z.string().min(1),
});

export type ReceiptEntry = z.infer<typeof ReceiptEntrySchema>;

const HistoryFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(ReceiptEntrySchema),
});

export function getHistoryFilePath(): string {
  const baseDir = process.env.IHATESAAS_HOME
    ? path.resolve(process.env.IHATESAAS_HOME)
    : path.join(os.homedir(), '.ihatesaas');
  return path.join(baseDir, 'history.json');
}

export async function loadReceiptHistory(): Promise<ReceiptEntry[]> {
  const filePath = getHistoryFilePath();
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = HistoryFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return [];
    }
    return parsed.data.entries;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    return [];
  }
}

export interface RecordDeploymentInput {
  target: TargetId;
  displayName: string;
  monthlyCostUsd: number;
  deployedUrl: string;
  outDir?: string;
  deployedAt?: string;
}

export async function recordDeployment(
  input: RecordDeploymentInput,
): Promise<ReceiptEntry[]> {
  const filePath = getHistoryFilePath();
  await mkdir(path.dirname(filePath), { recursive: true });

  const entries = await loadReceiptHistory();
  const entry: ReceiptEntry = {
    id: `${input.target}:${input.deployedUrl}`,
    target: input.target,
    displayName: input.displayName,
    monthlyCostUsd: input.monthlyCostUsd,
    deployedUrl: input.deployedUrl,
    outDir: input.outDir,
    deployedAt: input.deployedAt ?? new Date().toISOString(),
  };

  const existingIndex = entries.findIndex(
    (item) => item.target === entry.target && item.deployedUrl === entry.deployedUrl,
  );
  if (existingIndex >= 0) {
    entries[existingIndex] = entry;
  } else {
    entries.push(entry);
  }

  await writeFile(
    filePath,
    JSON.stringify({ version: 1, entries }, null, 2) + '\n',
    'utf8',
  );
  return entries;
}

export async function removeDeployment(input: {
  outDir: string;
}): Promise<{ removed: number; remaining: ReceiptEntry[] }> {
  const filePath = getHistoryFilePath();
  const entries = await loadReceiptHistory();
  if (entries.length === 0) {
    return { removed: 0, remaining: [] };
  }

  const targetDir = path.resolve(input.outDir);
  const remaining = entries.filter(
    (entry) => !entry.outDir || path.resolve(entry.outDir) !== targetDir,
  );
  const removed = entries.length - remaining.length;

  if (removed > 0) {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify({ version: 1, entries: remaining }, null, 2) + '\n',
      'utf8',
    );
  }
  return { removed, remaining };
}
