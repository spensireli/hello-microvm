# hello-world MicroVM example

A zero-dependency Node HTTP server used to smoke-test the MicroVM Launcher. It
serves a self-contained HTML status page (inline CSS, no external assets — so it
renders correctly through the launcher's path-prefixed browser proxy) showing
the MicroVM's hostname, a stable per-instance UUID, uptime, and platform info.
`GET /health` returns the same data as JSON for curl/health checks.

Set `PORT` to run it locally on another port; it defaults to 8080 (where Lambda
routes MicroVM ingress).

Two ways to use it:

**Upload tab** — select `Dockerfile` here, then zip just `app.js`
(`zip code.zip app.js`) and select that as the code zip.

**GitHub tab** — point the launcher at any public repo that contains a
`Dockerfile` at its root (or a `tree/<branch>/<subdir>` path that does). This
folder mirrors what such a repo should look like.

Once live, the launcher gives you a `curl` command. You should see:

```json
{ "status": "ok", "message": "hello from a Lambda MicroVM", ... }
```
