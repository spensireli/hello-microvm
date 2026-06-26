/**
 * Tracks running MicroVMs (endpoint + region) so the local reverse proxy can
 * reach them and mint/cache auth tokens on demand. In-memory, single-user.
 */
export interface MicrovmEntry {
  microvmId: string;
  endpoint: string;
  region: string;
  token?: string;
  tokenExpiresAt?: number; // epoch ms
}

const registry = new Map<string, MicrovmEntry>();

export function registerMicrovm(entry: {
  microvmId: string;
  endpoint: string;
  region: string;
}): void {
  const existing = registry.get(entry.microvmId);
  registry.set(entry.microvmId, { ...existing, ...entry });
}

export function getMicrovm(microvmId: string): MicrovmEntry | undefined {
  return registry.get(microvmId);
}

export function setToken(
  microvmId: string,
  token: string,
  expiresAt: number,
): void {
  const entry = registry.get(microvmId);
  if (entry) {
    entry.token = token;
    entry.tokenExpiresAt = expiresAt;
  }
}
