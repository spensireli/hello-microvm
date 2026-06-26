export interface DeployConfig {
  region: string;
  bucket: string;
  buildRoleArn: string;
  executionRoleArn: string;
  baseImageArn: string;
  ingressConnectorArn: string;
  egressConnectorArn: string;
}

export type JobStepStatus = "pending" | "running" | "done" | "error";
export interface JobStep {
  key: string;
  label: string;
  status: JobStepStatus;
}
export type JobLogLevel = "info" | "warn" | "error" | "success";
export interface JobLogEntry {
  ts: number;
  level: JobLogLevel;
  message: string;
}
export interface DeployResult {
  microvmId: string;
  endpoint: string;
  url: string;
  proxyPath: string;
  authToken: string;
  curl: string;
  imageArn: string;
  imageVersion: string;
  expiresInMinutes: number;
}
export interface Job {
  id: string;
  name: string;
  status: "running" | "succeeded" | "failed";
  createdAt: number;
  steps: JobStep[];
  logs: JobLogEntry[];
  result?: DeployResult;
  error?: string;
}

export async function fetchConfig(): Promise<DeployConfig> {
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error("Failed to load config");
  return res.json();
}

export interface DeployPayload {
  name: string;
  source: "github" | "upload";
  repoUrl?: string;
  config?: Partial<DeployConfig>;
  idlePolicy?: {
    autoResumeEnabled: boolean;
    maxIdleDurationSeconds: number;
    suspendedDurationSeconds: number;
  };
  maximumDurationInSeconds?: number;
  tokenExpiryMinutes?: number;
}

export async function startDeploy(
  payload: DeployPayload,
  files: { dockerfile?: File; codeZip?: File },
): Promise<string> {
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  if (files.dockerfile) form.append("dockerfile", files.dockerfile);
  if (files.codeZip) form.append("codeZip", files.codeZip);
  const res = await fetch("/api/deploy", { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Deploy failed to start");
  return data.jobId as string;
}

/** Subscribe to a job's SSE stream. Returns an unsubscribe fn. */
export function subscribeJob(
  jobId: string,
  onUpdate: (job: Job) => void,
): () => void {
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  es.onmessage = (e) => {
    try {
      onUpdate(JSON.parse(e.data));
    } catch {
      /* ignore */
    }
  };
  es.addEventListener("close", () => es.close());
  es.onerror = () => es.close();
  return () => es.close();
}

export interface ExistingMicrovm {
  microvmId: string;
  state: string;
  endpoint?: string;
  url?: string;
  proxyPath: string;
  imageArn?: string;
  imageVersion?: string;
  startedAt?: string;
}

export async function listMicrovms(): Promise<{
  region: string;
  microvms: ExistingMicrovm[];
}> {
  const res = await fetch("/api/microvms");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to list MicroVMs");
  return data;
}

export interface TokenResult {
  microvmId: string;
  url: string;
  proxyPath: string;
  authToken: string;
  curl: string;
  expiresInMinutes: number;
}

export async function getMicrovmToken(microvmId: string): Promise<TokenResult> {
  const res = await fetch(`/api/microvms/${microvmId}/token`, { method: "POST" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to mint token");
  return data;
}

export async function terminateMicrovm(microvmId: string): Promise<void> {
  const res = await fetch(`/api/microvms/${microvmId}/terminate`, {
    method: "POST",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? "Terminate failed");
  }
}
