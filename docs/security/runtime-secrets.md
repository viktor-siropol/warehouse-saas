# Runtime secrets and encryption boundaries

## Scope

The reader is an isolated server component. Production still uses its existing configuration.
Bind one reader to one trusted ARN at startup. Never accept the ARN, account, region,
field selector or purpose from HTTP input. Restrict each execution role to its required resources.
The adapter must supply the actual response ARN, version and stages, enforce timeouts,
and select a validated value from the expected secret format. Never log the SDK response.

| Asset | Rule |
| --- | --- |
| User passwords | Keep existing one-way password hashes. Never expose a recovery value. |
| Integration API keys | Retain only the verifier and public identifier. Issue plaintext once. |
| Database credentials | Preserve the managed database secret and validate its schema. Refresh connections on rotation. |
| JWT signing material | Plan a verification overlap for existing tokens before changing the signing version. |
| Webhook signing material | Preserve the v1 master while v1 references exist. A replacement changes derived subscriber secrets. |
| Data encryption | Reserve KMS-backed envelope encryption for approved recoverable fields. Use separate key permissions. |

## Failure and rotation

Resolve AWSCURRENT only. This cache is process-local and expires on the next read.
A provider failure after expiry blocks new use. Recovery requires a fresh successful read.
Invalidation drops cached and pending results. It cannot revoke values already held by callers.
Do not rotate existing JWT or webhook material by swapping a cached value alone.
Retain rollback versions and KMS decrypt permissions until recovery has been tested.
A database snapshot alone cannot recover external keys. Track version identifiers separately.
Never put plaintext secrets, decrypted data keys, real .env files or SDK dumps in source control.
