// Produit dist/cx-analyzer.html : une page autonome (scripts, styles et circuit d'exemple inclus), ouvrable sans serveur.
const fs = require("fs"), path = require("path"), R = (p) => fs.readFileSync(path.join(__dirname, p), "utf8");
let html = R("index.html");
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, p) => "<style>" + R(p) + "</style>");
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, p) => "<script>" + R(p).replace(/<\/script/gi, "<\\/script") + "</script>");
html = html.replace("/*__SAMPLE__*/null", () => R("samples/cx_stains.circuit.json"));
fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "dist/cx-analyzer.html"), html);
console.log("dist/cx-analyzer.html", Math.round(html.length / 1024) + " Ko");
