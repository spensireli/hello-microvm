import express from "express";
import cors from "cors";
import multer from "multer";
import { loadConfig, resolveDeployConfig, type ConfigOverrides } from "./config.js";
import { jobs } from "./jobs.js";
import { runDeploy, type DeployRequest } from "./deploy.js";
import { terminateMicrovm } from "./aws/microvm.js";
import type { Job } from "./types.js";

const config = loadConfig();
const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 250 * 1024 * 1024 }, // 250 MB
});

/** Non-secret view of the active deploy configuration, for prefilling the UI. */
app.get("/api/config", (_req, res) => {
  res.json({
    region: config.region,
    bucket: config.bucket,
    buildRoleArn: config.buildRoleArn,
    executionRoleArn: config.executionRoleArn,
    baseImageArn: config.baseImageArn,
    ingressConnectorArn: config.ingressConnectorArn,
    egressConnectorArn: config.egressConnectorArn,
  });
});

const deployFields = upload.fields([
  { name: "dockerfile", maxCount: 1 },
  { name: "codeZip", maxCount: 1 },
]);

app.post("/api/deploy", deployFields, (req, res) => {
  let payload: any;
  try {
    payload = JSON.parse(req.body.payload ?? "{}");
  } catch {
    return res.status(400).json({ error: "Invalid payload JSON." });
  }

  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const dockerfile = files?.dockerfile?.[0]?.buffer;
  const codeZip = files?.codeZip?.[0]?.buffer;

  const source: "github" | "upload" = payload.source === "upload" ? "upload" : "github";
  if (source === "github" && !payload.repoUrl) {
    return res.status(400).json({ error: "A GitHub repository URL is required." });
  }
  if (source === "upload" && !dockerfile && !codeZip) {
    return res
      .status(400)
      .json({ error: "Provide a Dockerfile and/or a code zip to upload." });
  }

  const overrides: ConfigOverrides = payload.config ?? {};
  const cfg = resolveDeployConfig(config, overrides);

  const name: string = payload.name || payload.repoUrl?.split("/").pop() || "microvm-app";
  const job = jobs.create(name);

  const req2: DeployRequest = {
    name,
    source,
    repoUrl: payload.repoUrl,
    codeZip,
    dockerfile,
    idlePolicy: payload.idlePolicy,
    maximumDurationInSeconds: payload.maximumDurationInSeconds,
    tokenExpiryMinutes: payload.tokenExpiryMinutes,
  };

  // Fire and forget; progress is observed via the job/SSE endpoints.
  void runDeploy(job.id, cfg, req2);
  res.json({ jobId: job.id });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found." });
  res.json(job);
});

/** Server-Sent Events stream of job updates. */
app.get("/api/jobs/:id/events", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).end();

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const send = (j: Job) => res.write(`data: ${JSON.stringify(j)}\n\n`);
  send(job); // initial snapshot

  const unsubscribe = jobs.subscribe(job.id, (j) => {
    send(j);
    if (j.status !== "running") {
      res.write("event: close\ndata: {}\n\n");
      res.end();
    }
  });

  req.on("close", unsubscribe);
});

app.post("/api/microvms/:id/terminate", async (req, res) => {
  try {
    await terminateMicrovm({ region: config.region, microvmId: req.params.id });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.listen(config.port, () => {
  console.log(`[server] listening on http://localhost:${config.port}`);
  if (!config.bucket || !config.buildRoleArn) {
    console.log(
      "[server] note: MICROVM_S3_BUCKET / MICROVM_BUILD_ROLE_ARN not set — " +
        "run `npm run setup:aws` and fill in .env (or use the Settings panel).",
    );
  }
});
