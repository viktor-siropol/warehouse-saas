import { existsSync, readFileSync } from 'node:fs';

import { spawnSync } from 'node:child_process';

import path from 'node:path';
import { readMigrationContract } from './migration-contract.mjs';

function findPrismaCli(apiDirectory, taskRoot) {
  const candidates = [
    path.join(apiDirectory, 'node_modules', 'prisma', 'package.json'),

    path.join(taskRoot, 'node_modules', 'prisma', 'package.json'),
  ];

  for (const packageJsonPath of candidates) {
    if (!existsSync(packageJsonPath)) {
      continue;
    }

    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));

    const bin =
      typeof packageJson.bin === 'string'
        ? packageJson.bin
        : packageJson.bin?.prisma;

    if (!bin) {
      continue;
    }

    const cliPath = path.resolve(path.dirname(packageJsonPath), bin);

    if (existsSync(cliPath)) {
      return cliPath;
    }
  }

  throw new Error(
    [
      'Prisma CLI executable was not found.',
      `Checked: ${candidates.join(', ')}`,
    ].join(' '),
  );
}

function runPrisma(apiDirectory, prismaCli, command) {
  const result = spawnSync(process.execPath,
    [prismaCli, 'migrate', command, '--config', 'prisma7.config.ts'],
    { cwd: apiDirectory, env: process.env, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Prisma migrate ${command} failed with exit code ${result.status}`);
}

export async function handler(event = {}) {
  const taskRoot = process.env.LAMBDA_TASK_ROOT ?? '/var/task';
  const apiDirectory = path.join(taskRoot, 'apps', 'api');
  const mode = event.mode ?? 'status';
  if (mode !== 'deploy' && mode !== 'status') throw new Error('Unknown migration mode');
  const contract = readMigrationContract(path.join(apiDirectory, 'prisma', 'migrations'));
  if (mode === 'deploy' && (event.expectedFingerprint !== contract.migrationFingerprint ||
      event.expectedCount !== contract.migrationCount)) {
    throw new Error('Migration image does not match the approved migration contract');
  }
  const prismaCli = findPrismaCli(apiDirectory, taskRoot);
  if (mode === 'deploy') runPrisma(apiDirectory, prismaCli, 'deploy');
  runPrisma(apiDirectory, prismaCli, 'status');
  console.log('Production migration status verified');
  return { status: 'ok', mode, ...contract };
}
