import express from "express";
import cors from "cors";
import multer from "multer";
import { loadConfig, resolveDeployConfig, type ConfigOverrides } from "./config.js";
import { jobs } from "./jobs.js";
import { runDeploy, type DeployRequest } from "./deploy.js";
import {
  terminateMicrovm,
  createAuthToken,
  listMicrovms,
  getMicrovmDetails,
} from "./aws/microvm.js";
import {
  getMicrovm,
  setToken,
  registerMicrovm,
  type MicrovmEntry,
} from "./registry.js";
import type { Job } from "./types.js";

const config = loadConfig();
const app = express();
app.use(cors());

// ─── Browser reverse proxy ──────────────────────────────────────────────────
// Lets you open a MicroVM in a browser: requests to /proxy/<microvmId>/<path>
// are forwarded to the MicroVM's HTTPS endpoint with a server-minted
// X-aws-proxy-auth header injected (the token never reaches the browser).
// Mounted BEFORE express.json so request bodies stream through untouched.

async function ensureToken(entry: MicrovmEntry): Promise<string> {
  const now = Date.now();
  if (entry.token && entry.tokenExpiresAt && entry.tokenExpiresAt - now > 60_000) {
    return entry.token;
  }
  const token = await createAuthToken({
    region: entry.region,
    microvmId: entry.microvmId,
    expirationInMinutes: 60,
  });
  setToken(entry.microvmId, token, now + 60 * 60 * 1000);
  return token;
}

app.all(/^\/proxy\/([^/]+)(\/.*)?$/, async (req, res) => {
  const params = req.params as unknown as Record<string, string>;
  const microvmId = params[0];
  const entry = getMicrovm(microvmId);
  if (!entry) {
    return res
      .status(404)
      .send(`Unknown MicroVM "${microvmId}" (not launched in this session).`);
  }

  // Everything after /proxy/<id>, including the query string.
  const prefix = `/proxy/${microvmId}`;
  let path = req.originalUrl.slice(prefix.length) || "/";
  if (!path.startsWith("/")) path = "/" + path;
  const target = `https://${entry.endpoint}${path}`;

  try {
    const token = await ensureToken(entry);
    const headers: Record<string, string> = {
      "X-aws-proxy-auth": token,
      "X-aws-proxy-port": "8080",
    };
    for (const h of ["accept", "content-type", "user-agent"]) {
      const v = req.headers[h];
      if (typeof v === "string") headers[h] = v;
    }

    const init: RequestInit = { method: req.method, headers };
    if (req.method !== "GET" && req.method !== "HEAD") {
      init.body = req as unknown as ReadableStream;
      (init as unknown as { duplex: string }).duplex = "half";
    }

    const upstream = await fetch(target, init);
    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      const k = key.toLowerCase();
      if (
        k === "content-encoding" ||
        k === "transfer-encoding" ||
        k === "content-length" ||
        k === "connection"
      )
        return;
      res.setHeader(key, value);
    });
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (err) {
    res
      .status(502)
      .send(
        `Proxy error reaching MicroVM: ${err instanceof Error ? err.message : String(err)}`,
      );
  }
});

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

/**
 * Lists MicroVMs currently in the account/region so you can reconnect after a
 * restart. Resolves each active VM's endpoint and registers it for the proxy.
 */
app.get("/api/microvms", async (_req, res) => {
  try {
    const items = await listMicrovms({ region: config.region });
    const active = items.filter(
      (i) => i.state !== "TERMINATED" && i.state !== "TERMINATING",
    );
    const microvms = await Promise.all(
      active.map(async (i) => {
        let endpoint = i.endpoint;
        try {
          const d = await getMicrovmDetails({
            region: config.region,
            microvmId: i.microvmId,
          });
          endpoint = d.endpoint;
          i.state = d.state;
        } catch {
          /* keep summary state if Get fails */
        }
        if (endpoint) {
          registerMicrovm({
            microvmId: i.microvmId,
            endpoint,
            region: config.region,
          });
        }
        return {
          ...i,
          endpoint,
          url: endpoint ? `https://${endpoint}` : undefined,
          proxyPath: `/proxy/${i.microvmId}/`,
        };
      }),
    );
    res.json({ region: config.region, microvms });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** Mints a fresh auth token + curl for an existing MicroVM (reconnect). */
app.post("/api/microvms/:id/token", async (req, res) => {
  const id = req.params.id;
  try {
    let entry = getMicrovm(id);
    if (!entry?.endpoint) {
      const d = await getMicrovmDetails({ region: config.region, microvmId: id });
      if (!d.endpoint) {
        return res
          .status(404)
          .json({ error: `MicroVM ${id} has no endpoint (state ${d.state}).` });
      }
      registerMicrovm({ microvmId: id, endpoint: d.endpoint, region: config.region });
      entry = getMicrovm(id);
    }
    const expiresInMinutes = 30;
    const token = await createAuthToken({
      region: config.region,
      microvmId: id,
      expirationInMinutes: expiresInMinutes,
    });
    const url = `https://${entry!.endpoint}`;
    res.json({
      microvmId: id,
      url,
      proxyPath: `/proxy/${id}/`,
      authToken: token,
      curl: `curl '${url}/' \\\n  -H 'X-aws-proxy-auth: ${token}'`,
      expiresInMinutes,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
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
