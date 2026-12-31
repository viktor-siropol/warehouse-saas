# Field envelope v1

The trusted bootstrap supplies the regional KMS key ARN. Authenticate and authorize
the caller before selecting the organization, record UUID and stable Model.field
identifier from server state. Never derive them from client-supplied metadata.
Every write requests a fresh AES-256 data key. GCM authenticates the binding,
version, algorithm, key ARN and wrapped key. The nonce is 12 bytes and tag 16 bytes.
Store the entire envelope atomically. Limit each input to 65536 UTF-8 bytes.
KMS context is visible in audit records. Never add personal content to it.
The adapter clears returned raw key buffers in finally blocks. JavaScript strings
and native copies cannot be guaranteed to be erased. Do not log plaintext, key
material, envelopes or SDK payloads. No fallback to plaintext on errors.
Keep the key and grants needed for historical backups. Rotation of key material
within the same ARN differs from moving to a new ARN. This version accepts only
the configured ARN. Production activation and data migration are separate steps.
