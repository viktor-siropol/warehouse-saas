# Encrypted field recovery drill

The local exercise uses synthetic data and a simulated key provider. A session
exports a temporary table through COPY. A separate session reloads it and a
fresh reader checks the decrypted value. Neither transaction persists. This
does not certify AWS backups, grants or production service integration.

Before production activation, inventory the key ARNs used by backup sets and
the application release that can read each envelope format. Preserve the KMS
keys, resource policies, IAM grants, network path and current secret bindings
independently of database backups. Never export plaintext keys to the log.

For a real drill, restore a snapshot in an isolated environment with outgoing
notifications, webhooks, queues and scheduled jobs disabled. Verify the target
account and network isolation before starting any worker. Use authorized,
read-only recovery identities. Verify schema compatibility and a synthetic
canary from each key generation. Check tenant boundaries and masked roles.
Record only counts, timestamps and non-sensitive failure categories. Measure
restore time and recovery point against the agreed objectives.

On a missing key or auth failure, stop writes and preserve the original backup.
Restore the authorized access path and retry the canary. Do not silently use
plaintext or a different key. After ambiguous writes, reload and authenticate
the stored value before retry. Retain both readers across application rollback.
Require successful isolated recovery and approval before any cutover or key
retirement. Remove drill resources only after verifying their ownership.
