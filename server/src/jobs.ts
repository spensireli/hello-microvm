import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  DEPLOY_STEPS,
  type Job,
  type JobLogLevel,
  type JobStep,
  type JobStepStatus,
  type DeployResult,
} from "./types.js";

/**
 * In-memory job store with an EventEmitter so the SSE endpoint can stream
 * updates. Fine for a single-user local tool; jobs are lost on restart.
 */
class JobStore {
  private jobs = new Map<string, Job>();
  private emitter = new EventEmitter();

  create(name: string): Job {
    const job: Job = {
      id: randomUUID(),
      name,
      status: "running",
      createdAt: Date.now(),
      steps: DEPLOY_STEPS.map(
        (s): JobStep => ({ ...s, status: "pending" }),
      ),
      logs: [],
    };
    this.jobs.set(job.id, job);
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  private emit(job: Job): void {
    this.emitter.emit(job.id, job);
  }

  subscribe(id: string, listener: (job: Job) => void): () => void {
    this.emitter.on(id, listener);
    return () => this.emitter.off(id, listener);
  }

  log(id: string, level: JobLogLevel, message: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    job.logs.push({ ts: Date.now(), level, message });
    this.emit(job);
  }

  step(id: string, key: string, status: JobStepStatus): void {
    const job = this.jobs.get(id);
    if (!job) return;
    const step = job.steps.find((s) => s.key === key);
    if (step) step.status = status;
    this.emit(job);
  }

  succeed(id: string, result: DeployResult): void {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = "succeeded";
    job.result = result;
    this.emit(job);
  }

  fail(id: string, error: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = "failed";
    job.error = error;
    for (const s of job.steps) if (s.status === "running") s.status = "error";
    this.emit(job);
  }
}

export const jobs = new JobStore();
