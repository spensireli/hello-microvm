#!/usr/bin/env bash
#
# Creates the AWS prerequisites for the MicroVM Launcher:
#   1. an S3 bucket for code artifacts
#   2. an IAM "build" role Lambda assumes while building MicroVM images
#   3. an IAM "execution" role the running MicroVM assumes (optional/empty)
#
# Then prints the values to drop into .env (and offers to write them for you).
#
# Usage:
#   bash scripts/setup-aws.sh [bucket-name] [region]
#
# Requires the AWS CLI v2, configured with credentials that can create S3
# buckets and IAM roles.

set -euo pipefail

REGION="${2:-${AWS_REGION:-us-east-1}}"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="${1:-microvm-launcher-${ACCOUNT_ID}-${REGION}}"
BUILD_ROLE="microvm-launcher-build-role"
EXEC_ROLE="microvm-launcher-exec-role"

echo "Account:  ${ACCOUNT_ID}"
echo "Region:   ${REGION}"
echo "Bucket:   ${BUCKET}"
echo

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

# ── 1. S3 bucket ────────────────────────────────────────────────────────────
if aws s3api head-bucket --bucket "${BUCKET}" 2>/dev/null; then
  echo "✓ S3 bucket ${BUCKET} already exists."
else
  echo "Creating S3 bucket ${BUCKET}…"
  if [ "${REGION}" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "${BUCKET}" --region "${REGION}" >/dev/null
  else
    aws s3api create-bucket --bucket "${BUCKET}" --region "${REGION}" \
      --create-bucket-configuration "LocationConstraint=${REGION}" >/dev/null
  fi
  echo "✓ Created ${BUCKET}."
fi

# ── 2. Build role ───────────────────────────────────────────────────────────
cat >"${TMP}/trust.json" <<'JSON'
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "lambda.amazonaws.com" },
    "Action": ["sts:AssumeRole", "sts:TagSession"]
  }]
}
JSON

cat >"${TMP}/build-policy.json" <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject"],
      "Resource": "arn:aws:s3:::${BUCKET}/*"
    },
    {
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:*:*:*"
    }
  ]
}
JSON

ensure_role() {
  local role="$1"
  if aws iam get-role --role-name "${role}" >/dev/null 2>&1; then
    echo "✓ IAM role ${role} already exists."
  else
    echo "Creating IAM role ${role}…"
    aws iam create-role --role-name "${role}" \
      --assume-role-policy-document "file://${TMP}/trust.json" >/dev/null
    echo "✓ Created ${role}."
  fi
}

ensure_role "${BUILD_ROLE}"
aws iam put-role-policy --role-name "${BUILD_ROLE}" \
  --policy-name microvm-build --policy-document "file://${TMP}/build-policy.json"
echo "✓ Attached build permissions to ${BUILD_ROLE}."

# ── 3. Execution role (optional, no extra permissions for hello-world) ───────
ensure_role "${EXEC_ROLE}"

BUILD_ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${BUILD_ROLE}"
EXEC_ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${EXEC_ROLE}"

echo
echo "──────────────────────────────────────────────────────────────────────"
echo "Add these to your .env (copy .env.example to .env first):"
echo
echo "AWS_REGION=${REGION}"
echo "MICROVM_S3_BUCKET=${BUCKET}"
echo "MICROVM_BUILD_ROLE_ARN=${BUILD_ROLE_ARN}"
echo "MICROVM_EXECUTION_ROLE_ARN=${EXEC_ROLE_ARN}"
echo "MICROVM_BASE_IMAGE_ARN=arn:aws:lambda:${REGION}:aws:microvm-image:al2023-1"
echo "──────────────────────────────────────────────────────────────────────"
echo

ENV_FILE="$(cd "$(dirname "$0")/.." && pwd)/.env"
read -r -p "Write these into ${ENV_FILE}? [y/N] " ans
if [[ "${ans}" =~ ^[Yy]$ ]]; then
  [ -f "${ENV_FILE}" ] || cp "$(dirname "${ENV_FILE}")/.env.example" "${ENV_FILE}"
  upsert() { # key value
    if grep -q "^$1=" "${ENV_FILE}"; then
      # macOS/BSD + GNU sed compatible in-place edit
      sed -i.bak "s|^$1=.*|$1=$2|" "${ENV_FILE}" && rm -f "${ENV_FILE}.bak"
    else
      printf '%s=%s\n' "$1" "$2" >>"${ENV_FILE}"
    fi
  }
  upsert AWS_REGION "${REGION}"
  upsert MICROVM_S3_BUCKET "${BUCKET}"
  upsert MICROVM_BUILD_ROLE_ARN "${BUILD_ROLE_ARN}"
  upsert MICROVM_EXECUTION_ROLE_ARN "${EXEC_ROLE_ARN}"
  upsert MICROVM_BASE_IMAGE_ARN "arn:aws:lambda:${REGION}:aws:microvm-image:al2023-1"
  echo "✓ Updated ${ENV_FILE}."
else
  echo "Skipped writing .env."
fi

echo "Done."
