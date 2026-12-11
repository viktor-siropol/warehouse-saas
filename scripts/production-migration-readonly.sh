#!/usr/bin/env bash
set -euo pipefail

# The GitHub OIDC role already allows assumption of CDK bootstrap roles.
# Limit the temporary lookup-role credentials to this subprocess.
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
test "$ACCOUNT" = "$EXPECTED_AWS_ACCOUNT"
[[ "$ACCOUNT" =~ ^[0-9]{12}$ ]]
[[ "$AWS_REGION" == "eu-central-1" ]]
ROLE="arn:aws:iam::$ACCOUNT:role/cdk-hnb659fds-lookup-role-$ACCOUNT-$AWS_REGION"
CREDS="$(aws sts assume-role --role-arn "$ROLE" --role-session-name warehouse-migration-lookup --query Credentials --output json)"
export AWS_ACCESS_KEY_ID="$(jq -er .AccessKeyId <<< "$CREDS")"
export AWS_SECRET_ACCESS_KEY="$(jq -er .SecretAccessKey <<< "$CREDS")"
export AWS_SESSION_TOKEN="$(jq -er .SessionToken <<< "$CREDS")"
unset CREDS
NAMES=(api outbox-publisher outbox-worker data-job-worker email-worker)
MODE="$1"
PINS_FILE="$2"
if [[ "$MODE" == capture ]]; then
  [[ "$SNAPSHOT_ID" =~ ^[a-zA-Z][a-zA-Z0-9-]{0,62}$ ]]
  DB="$(aws cloudformation list-stack-resources --stack-name WarehouseProductionStack --query 'StackResourceSummaries[?ResourceType==`AWS::RDS::DBInstance`].PhysicalResourceId' --output text)"
  [[ "$DB" =~ ^[a-zA-Z0-9-]+$ ]]
  test "$(aws rds describe-db-instances --db-instance-identifier "$DB" --query 'DBInstances[0].DeletionProtection' --output text)" = True
  SNAPSHOT="$(aws rds describe-db-snapshots --db-snapshot-identifier "$SNAPSHOT_ID" --query 'DBSnapshots[0].{db:DBInstanceIdentifier,status:Status,type:SnapshotType,encrypted:Encrypted,created:SnapshotCreateTime}' --output json)"
  jq -e --arg db "$DB" '.db == $db and .status == "available" and .type == "manual" and .encrypted == true' <<< "$SNAPSHOT" >/dev/null
  CREATED="$(jq -er .created <<< "$SNAPSHOT")"
  CREATED="$CREATED" node -e 'const age=Date.now()-Date.parse(process.env.CREATED); if (!(age>=0 && age<=86400000)) throw Error("Snapshot must be less than 24 hours old");'
  echo '[PASS] Recent encrypted manual snapshot and RDS deletion protection verified'
  printf '{}\n' > "$PINS_FILE"
  for NAME in "${NAMES[@]}"; do
    URI="$(aws lambda get-function --function-name "warehouse-production-$NAME" --query Code.ResolvedImageUri --output text)"
    [[ "$URI" =~ ^$ACCOUNT\.dkr\.ecr\.$AWS_REGION\.amazonaws\.com/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ ]]
    jq --arg name "$NAME" --arg uri "$URI" '. + {($name):$uri}' "$PINS_FILE" > "$PINS_FILE.tmp"
    mv "$PINS_FILE.tmp" "$PINS_FILE"
    echo "[PASS] Captured current $NAME digest"
  done
elif [[ "$MODE" == verify ]]; then
  for NAME in "${NAMES[@]}"; do
    aws lambda wait function-updated-v2 --function-name "warehouse-production-$NAME"
    URI="$(aws lambda get-function --function-name "warehouse-production-$NAME" --query Code.ResolvedImageUri --output text)"
    test "$URI" = "$(jq -er --arg name "$NAME" '.[$name]' "$PINS_FILE")"
    echo "[PASS] $NAME still runs its original image"
  done
  aws lambda wait function-updated-v2 --function-name warehouse-production-migrate
else
  echo 'Unknown read-only phase' >&2
  exit 1
fi
