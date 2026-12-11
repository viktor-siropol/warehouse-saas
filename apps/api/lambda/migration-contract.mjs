import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export function readMigrationContract(directory) {
  const names = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const digest = createHash('sha256');
  for (const name of names) {
    if (!/^\d{14}_[a-z0-9_]+$/.test(name)) throw new Error('Unexpected migration directory: ' + name);
    const bytes = readFileSync(path.join(directory, name, 'migration.sql'));
    digest.update(name + '\n' + createHash('sha256').update(bytes).digest('hex') + '\n');
  }
  return { migrationCount: names.length, migrationFingerprint: digest.digest('hex') };
}
