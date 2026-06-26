# MicroVM Launcher

A small local web tool for **[AWS Lambda MicroVMs](https://aws.amazon.com/blogs/aws/run-isolated-sandboxes-with-full-lifecycle-control-aws-lambda-introduces-microvms/)**
(launched June 2026). Give it a public GitHub repo *or* a Dockerfile + code
zip, and it will:

1. package a code artifact (Dockerfile + code → zip),
2. upload it to S3,
3. build a MicroVM **image** (`CreateMicrovmImage`) and wait for the snapshot,
4. **run** a MicroVM (`RunMicrovm`),
5. mint an auth token, and hand you a live HTTPS **endpoint** + ready-to-run
   `curl`.

It runs entirely on your machine with your local AWS credentials. It is **not**
meant to be hosted — there's no auth on the local server.

## Architecture

```
web/     Vite + React + TypeScript UI            → http://localhost:5173
server/  Express + TypeScript API (AWS SDK v3)    → http://localhost:8787
```

The browser can't read your `~/.aws` credentials, `git clone`, or call the AWS
endpoints (CORS), so a tiny local backend does the real work. The Vite dev
server proxies `/api` to it.

## Prerequisites

- Node 20+ and the AWS CLI v2 (for the setup script)
- AWS credentials with access to Lambda MicroVMs, S3, and IAM
- A region where MicroVMs exist: `us-east-1`, `us-east-2`, `us-west-2`,
  `ap-northeast-1`, `eu-west-1`

## Setup

```bash
npm install

# Creates the S3 bucket + IAM build/exec roles and writes .env for you.
npm run setup:aws            # or: bash scripts/setup-aws.sh [bucket] [region]

# If you'd rather configure by hand:
cp .env.example .env         # then fill in bucket + role ARNs
```

`setup-aws.sh` creates:
- an S3 bucket for artifacts,
- `microvm-launcher-build-role` (trusted by `lambda.amazonaws.com`, can read the
  bucket + write CloudWatch logs),
- `microvm-launcher-exec-role` (optional execution role).

## Run

```bash
npm run dev
```

Open the URL Vite prints (**http://localhost:5173** by default — if that port
is taken Vite picks the next free one; the `/api` proxy follows automatically).

- **From GitHub URL** — paste `https://github.com/owner/repo` (must contain a
  `Dockerfile` at the root; `…/tree/<branch>/<subdir>` is also supported).
- **Upload Dockerfile + zip** — pick a `Dockerfile` and/or a `.zip` of your
  code. If both are given, the Dockerfile is placed at the artifact root.

Watch the live build/run log; when it's done you get the endpoint URL, the
MicroVM ID, an `X-aws-proxy-auth` token, and a `curl` you can paste into a
terminal. A **Terminate** button stops the MicroVM (and its charges).

## Try the included example

`examples/hello-world/` is a zero-dependency Node server on port 8080 with a
matching Dockerfile.

```bash
cd examples/hello-world && zip /tmp/code.zip app.js
```

Then in the **Upload** tab choose `examples/hello-world/Dockerfile` and
`/tmp/code.zip`. Or push the folder to a public GitHub repo and use the GitHub
tab.

Once it's live, hit **Open in browser** for a styled status page (hostname,
per-instance UUID, uptime, platform). For JSON, curl `/health`:

```json
{ "status": "ok", "message": "hello from a Lambda MicroVM", "instanceId": "…", ... }
```

## How your app must behave inside a MicroVM

- Listen on **port 8080** (Lambda routes ingress there by default; override per
  request with the `X-aws-proxy-port` header).
- All endpoint access requires the `X-aws-proxy-auth` token — there is no
  unauthenticated access.
- The image is **snapshotted after startup**, so anything unique per instance
  (IDs, secrets) should be generated lazily with a CSPRNG, not at boot.

## Notes & limitations

- The auth token the UI shows expires (default 30 min); re-run to mint another,
  or call `CreateMicrovmAuthToken` yourself.
- Jobs live in memory — restarting the server forgets past runs (the MicroVMs
  keep running on AWS until they idle-terminate or you terminate them).
- This is a first-pass local tool; there is no input sanitization beyond the
  basics and no persistence.

## Config reference (`.env`)

| Variable | Meaning |
| --- | --- |
| `AWS_REGION` | Region for all calls (default `us-east-1`) |
| `AWS_PROFILE` | Optional named profile for credentials |
| `MICROVM_S3_BUCKET` | Bucket for uploaded artifacts |
| `MICROVM_BUILD_ROLE_ARN` | Role Lambda assumes to build images |
| `MICROVM_EXECUTION_ROLE_ARN` | Role the running MicroVM assumes (optional) |
| `MICROVM_BASE_IMAGE_ARN` | Lambda-managed base image (AL2023) |
| `MICROVM_INGRESS_CONNECTOR_ARN` | Ingress connector (default ALL_INGRESS) |
| `MICROVM_EGRESS_CONNECTOR_ARN` | Egress connector (default INTERNET_EGRESS) |
| `PORT` | Local server port (default 8787) |

## License

[Apache License 2.0](LICENSE) © 2026 Spencer Conklin.
