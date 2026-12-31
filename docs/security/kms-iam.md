# Warehouse field encryption and secret access

This module is intentionally disconnected from the deployment entry point.
Run the isolated template test from apps/infra with
`node --import tsx test/data-protection.test.ts`.

Use a dedicated symmetric key with automatic rotation and retention. Keep the
key available for recovery of historical encrypted records. Plan deletion only
after proving that no backup or active record needs it. Restrict key management
to administrators. Inspect the synthesized key policy and all existing grants
before attaching any permissions to real execution roles.

Grant only the required execution role GenerateDataKey and Decrypt on this key.
Pass exactly application=warehouse-saas, environment=production, purpose=field-v1
and organizationId from trusted tenant context. The IAM wildcard checks shape
only. Validate the UUID and enforce tenant access in the application. Bind record
and field identity in authenticated local encryption metadata. Never place
sensitive data in KMS context or logs.

Grant GetSecretValue per full ARN in an environment-specific stack. The adapter
must request AWSCURRENT explicitly. A secret protected by a customer-managed
key needs separately reviewed decrypt access scoped to that key and service.
Check VPC connectivity, IAM boundaries, endpoint policies and live role tests
before deployment. The isolated synthesis test makes no AWS requests.
