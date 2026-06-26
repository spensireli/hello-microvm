// Hello-world server for an AWS Lambda MicroVM — listens on port 8080.
// Serves a self-contained HTML page (inline CSS, no external assets, so it works
// through the launcher's path-prefixed browser proxy) and JSON at /health.
const http = require("http");
const os = require("os");

const BOOTED_AT = Date.now();

// A stable per-MicroVM id. Generated lazily on first request (not at module
// load) so it differs across MicroVMs resumed from the same snapshot.
let instanceId;
function getInstanceId() {
  if (!instanceId) instanceId = require("crypto").randomUUID();
  return instanceId;
}

function page() {
  const uptime = ((Date.now() - BOOTED_AT) / 1000).toFixed(1);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Hello from a MicroVM</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: #e6e9f0;
    background: radial-gradient(1200px 600px at 70% -10%, #16203a 0%, #0c0e14 55%);
    overflow: hidden;
  }
  .card {
    position: relative; text-align: center; padding: 48px 44px;
    border: 1px solid #262c3d; border-radius: 20px; background: rgba(20, 24, 36, 0.7);
    backdrop-filter: blur(8px); box-shadow: 0 30px 80px rgba(0,0,0,0.45);
    max-width: 520px; margin: 20px;
  }
  .orb {
    width: 84px; height: 84px; margin: 0 auto 22px; border-radius: 22px;
    background: linear-gradient(135deg, #6ee7b7 0%, #38bdf8 100%);
    display: grid; place-items: center; font-size: 42px; color: #06121a;
    box-shadow: 0 10px 40px rgba(56,189,248,0.4);
    animation: float 4s ease-in-out infinite;
  }
  @keyframes float { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-10px) } }
  h1 { margin: 0 0 8px; font-size: 28px; letter-spacing: -0.02em; }
  .sub { color: #8a93a8; margin: 0 0 26px; font-size: 15px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; text-align: left; }
  .stat { background: #11151f; border: 1px solid #262c3d; border-radius: 12px; padding: 12px 14px; }
  .stat .k { color: #8a93a8; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
  .stat .v {
    color: #e6e9f0; font-size: 14px; margin-top: 4px; word-break: break-all;
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
  }
  .pulse { display: inline-block; width: 8px; height: 8px; border-radius: 50%;
    background: #6ee7b7; margin-right: 7px; box-shadow: 0 0 0 0 rgba(110,231,183,0.7);
    animation: pulse 1.8s infinite; }
  @keyframes pulse {
    0% { box-shadow: 0 0 0 0 rgba(110,231,183,0.6) }
    70% { box-shadow: 0 0 0 9px rgba(110,231,183,0) }
    100% { box-shadow: 0 0 0 0 rgba(110,231,183,0) }
  }
  .foot { margin-top: 24px; color: #4b5468; font-size: 12px; }
  a.refresh { color: #38bdf8; text-decoration: none; }
</style>
</head>
<body>
  <div class="card">
    <div class="orb">▲</div>
    <h1>Hello from a Firecracker MicroVM</h1>
    <p class="sub"><span class="pulse"></span>Running, isolated, and snapshot-booted on AWS Lambda</p>
    <div class="grid">
      <div class="stat"><div class="k">Hostname</div><div class="v">${os.hostname()}</div></div>
      <div class="stat"><div class="k">Instance ID</div><div class="v">${getInstanceId()}</div></div>
      <div class="stat"><div class="k">Uptime</div><div class="v">${uptime}s</div></div>
      <div class="stat"><div class="k">Platform</div><div class="v">${os.platform()} ${os.arch()}</div></div>
      <div class="stat"><div class="k">CPUs</div><div class="v">${os.cpus().length}</div></div>
      <div class="stat"><div class="k">Server time</div><div class="v">${new Date().toISOString()}</div></div>
    </div>
    <p class="foot">
      Served on port 8080 · <a class="refresh" href="">refresh</a> · try
      <code>/health</code> for JSON
    </p>
  </div>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  const wantsJson =
    url === "/health" || (req.headers.accept || "").includes("application/json");

  if (wantsJson) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "ok",
        message: "hello from a Lambda MicroVM",
        instanceId: getInstanceId(),
        hostname: os.hostname(),
        uptimeSeconds: Number(((Date.now() - BOOTED_AT) / 1000).toFixed(1)),
        path: url,
        time: new Date().toISOString(),
      }),
    );
    return;
  }

  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(page());
});

// Lambda routes MicroVM ingress to 8080 by default; PORT override aids local testing.
const PORT = Number(process.env.PORT) || 8080;
server.listen(PORT, () => {
  console.log(`Listening on port ${PORT}`);
});
