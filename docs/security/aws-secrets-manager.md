# AWS runtime adapter

This module adds a Secrets Manager transport without switching existing production consumers.
Instantiate one reader per trusted server binding and reuse it across requests.
The caller supplies a full secret ARN, the expected account and region, a purpose and a TTL.
Use the normal AWS SDK credential chain with scoped workload roles.
Never accept binding fields or transport overrides from request data.

| Purpose | Required SecretString JSON field | Result |
| --- | --- | --- |
| database | password | Password only. Build the connection configuration separately. |
| jwt | JWT_ACCESS_SECRET | At least 32 bytes. Keep verification overlap when rotating. |
| webhook-v1 | WEBHOOK_SIGNING_KEY_V1 | Exactly 64 hexadecimal characters. Preserve v1 subscriptions. |

The SDK requests AWSCURRENT. There is no fallback to another secret or to AWSPREVIOUS.
Binary values and malformed documents are rejected. The request uses a five-second abort
signal and at most two SDK attempts. The signal does not bound credential discovery.
Use invalidate after a version change and close at shutdown. Do not log returned values.
All unit tests use an injected transport. Deployment requires separate IAM, connectivity,
rotation and recovery checks. Existing runtime configuration remains in effect.
