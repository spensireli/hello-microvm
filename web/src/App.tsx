import { useEffect, useMemo, useRef, useState } from "react";
import {
  type DeployConfig,
  type Job,
  type JobStep,
  fetchConfig,
  startDeploy,
  subscribeJob,
  terminateMicrovm,
} from "./api";

type Source = "github" | "upload";

const STEP_ICON: Record<JobStep["status"], string> = {
  pending: "○",
  running: "◐",
  done: "●",
  error: "✕",
};

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function App() {
  const [config, setConfig] = useState<DeployConfig | null>(null);
  const [overrides, setOverrides] = useState<Partial<DeployConfig>>({});
  const [showSettings, setShowSettings] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [source, setSource] = useState<Source>("github");
  const [name, setName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [dockerfile, setDockerfile] = useState<File | undefined>();
  const [codeZip, setCodeZip] = useState<File | undefined>();

  const [maxIdle, setMaxIdle] = useState(900);
  const [suspendedFor, setSuspendedFor] = useState(300);
  const [maxDuration, setMaxDuration] = useState(14400);
  const [tokenExpiry, setTokenExpiry] = useState(30);

  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terminated, setTerminated] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchConfig()
      .then((c) => {
        setConfig(c);
        setOverrides(c);
      })
      .catch(() => setError("Could not reach the local server on :8787."));
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [job?.logs.length]);

  const configIncomplete = useMemo(() => {
    const c = overrides;
    return !c.bucket || !c.buildRoleArn;
  }, [overrides]);

  function setOv<K extends keyof DeployConfig>(key: K, value: DeployConfig[K]) {
    setOverrides((o) => ({ ...o, [key]: value }));
  }

  async function onDeploy() {
    setError(null);
    setTerminated(false);
    setJob(null);
    setBusy(true);
    try {
      const jobId = await startDeploy(
        {
          name: name.trim() || undefined as unknown as string,
          source,
          repoUrl: source === "github" ? repoUrl.trim() : undefined,
          config: overrides,
          idlePolicy: {
            autoResumeEnabled: true,
            maxIdleDurationSeconds: maxIdle,
            suspendedDurationSeconds: suspendedFor,
          },
          maximumDurationInSeconds: maxDuration,
          tokenExpiryMinutes: tokenExpiry,
        },
        { dockerfile, codeZip },
      );
      subscribeJob(jobId, (j) => {
        setJob(j);
        if (j.status !== "running") setBusy(false);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  async function onTerminate() {
    if (!job?.result) return;
    try {
      await terminateMicrovm(job.result.microvmId);
      setTerminated(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const canDeploy =
    !busy &&
    !configIncomplete &&
    (source === "github" ? repoUrl.trim().length > 0 : !!(dockerfile || codeZip));

  return (
    <div className="app">
      <header className="hero">
        <div className="hero-mark">▢</div>
        <div>
          <h1>MicroVM Launcher</h1>
          <p>
            Package a Dockerfile + code into an{" "}
            <strong>AWS Lambda MicroVM</strong> image and get a live HTTPS
            endpoint.
          </p>
        </div>
      </header>

      <section className="panel">
        <button
          className="panel-toggle"
          onClick={() => setShowSettings((s) => !s)}
        >
          <span>AWS Settings</span>
          <span className={configIncomplete ? "badge warn" : "badge ok"}>
            {configIncomplete ? "needs bucket + role" : "ready"}
          </span>
          <span className="chev">{showSettings ? "▾" : "▸"}</span>
        </button>
        {showSettings && config && (
          <div className="settings-grid">
            {(
              [
                ["region", "Region"],
                ["bucket", "S3 Bucket"],
                ["buildRoleArn", "Build Role ARN"],
                ["executionRoleArn", "Execution Role ARN (optional)"],
                ["baseImageArn", "Base Image ARN"],
                ["ingressConnectorArn", "Ingress Connector ARN"],
                ["egressConnectorArn", "Egress Connector ARN"],
              ] as Array<[keyof DeployConfig, string]>
            ).map(([key, label]) => (
              <label key={key} className="field">
                <span>{label}</span>
                <input
                  value={overrides[key] ?? ""}
                  placeholder={config[key]}
                  onChange={(e) => setOv(key, e.target.value)}
                />
              </label>
            ))}
            <p className="hint">
              Prefilled from your <code>.env</code>. Edits apply to the next
              deploy only. Run <code>npm run setup:aws</code> to create the
              bucket + roles.
            </p>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="source-tabs">
          <button
            className={source === "github" ? "tab active" : "tab"}
            onClick={() => setSource("github")}
          >
            From GitHub URL
          </button>
          <button
            className={source === "upload" ? "tab active" : "tab"}
            onClick={() => setSource("upload")}
          >
            Upload Dockerfile + zip
          </button>
        </div>

        <label className="field">
          <span>Image name</span>
          <input
            value={name}
            placeholder="hello-world (auto from repo if blank)"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        {source === "github" ? (
          <label className="field">
            <span>Public GitHub repository URL</span>
            <input
              value={repoUrl}
              placeholder="https://github.com/owner/repo (must contain a Dockerfile)"
              onChange={(e) => setRepoUrl(e.target.value)}
            />
          </label>
        ) : (
          <div className="upload-row">
            <label className="field file">
              <span>Dockerfile</span>
              <input
                type="file"
                onChange={(e) => setDockerfile(e.target.files?.[0])}
              />
              {dockerfile && <em>{dockerfile.name}</em>}
            </label>
            <label className="field file">
              <span>Code (.zip)</span>
              <input
                type="file"
                accept=".zip"
                onChange={(e) => setCodeZip(e.target.files?.[0])}
              />
              {codeZip && <em>{codeZip.name}</em>}
            </label>
          </div>
        )}

        <button
          className="panel-toggle slim"
          onClick={() => setShowAdvanced((s) => !s)}
        >
          <span>Advanced options</span>
          <span className="chev">{showAdvanced ? "▾" : "▸"}</span>
        </button>
        {showAdvanced && (
          <div className="settings-grid">
            <label className="field">
              <span>Auto-suspend after idle (s)</span>
              <input
                type="number"
                value={maxIdle}
                onChange={(e) => setMaxIdle(Number(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Terminate after suspended (s)</span>
              <input
                type="number"
                value={suspendedFor}
                onChange={(e) => setSuspendedFor(Number(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Max lifetime (s, ≤ 28800)</span>
              <input
                type="number"
                value={maxDuration}
                onChange={(e) => setMaxDuration(Number(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Auth token expiry (min)</span>
              <input
                type="number"
                value={tokenExpiry}
                onChange={(e) => setTokenExpiry(Number(e.target.value))}
              />
            </label>
          </div>
        )}

        <button className="deploy" disabled={!canDeploy} onClick={onDeploy}>
          {busy ? "Launching…" : "Launch MicroVM"}
        </button>
        {configIncomplete && (
          <p className="hint warn-text">
            Set an S3 bucket and build role ARN in AWS Settings first.
          </p>
        )}
        {error && <p className="error-box">{error}</p>}
      </section>

      {job && (
        <section className="panel">
          <div className="steps">
            {job.steps.map((s) => (
              <div key={s.key} className={`step ${s.status}`}>
                <span className="step-icon">{STEP_ICON[s.status]}</span>
                <span>{s.label}</span>
              </div>
            ))}
          </div>

          <div className="log" ref={logRef}>
            {job.logs.map((l, i) => (
              <div key={i} className={`log-line ${l.level}`}>
                <span className="log-time">
                  {new Date(l.ts).toLocaleTimeString()}
                </span>
                <span>{l.message}</span>
              </div>
            ))}
            {job.logs.length === 0 && <div className="log-line">Starting…</div>}
          </div>

          {job.status === "failed" && (
            <p className="error-box">{job.error ?? "Deploy failed."}</p>
          )}

          {job.result && (
            <div className="result">
              <h2>MicroVM is live 🎉</h2>
              <div className="result-row">
                <label>Endpoint</label>
                <code>{job.result.url}</code>
                <CopyButton value={job.result.url} />
              </div>
              <div className="result-row">
                <label>MicroVM ID</label>
                <code>{job.result.microvmId}</code>
                <CopyButton value={job.result.microvmId} />
              </div>
              <div className="result-row">
                <label>Auth token</label>
                <code className="truncate">{job.result.authToken}</code>
                <CopyButton value={job.result.authToken} />
              </div>
              <div className="result-block">
                <label>
                  Try it (token expires in {job.result.expiresInMinutes} min)
                </label>
                <pre>{job.result.curl}</pre>
                <CopyButton value={job.result.curl} />
              </div>
              <button
                className="terminate"
                disabled={terminated}
                onClick={onTerminate}
              >
                {terminated ? "Terminated" : "Terminate MicroVM"}
              </button>
            </div>
          )}
        </section>
      )}

      <footer>
        Runs locally with your AWS credentials · Lambda MicroVMs ·{" "}
        <code>us-east-1</code> &amp; friends
      </footer>
    </div>
  );
}
