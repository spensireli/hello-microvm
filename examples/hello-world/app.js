// Minimal HTTP server for an AWS Lambda MicroVM — listens on port 8080.
// Lambda routes inbound traffic to port 8080 by default and snapshots this
// running process, so there is nothing else to configure.
const http = require("http");

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      status: "ok",
      message: "hello from a Lambda MicroVM",
      path: req.url,
      hostname: require("os").hostname(),
      time: new Date().toISOString(),
    }),
  );
});

server.listen(8080, () => {
  console.log("Listening on port 8080");
});
