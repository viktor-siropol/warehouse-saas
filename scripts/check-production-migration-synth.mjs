import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(path.resolve('apps/infra/package.json'));
const { App } = require('aws-cdk-lib');
const file = 'apps/infra/src/warehouse-production-stack.ts';
assert.ok(fs.existsSync(file), 'Infrastructure source file not found');
const { WarehouseProductionStack } = await import(pathToFileURL(path.resolve(file)).href);
const account = '111111111111';
const region = 'eu-central-1';
const names = ['api', 'outbox-publisher', 'outbox-worker', 'data-job-worker', 'email-worker'];
const pins = Object.fromEntries(names.map((name, i) => [name, `${account}.dkr.ecr.${region}.amazonaws.com/test-assets@sha256:${String(i + 1).repeat(64)}`]));
const previous = process.env.WAREHOUSE_PINNED_APP_IMAGES;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-synth-'));
try {
  function synth(mode) {
    if (mode === 'pinned') process.env.WAREHOUSE_PINNED_APP_IMAGES = JSON.stringify(pins);
    else delete process.env.WAREHOUSE_PINNED_APP_IMAGES;
    const app = new App({ outdir: path.join(temp, mode), context: {
      [`availability-zones:account=${account}:region=${region}`]: [`${region}a`, `${region}b`, `${region}c`],
    } });
    new WarehouseProductionStack(app, 'WarehouseProductionStack', {
      env: { account, region }, publicRegistrationEnabled: false,
      databaseDeletionProtection: true, asyncProcessingEnabled: true,
    });
    return app.synth().getStackArtifact('WarehouseProductionStack').template;
  }
  const normal = synth('normal');
  const pinned = synth('pinned');
  const find = (template, name) => Object.entries(template.Resources).find(([, r]) =>
    r.Type === 'AWS::Lambda::Function' && r.Properties.FunctionName === `warehouse-production-${name}`);
  for (const name of [...names, 'migrate']) {
    const [normalId, a] = find(normal, name) ?? [];
    const [pinnedId, b] = find(pinned, name) ?? [];
    assert.ok(a && b, `Missing Lambda ${name}`);
    assert.equal(normalId, pinnedId);
    if (name !== 'migrate') {
      function resolveUri(value) {
        if (typeof value === 'string') return value;
        if (value.Ref === 'AWS::URLSuffix') return 'amazonaws.com';
        if (value.Ref === 'AWS::AccountId') return account;
        if (value.Ref === 'AWS::Region') return region;
        if (value['Fn::Join']) return value['Fn::Join'][1].map(resolveUri).join(value['Fn::Join'][0]);
        throw new Error('Unexpected image URI expression: ' + JSON.stringify(value));
      }
      assert.equal(resolveUri(b.Properties.Code.ImageUri), pins[name]);
      assert.notEqual(a.Properties.Code.ImageUri, b.Properties.Code.ImageUri);
    } else assert.deepEqual(a.Properties.Code, b.Properties.Code);
    const rest = r => { const { Code, ...properties } = r.Properties; return properties; };
    assert.deepEqual(rest(a), rest(b), `Unexpected Lambda configuration change for ${name}`);
    console.log('[PASS]', name, name === 'migrate' ? 'fresh migration image' : 'same configuration, pinned old image');
  }
  function otherResources(template) {
    return Object.fromEntries(Object.entries(template.Resources).filter(([, r]) =>
      r.Type !== 'AWS::Lambda::Function' && r.Type !== 'AWS::CDK::Metadata').map(([key, r]) => {
      const { Metadata, ...rest } = r; return [key, rest];
    }));
  }
  assert.deepEqual(otherResources(normal), otherResources(pinned), 'Non-Lambda resources differ between phases');
  const databases = Object.values(normal.Resources).filter(r => r.Type === 'AWS::RDS::DBInstance');
  assert.equal(databases.length, 1);
  assert.equal(databases[0].Properties.DeletionProtection, true);
  assert.equal(databases[0].Properties.StorageEncrypted, true);
  console.log('STEP 15 PRODUCTION MIGRATION SYNTH VERIFIED');
} finally {
  if (previous === undefined) delete process.env.WAREHOUSE_PINNED_APP_IMAGES;
  else process.env.WAREHOUSE_PINNED_APP_IMAGES = previous;
  fs.rmSync(temp, { recursive: true, force: true });
}
