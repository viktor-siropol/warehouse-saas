import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, Stack, aws_iam as iam } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { allowCurrentSecret, allowFieldEncryption, createFieldKey } from '../src/data-protection.js';

const outdir = mkdtempSync(join(tmpdir(), 'warehouse-cdk-'));
try {
  const app = new App({ outdir, autoSynth: false });
  const env = { account: '111111111111', region: 'eu-central-1' };
  const stack = new Stack(app, 'Test', { env });
  const other = new Stack(app, 'Other', { env });
  const runtime = (s: Stack, id: string) => new iam.Role(s, id, {
    assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
  });
  const api = runtime(stack, 'Api');
  const reader = runtime(stack, 'Reader');
  const foreign = runtime(other, 'Foreign');
  const key = createFieldKey(stack);
  const arn = 'arn:aws:secretsmanager:eu-central-1:111111111111:secret:warehouse/test-Ab0123';
  for (const bad of ['*', arn + '*', arn.slice(0, -7), arn.replace(env.account, '222222222222'),
    arn.replace(env.region, 'us-east-1'), arn.replace('test', '?')]) {
    assert.throws(() => allowCurrentSecret(stack, 'Invalid', reader, bad), /full regional/);
  }
  assert.throws(() => allowCurrentSecret(stack, 'ForeignSecret', foreign, arn), /local role/);
  assert.throws(() => allowFieldEncryption(stack, 'ForeignKey', foreign, key), /Foreign resource/);
  allowFieldEncryption(stack, 'Fields', api, key);
  allowCurrentSecret(stack, 'Current', reader, arn);
  const template = Template.fromStack(stack);
  template.resourceCountIs('AWS::KMS::Key', 1);
  template.resourceCountIs('AWS::IAM::Policy', 2);
  template.resourceCountIs('AWS::IAM::ManagedPolicy', 0);
  template.hasResource('AWS::KMS::Key', {
    DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain',
    Properties: { EnableKeyRotation: true },
  });
  for (const r of Object.values(template.findResources('AWS::IAM::Role'))) {
    assert.equal(r.Properties.Policies, undefined);
    assert.equal(r.Properties.ManagedPolicyArns, undefined);
  }
  const policies = Object.values(template.findResources('AWS::IAM::Policy'));
  function statement(role: iam.Role) {
    const matches = policies.filter(p => JSON.stringify(p.Properties.Roles) ===
      JSON.stringify([stack.resolve(role.roleName)]));
    assert.equal(matches.length, 1);
    const props = matches[0]!.Properties;
    assert.equal(props.Users, undefined);
    assert.equal(props.Groups, undefined);
    const statements = props.PolicyDocument.Statement;
    assert.equal(statements.length, 1);
    return statements[0];
  }
  const fields = statement(api);
  assert.equal(fields.Effect, 'Allow');
  assert.deepEqual([...fields.Action].sort(), ['kms:Decrypt', 'kms:GenerateDataKey']);
  assert.deepEqual(fields.Resource, stack.resolve(key.keyArn));
  assert.deepEqual(fields.Condition, {
    StringEquals: {
      'kms:EncryptionContext:application': 'warehouse-saas',
      'kms:EncryptionContext:environment': 'production',
      'kms:EncryptionContext:purpose': 'field-v1',
    },
    StringLike: { 'kms:EncryptionContext:organizationId': '????????-????-????-????-????????????' },
    'ForAllValues:StringEquals': {
      'kms:EncryptionContextKeys': ['application', 'environment', 'purpose', 'organizationId'],
    },
  });
  assert.deepEqual(statement(reader), {
    Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: arn,
    Condition: { StringEquals: { 'secretsmanager:VersionStage': 'AWSCURRENT' } },
  });
  console.log('[PASS] KMS and IAM assertions');
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
