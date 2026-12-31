# Field key rotation

Use createFieldKeyring from trusted bootstrap code. Supply the configured AWS
account, one active key ARN and a list of historical key ARNs. Pass the ring to
sensitiveFields. Call close on shutdown. This module has no startup side effects.

The v1 storage prefix and envelope algorithm identify the data format. The ARN
identifies the wrapping key. Automatic KMS rotation under the same ARN requires
no application rewrite. Moving to a different ARN requires a staged rollout.

1. Authorize the new key and deploy readers that know both ARNs before switching
   any writer. Keep decrypt permissions on historical keys. Verify restore.
2. Switch the writer, monitor failures and drain older writers.
3. In an authorized maintenance job, use rotateStored only for allowlisted
   fields. Read by tenant and record ID. The replacement callback must execute
   one atomic update scoped by tenant, record, field and exact previous ciphertext.
   Return true for one row, false for zero. Reject ambiguous results. On conflict
   reload the current row. On timeout reconcile the row before retrying.
4. Count remaining references without logging values. Preserve historical keys
   and their policies until all relevant backups have expired or been migrated
   and an isolated restore has passed. Never schedule deletion automatically.

Rollback requires readers for both ARNs, even after reverting the writer.
The adapter performs no live migration. Tests simulate the conditional store
and KMS. Database integration must implement the conditional update separately.
