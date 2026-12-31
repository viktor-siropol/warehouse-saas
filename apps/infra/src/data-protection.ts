import { RemovalPolicy, Stack, aws_iam as iam, aws_kms as kms } from 'aws-cdk-lib';

export function createFieldKey(stack: Stack): kms.Key {
  return new kms.Key(stack, 'WarehouseFieldKey', {
    description: 'Warehouse production field encryption',
    keySpec: kms.KeySpec.SYMMETRIC_DEFAULT,
    keyUsage: kms.KeyUsage.ENCRYPT_DECRYPT,
    enableKeyRotation: true,
    removalPolicy: RemovalPolicy.RETAIN,
  });
}

export function allowFieldEncryption(stack: Stack, id: string, role: iam.Role, key: kms.Key) {
  if (Stack.of(role) !== stack || Stack.of(key) !== stack) throw new Error('Foreign resource');
  return new iam.Policy(stack, id, {
    roles: [role],
    statements: [new iam.PolicyStatement({
      actions: ['kms:GenerateDataKey', 'kms:Decrypt'],
      resources: [key.keyArn],
      conditions: {
        StringEquals: {
          'kms:EncryptionContext:application': 'warehouse-saas',
          'kms:EncryptionContext:environment': 'production',
          'kms:EncryptionContext:purpose': 'field-v1',
        },
        StringLike: {
          'kms:EncryptionContext:organizationId': '????????-????-????-????-????????????',
        },
        'ForAllValues:StringEquals': {
          'kms:EncryptionContextKeys': ['application', 'environment', 'purpose', 'organizationId'],
        },
      },
    })],
  });
}

export function allowCurrentSecret(stack: Stack, id: string, role: iam.Role, arn: string) {
  const match = /^arn:aws:secretsmanager:([a-z0-9-]+):([0-9]{12}):secret:([a-zA-Z0-9/_+=.@-]{1,512}-[a-zA-Z0-9]{6})$/.exec(arn);
  if (!match || match[1] !== stack.region || match[2] !== stack.account || Stack.of(role) !== stack) {
    throw new Error('Expected local role and full regional secret ARN');
  }
  return new iam.Policy(stack, id, {
    roles: [role],
    statements: [new iam.PolicyStatement({
      actions: ['secretsmanager:GetSecretValue'],
      resources: [arn],
      conditions: { StringEquals: { 'secretsmanager:VersionStage': 'AWSCURRENT' } },
    })],
  });
}
