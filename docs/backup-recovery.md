# Warehouse recovery runbook

## Scope and evidence

The recovery objectives for the database are provisional. Aim for at most 15 minutes of lost writes and 120 minutes to restore service. Measure data loss from the last known good write and service recovery from the start of the interruption through verified access.

The PostgreSQL 17.11 production drill on 2026-12-31 used a private encrypted point-in-time copy. The restore window was 168 hours and the reported latest-point lag was five minutes. The selected point was 12:57:18 UTC. Provisioning and read-only database checks took 884 seconds. The check covered the 25 migration names and completion states, owner membership and selected organization references. Contact values were absent. The temporary stack and instance were removed. Both production health endpoints returned HTTP 200.

This exercise did not switch production traffic. Neither full service recovery time nor the last recovered business write was measured. A separate local exercise uses synthetic accounts and a PostgreSQL archive to test the API after restore. A simulated object store exercises the data job adapter. Neither exercise validates production object recovery or decryption of existing customer data.

## Recovery procedure

1. Record incident time, affected tenants, corruption window and last known good write in UTC. Stop affected writers, workers, scheduled jobs and webhook delivery. Preserve the affected database and evidence. Obtain approval for cost and recovery scope.
2. Check the target AWS account and region, automated restore window, available encrypted snapshots, subnet routes, field key history, RDS key and secret versions. Verify authorized access to the keys required by historical ciphertext. Never place secrets or customer records in tickets or logs.
3. Choose a restore point before the first damaging write. For a point outside the window, use a verified snapshot and document the gap. Restore to a new private instance with dedicated security groups, restricted inbound access from the validator and no production clients. Assign a unique operation tag. Use fresh clone credentials and verify the endpoint and resource ID differ from production.
4. Match the application release to migration history. Start with read-only checks over verified TLS. Compare migrations, reference counts and known writes. Check organization isolation and representative encrypted fields using authorized access and aggregate results only. Record missing coverage. Keep the recovered application isolated from real queues, emails, webhooks and public traffic.
5. Verify object references separately. Missing objects must be reconciled before resuming jobs. Test health, login and authorized access with an isolated client. Measure elapsed time and data loss. Block promotion on unexplained differences.
6. For an actual cutover, obtain incident owner approval, freeze writes, reconcile divergence and update only the approved target configuration. Verify health, tenant boundaries and critical reads before reopening writes. Resume workers incrementally, deduplicating outstanding messages. If checks fail, keep writes paused and reconcile before reverting traffic. Preserve both copies until the incident owner approves disposal.
7. For a drill, delete only the verified tagged test stack. Check for remaining instances, interfaces, snapshots and billable resources. Recheck production readiness and record results.

## Object recovery and retention

The data-job bucket was encrypted with AES256, with versioning disabled, a 30-day expiration rule and one-day incomplete upload cleanup at review time. Lifecycle expiration provides no recovery guarantee. Do not promise restoration of deleted files.

Regenerate reproducible exports from the appropriate consistent database state after verifying access. For missing input CSV files, obtain the authorized original, verify its digest when available and reconcile previously imported rows before retrying. Do not blindly replay a job. Record any irrecoverable input. If original files are authoritative, require a separately approved backup and retention design that includes old versions, erasure obligations, cost limits and a real isolated recovery test. Bucket versioning alone does not provide an independent backup.
