# hello-world MicroVM example

A zero-dependency Node HTTP server that returns JSON, used to smoke-test the
MicroVM Launcher.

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
