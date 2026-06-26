import {
  LambdaMicrovmsClient,
  CreateMicrovmImageCommand,
  GetMicrovmImageCommand,
  RunMicrovmCommand,
  GetMicrovmCommand,
  ListMicrovmsCommand,
  CreateMicrovmAuthTokenCommand,
  TerminateMicrovmCommand,
} from "@aws-sdk/client-lambda-microvms";

type Logger = (message: string) => void;

export interface IdlePolicy {
  autoResumeEnabled: boolean;
  maxIdleDurationSeconds: number;
  suspendedDurationSeconds: number;
}

export const DEFAULT_IDLE_POLICY: IdlePolicy = {
  autoResumeEnabled: true,
  maxIdleDurationSeconds: 900,
  suspendedDurationSeconds: 300,
};

function client(region: string): LambdaMicrovmsClient {
  return new LambdaMicrovmsClient({ region });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function createImage(opts: {
  region: string;
  name: string;
  artifactUri: string;
  baseImageArn: string;
  buildRoleArn: string;
}): Promise<{ imageArn: string }> {
  const res = await client(opts.region).send(
    new CreateMicrovmImageCommand({
      name: opts.name,
      codeArtifact: { uri: opts.artifactUri },
      baseImageArn: opts.baseImageArn,
      buildRoleArn: opts.buildRoleArn,
    }),
  );
  const imageArn = res.imageArn ?? opts.name;
  return { imageArn };
}

/**
 * Polls GetMicrovmImage until the build reaches a terminal state. Returns the
 * active image version once the build succeeds.
 */
export async function waitForImage(opts: {
  region: string;
  imageIdentifier: string;
  log: Logger;
  intervalMs?: number;
  timeoutMs?: number;
}): Promise<{ imageVersion: string }> {
  const interval = opts.intervalMs ?? 5000;
  const timeout = opts.timeoutMs ?? 15 * 60 * 1000;
  const start = Date.now();
  let last = "";
  while (true) {
    const res = await client(opts.region).send(
      new GetMicrovmImageCommand({ imageIdentifier: opts.imageIdentifier }),
    );
    const state: string = res.state ?? "UNKNOWN";
    if (state !== last) {
      opts.log(`Image state: ${state}`);
      last = state;
    }
    if (state === "CREATED" || state === "UPDATED") {
      // An image can be CREATED while its only version FAILED to build.
      if (!res.latestActiveImageVersion && res.latestFailedImageVersion) {
        throw new Error(
          `Image build failed (version ${res.latestFailedImageVersion}). ` +
            `See CloudWatch logs under /aws/lambda/microvms/<image-name>.`,
        );
      }
      return { imageVersion: res.latestActiveImageVersion ?? "1.0" };
    }
    if (/FAIL/i.test(state)) {
      throw new Error(
        `Image build failed (state ${state}). ` +
          `See CloudWatch logs under /aws/lambda/microvms/<image-name>.`,
      );
    }
    if (Date.now() - start > timeout) {
      throw new Error(`Timed out waiting for image build (last state: ${state}).`);
    }
    await sleep(interval);
  }
}

export interface RunningMicrovm {
  microvmId: string;
  endpoint: string;
  imageVersion: string;
}

export async function runMicrovm(opts: {
  region: string;
  imageIdentifier: string;
  executionRoleArn?: string;
  ingressConnectorArn: string;
  egressConnectorArn: string;
  idlePolicy: IdlePolicy;
  maximumDurationInSeconds?: number;
}): Promise<RunningMicrovm> {
  const input: any = {
    imageIdentifier: opts.imageIdentifier,
    ingressNetworkConnectors: [opts.ingressConnectorArn],
    egressNetworkConnectors: [opts.egressConnectorArn],
    idlePolicy: opts.idlePolicy,
  };
  if (opts.executionRoleArn) input.executionRoleArn = opts.executionRoleArn;
  if (opts.maximumDurationInSeconds)
    input.maximumDurationInSeconds = opts.maximumDurationInSeconds;

  const res = await client(opts.region).send(new RunMicrovmCommand(input));
  if (!res.microvmId || !res.endpoint) {
    throw new Error("RunMicrovm did not return a microvmId/endpoint.");
  }
  return {
    microvmId: res.microvmId,
    endpoint: res.endpoint,
    imageVersion: res.imageVersion ?? "1.0",
  };
}

export async function waitForRunning(opts: {
  region: string;
  microvmId: string;
  log: Logger;
  intervalMs?: number;
  timeoutMs?: number;
}): Promise<void> {
  const interval = opts.intervalMs ?? 2000;
  const timeout = opts.timeoutMs ?? 3 * 60 * 1000;
  const start = Date.now();
  let last = "";
  while (true) {
    const res: any = await client(opts.region).send(
      new GetMicrovmCommand({ microvmIdentifier: opts.microvmId } as any),
    );
    const state: string = res.state ?? "UNKNOWN";
    if (state !== last) {
      opts.log(`MicroVM state: ${state}`);
      last = state;
    }
    if (state === "RUNNING") return;
    if (state === "TERMINATED" || state === "TERMINATING") {
      const reason = res.stateReason ? ` — ${res.stateReason}` : "";
      throw new Error(`MicroVM entered ${state} before becoming ready${reason}.`);
    }
    if (Date.now() - start > timeout) {
      throw new Error(`Timed out waiting for MicroVM to run (last state: ${state}).`);
    }
    await sleep(interval);
  }
}

export async function createAuthToken(opts: {
  region: string;
  microvmId: string;
  expirationInMinutes: number;
}): Promise<string> {
  const res: any = await client(opts.region).send(
    new CreateMicrovmAuthTokenCommand({
      microvmIdentifier: opts.microvmId,
      expirationInMinutes: opts.expirationInMinutes,
      allowedPorts: [{ allPorts: {} }],
    } as any),
  );
  // authToken is an object keyed by the header name, e.g. { "X-aws-proxy-auth": "..." }
  const token =
    res.authToken?.["X-aws-proxy-auth"] ??
    res.authToken?.token ??
    (typeof res.authToken === "string" ? res.authToken : undefined);
  if (!token) throw new Error("CreateMicrovmAuthToken did not return a token.");
  return token as string;
}

export interface MicrovmSummary {
  microvmId: string;
  state: string;
  endpoint?: string;
  imageArn?: string;
  imageVersion?: string;
  startedAt?: string;
}

/** Lists every MicroVM in the account/region (paginated). */
export async function listMicrovms(opts: {
  region: string;
}): Promise<MicrovmSummary[]> {
  const c = client(opts.region);
  const out: MicrovmSummary[] = [];
  let nextToken: string | undefined;
  do {
    const res = await c.send(
      new ListMicrovmsCommand({ nextToken, maxResults: 50 }),
    );
    for (const it of res.items ?? []) {
      if (!it.microvmId) continue;
      out.push({
        microvmId: it.microvmId,
        state: it.state ?? "UNKNOWN",
        imageArn: it.imageArn,
        imageVersion: it.imageVersion,
        startedAt: it.startedAt?.toISOString(),
      });
    }
    nextToken = res.nextToken;
  } while (nextToken);
  return out;
}

/** Fetches a single MicroVM including its endpoint. */
export async function getMicrovmDetails(opts: {
  region: string;
  microvmId: string;
}): Promise<MicrovmSummary> {
  const res = await client(opts.region).send(
    new GetMicrovmCommand({ microvmIdentifier: opts.microvmId }),
  );
  return {
    microvmId: res.microvmId ?? opts.microvmId,
    state: res.state ?? "UNKNOWN",
    endpoint: res.endpoint,
    imageArn: res.imageArn,
    imageVersion: res.imageVersion,
    startedAt: res.startedAt?.toISOString(),
  };
}

export async function terminateMicrovm(opts: {
  region: string;
  microvmId: string;
}): Promise<void> {
  await client(opts.region).send(
    new TerminateMicrovmCommand({ microvmIdentifier: opts.microvmId } as any),
  );
}
