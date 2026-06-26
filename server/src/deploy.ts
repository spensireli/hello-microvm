import { jobs } from "./jobs.js";
import {
  buildArtifactFromGithub,
  buildArtifactFromUpload,
} from "./lib/artifact.js";
import { uploadArtifact } from "./aws/s3.js";
import {
  createImage,
  waitForImage,
  runMicrovm,
  waitForRunning,
  createAuthToken,
  DEFAULT_IDLE_POLICY,
  type IdlePolicy,
} from "./aws/microvm.js";
import { assertDeployable, type DeployConfig } from "./config.js";
import { registerMicrovm } from "./registry.js";

export interface DeployRequest {
  name: string;
  source: "github" | "upload";
  repoUrl?: string;
  codeZip?: Buffer;
  dockerfile?: Buffer;
  idlePolicy?: IdlePolicy;
  maximumDurationInSeconds?: number;
  tokenExpiryMinutes?: number;
}

function sanitizeName(raw: string): string {
  const base = (raw || "microvm-app")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "microvm-app";
}

/** Runs the full pipeline for a job. Errors are recorded on the job, not thrown. */
export async function runDeploy(
  jobId: string,
  cfg: DeployConfig,
  req: DeployRequest,
): Promise<void> {
  const log = (msg: string) => jobs.log(jobId, "info", msg);
  const ok = (msg: string) => jobs.log(jobId, "success", msg);

  try {
    assertDeployable(cfg);
    const imageName = sanitizeName(req.name);

    // 1. Build the artifact zip.
    jobs.step(jobId, "artifact", "running");
    const artifact =
      req.source === "github"
        ? await buildArtifactFromGithub(req.repoUrl ?? "", log)
        : await buildArtifactFromUpload(req.codeZip, req.dockerfile, log);
    jobs.step(jobId, "artifact", "done");

    // 2. Upload to S3.
    jobs.step(jobId, "upload", "running");
    const key = `microvm-artifacts/${imageName}-${Date.now()}.zip`;
    const uri = await uploadArtifact(cfg.region, cfg.bucket, key, artifact);
    ok(`Uploaded to ${uri}`);
    jobs.step(jobId, "upload", "done");

    // 3. Create the MicroVM image.
    jobs.step(jobId, "create-image", "running");
    log(`Creating MicroVM image "${imageName}"…`);
    const image = await createImage({
      region: cfg.region,
      name: imageName,
      artifactUri: uri,
      baseImageArn: cfg.baseImageArn,
      buildRoleArn: cfg.buildRoleArn,
    });
    ok(`Image created: ${image.imageArn}`);
    jobs.step(jobId, "create-image", "done");

    // 4. Wait for build/snapshot to finish.
    jobs.step(jobId, "wait-image", "running");
    const built = await waitForImage({
      region: cfg.region,
      imageIdentifier: image.imageArn,
      log,
    });
    ok(`Image build complete (v${built.imageVersion}).`);
    jobs.step(jobId, "wait-image", "done");

    // 5. Run a MicroVM.
    jobs.step(jobId, "run", "running");
    const running = await runMicrovm({
      region: cfg.region,
      imageIdentifier: image.imageArn,
      executionRoleArn: cfg.executionRoleArn || undefined,
      ingressConnectorArn: cfg.ingressConnectorArn,
      egressConnectorArn: cfg.egressConnectorArn,
      idlePolicy: req.idlePolicy ?? DEFAULT_IDLE_POLICY,
      maximumDurationInSeconds: req.maximumDurationInSeconds,
    });
    ok(`MicroVM started: ${running.microvmId}`);
    jobs.step(jobId, "run", "done");

    // 6. Wait until RUNNING.
    jobs.step(jobId, "wait-running", "running");
    await waitForRunning({
      region: cfg.region,
      microvmId: running.microvmId,
      log,
    });
    jobs.step(jobId, "wait-running", "done");

    // 7. Mint an auth token.
    jobs.step(jobId, "token", "running");
    const expiresInMinutes = req.tokenExpiryMinutes ?? 30;
    const token = await createAuthToken({
      region: cfg.region,
      microvmId: running.microvmId,
      expirationInMinutes: expiresInMinutes,
    });
    jobs.step(jobId, "token", "done");

    // Register so the local reverse proxy can reach this MicroVM from a browser.
    registerMicrovm({
      microvmId: running.microvmId,
      endpoint: running.endpoint,
      region: cfg.region,
    });

    const url = running.endpoint.startsWith("http")
      ? running.endpoint
      : `https://${running.endpoint}`;
    const curl = `curl '${url}/' \\\n  -H 'X-aws-proxy-auth: ${token}'`;

    jobs.succeed(jobId, {
      microvmId: running.microvmId,
      endpoint: running.endpoint,
      url,
      proxyPath: `/proxy/${running.microvmId}/`,
      authToken: token,
      curl,
      imageArn: image.imageArn,
      imageVersion: running.imageVersion || built.imageVersion,
      expiresInMinutes,
    });
    ok("Done. MicroVM is live.");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    jobs.log(jobId, "error", message);
    jobs.fail(jobId, message);
  }
}
