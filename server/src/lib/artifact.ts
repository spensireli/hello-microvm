import AdmZip from "adm-zip";
import * as tar from "tar";
import { mkdtemp, rm, readdir, writeFile, stat } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

type Logger = (message: string) => void;

export interface ParsedRepo {
  owner: string;
  repo: string;
  ref?: string;
  subdir?: string;
}

/**
 * Accepts the common GitHub URL shapes:
 *   https://github.com/owner/repo
 *   https://github.com/owner/repo.git
 *   https://github.com/owner/repo/tree/<branch>
 *   https://github.com/owner/repo/tree/<branch>/sub/dir
 */
export function parseGithubUrl(input: string): ParsedRepo {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error(`Not a valid URL: "${input}"`);
  }
  if (!/github\.com$/i.test(url.hostname)) {
    throw new Error("Only public github.com repository URLs are supported.");
  }
  const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length < 2) {
    throw new Error("URL must look like https://github.com/<owner>/<repo>");
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  let ref: string | undefined;
  let subdir: string | undefined;
  if (parts[2] === "tree" && parts[3]) {
    ref = parts[3];
    if (parts.length > 4) subdir = parts.slice(4).join("/");
  }
  return { owner, repo, ref, subdir };
}

const SKIP = new Set([".git", "node_modules", ".DS_Store"]);

function zipFolder(dir: string): Buffer {
  const zip = new AdmZip();
  zip.addLocalFolder(dir, "", (entry) => {
    const top = entry.split(/[\\/]/)[0];
    return !SKIP.has(top);
  });
  return zip.toBuffer();
}

async function hasDockerfile(dir: string): Promise<boolean> {
  try {
    const s = await stat(path.join(dir, "Dockerfile"));
    return s.isFile();
  } catch {
    return false;
  }
}

/** Downloads a public GitHub repo tarball and repackages it into an artifact zip. */
export async function buildArtifactFromGithub(
  repoUrl: string,
  log: Logger,
): Promise<Buffer> {
  const { owner, repo, ref, subdir } = parseGithubUrl(repoUrl);
  const tarballUrl = `https://api.github.com/repos/${owner}/${repo}/tarball/${ref ?? ""}`;
  log(`Downloading ${owner}/${repo}${ref ? `@${ref}` : ""} from GitHub…`);

  const res = await fetch(tarballUrl, {
    headers: {
      "User-Agent": "hello-microvm",
      Accept: "application/vnd.github+json",
    },
  });
  if (!res.ok || !res.body) {
    throw new Error(
      `GitHub download failed (HTTP ${res.status}). Check the URL is a public repo.`,
    );
  }

  const work = await mkdtemp(path.join(tmpdir(), "microvm-gh-"));
  try {
    const tarPath = path.join(work, "repo.tar.gz");
    await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tarPath));

    const extractDir = path.join(work, "src");
    await mkdtemp(extractDir).catch(() => {});
    const { mkdir } = await import("node:fs/promises");
    await mkdir(extractDir, { recursive: true });
    await tar.x({ file: tarPath, cwd: extractDir });

    // GitHub tarballs contain a single top-level directory: owner-repo-<sha>/
    const entries = await readdir(extractDir, { withFileTypes: true });
    const topDir = entries.find((e) => e.isDirectory());
    if (!topDir) throw new Error("Downloaded archive was empty.");
    let rootDir = path.join(extractDir, topDir.name);
    if (subdir) {
      rootDir = path.join(rootDir, subdir);
      const s = await stat(rootDir).catch(() => null);
      if (!s?.isDirectory()) {
        throw new Error(`Subdirectory "${subdir}" not found in the repository.`);
      }
      log(`Using subdirectory "${subdir}" as the artifact root.`);
    }

    if (!(await hasDockerfile(rootDir))) {
      throw new Error(
        "No Dockerfile found at the repository root" +
          (subdir ? ` (in "${subdir}")` : "") +
          ". The repo must contain a Dockerfile.",
      );
    }

    log("Packaging Dockerfile + code into a zip artifact…");
    const buf = zipFolder(rootDir);
    log(`Artifact ready (${(buf.length / 1024).toFixed(1)} KB).`);
    return buf;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * Builds an artifact from a user-uploaded code zip and/or a standalone
 * Dockerfile. If both are provided, the Dockerfile is injected at the zip root
 * (overwriting any existing one). At least one must yield a Dockerfile.
 */
export async function buildArtifactFromUpload(
  codeZip: Buffer | undefined,
  dockerfile: Buffer | undefined,
  log: Logger,
): Promise<Buffer> {
  const work = await mkdtemp(path.join(tmpdir(), "microvm-up-"));
  try {
    const { mkdir } = await import("node:fs/promises");
    const root = path.join(work, "root");
    await mkdir(root, { recursive: true });

    if (codeZip) {
      log("Extracting uploaded code zip…");
      const zip = new AdmZip(codeZip);
      zip.extractAllTo(root, true);
    }

    if (dockerfile) {
      log("Adding provided Dockerfile at artifact root…");
      await writeFile(path.join(root, "Dockerfile"), dockerfile);
    }

    if (!(await hasDockerfile(root))) {
      throw new Error(
        "No Dockerfile found. Provide a Dockerfile file, or include one at the " +
          "root of your code zip.",
      );
    }

    log("Packaging Dockerfile + code into a zip artifact…");
    const buf = zipFolder(root);
    log(`Artifact ready (${(buf.length / 1024).toFixed(1)} KB).`);
    return buf;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
