// Serveur statique minimal, sans dépendance : node server.js  ->  http://localhost:3000
const http = require("http"), fs = require("fs"), path = require("path"), PORT = process.env.PORT || 3000;
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".css": "text/css" };
http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split("?")[0]); if (url === "/") url = "/index.html";
  const file = path.join(__dirname, path.normalize(url));
  if (!file.startsWith(__dirname) || /node_modules|\.git/.test(file)) { res.writeHead(403); return res.end("forbidden"); }
  fs.readFile(file, (err, buf) => { if (err) { res.writeHead(404); return res.end("not found"); } res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }); res.end(buf); });
}).listen(PORT, () => console.log(`Cyclocross Analyzer : http://localhost:${PORT}`));
