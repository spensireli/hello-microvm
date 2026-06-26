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
  endpoint: string; // host (no scheme), as returned by RunMicrovm
  url: string; // full https URL
  proxyPath: string; // local reverse-proxy path, e.g. /proxy/<id>/ (browser-openable)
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

export const DEPLOY_STEPS: Array<Pick<JobStep, "key" | "label">> = [
  { key: "artifact", label: "Prepare code artifact (Dockerfile + code → zip)" },
  { key: "upload", label: "Upload artifact to S3" },
  { key: "create-image", label: "Create MicroVM image (build + snapshot)" },
  { key: "wait-image", label: "Wait for image build to complete" },
  { key: "run", label: "Run MicroVM" },
  { key: "wait-running", label: "Wait for MicroVM to reach RUNNING" },
  { key: "token", label: "Create auth token & endpoint URL" },
];
