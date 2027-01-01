import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
const port = Number(process.argv[3] || 8931);
const mime = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".html": "text/html", ".onnx": "application/octet-stream", ".wav": "audio/wav" };

http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end("nf"); return; }
  res.writeHead(200, { "content-type": mime[path.extname(p)] || "application/octet-stream", "content-length": fs.statSync(p).size, "cache-control": "no-store" });
  fs.createReadStream(p).pipe(res);
}).listen(port, "127.0.0.1", () => console.log("listening", port));
