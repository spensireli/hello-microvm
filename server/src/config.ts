import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Load .env from the repo root (one level above /server).
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../.env") });

export interface DeployConfig {
  region: string;
  bucket: string;
  buildRoleArn: string;
  executionRoleArn: string;
  baseImageArn: string;
  ingressConnectorArn: string;
  egressConnectorArn: string;
}

export interface ServerConfig extends DeployConfig {
  port: number;
}

function env(name: string, fallback = ""): string {
  return (process.env[name] ?? fallback).trim();
}

export function loadConfig(): ServerConfig {
  const region = env("AWS_REGION", "us-east-1");
  return {
    port: Number(env("PORT", "8787")),
    region,
    bucket: env("MICROVM_S3_BUCKET"),
    buildRoleArn: env("MICROVM_BUILD_ROLE_ARN"),
    executionRoleArn: env("MICROVM_EXECUTION_ROLE_ARN"),
    baseImageArn: env(
      "MICROVM_BASE_IMAGE_ARN",
      `arn:aws:lambda:${region}:aws:microvm-image:al2023-1`,
    ),
    ingressConnectorArn: env(
      "MICROVM_INGRESS_CONNECTOR_ARN",
      `arn:aws:lambda:${region}:aws:network-connector:aws-network-connector:ALL_INGRESS`,
    ),
    egressConnectorArn: env(
      "MICROVM_EGRESS_CONNECTOR_ARN",
      `arn:aws:lambda:${region}:aws:network-connector:aws-network-connector:INTERNET_EGRESS`,
    ),
  };
}

/** Per-request overrides coming from the UI settings panel. */
export type ConfigOverrides = Partial<DeployConfig>;

export function resolveDeployConfig(
  base: ServerConfig,
  overrides: ConfigOverrides = {},
): DeployConfig {
  const merged: DeployConfig = {
    region: overrides.region || base.region,
    bucket: overrides.bucket || base.bucket,
    buildRoleArn: overrides.buildRoleArn || base.buildRoleArn,
    executionRoleArn: overrides.executionRoleArn ?? base.executionRoleArn,
    baseImageArn: overrides.baseImageArn || base.baseImageArn,
    ingressConnectorArn: overrides.ingressConnectorArn || base.ingressConnectorArn,
    egressConnectorArn: overrides.egressConnectorArn || base.egressConnectorArn,
  };
  return merged;
}

/** Throws with a friendly message if anything required for a deploy is missing. */
export function assertDeployable(cfg: DeployConfig): void {
  const missing: string[] = [];
  if (!cfg.bucket) missing.push("S3 bucket (MICROVM_S3_BUCKET)");
  if (!cfg.buildRoleArn) missing.push("build role ARN (MICROVM_BUILD_ROLE_ARN)");
  if (!cfg.baseImageArn) missing.push("base image ARN (MICROVM_BASE_IMAGE_ARN)");
  if (missing.length) {
    throw new Error(
      `Missing required configuration: ${missing.join(", ")}. ` +
        `Fill these in the Settings panel or your .env file (see scripts/setup-aws.sh).`,
    );
  }
}
