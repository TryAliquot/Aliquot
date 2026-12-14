import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../dist/", import.meta.url));
const port = Number(process.env.PORT || 4188);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};
await stat(path.join(root, "index.html"));
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    let target = path.resolve(root, "." + pathname);
    if (
      path.relative(root, target).startsWith("..") ||
      !["GET", "HEAD"].includes(req.method)
    ) {
      res.writeHead(403).end();
      return;
    }
    if (
      pathname === "/" ||
      pathname === "/dashboard" ||
      pathname === "/guide" ||
      pathname === "/case-study" ||
      /^\/[a-z0-9-]+\.(ely|hl)$/.test(pathname) ||
      /^\/w\/0x[a-fA-F0-9]{40}$/.test(pathname)
    )
      target = path.join(root, "index.html");
    const data = await readFile(target);
    const ext = path.extname(target);
    const headers = {
      "Content-Type": types[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Content-Length": data.length,
    };
    if (ext === ".mp4") {
      headers["Accept-Ranges"] = "bytes";
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
      if (match && (match[1] || match[2])) {
        const start = match[1]
          ? Number(match[1])
          : Math.max(0, data.length - Number(match[2]));
        const end =
          match[1] && match[2]
            ? Math.min(data.length - 1, Number(match[2]))
            : data.length - 1;
        if (start > end || start >= data.length) {
          res
            .writeHead(416, { "Content-Range": "bytes */" + data.length })
            .end();
          return;
        }
        headers["Content-Range"] =
          "bytes " + start + "-" + end + "/" + data.length;
        headers["Content-Length"] = end - start + 1;
        res.writeHead(206, headers);
        res.end(
          req.method === "HEAD" ? undefined : data.subarray(start, end + 1),
        );
        return;
      }
    }
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : data);
  } catch {
    res.writeHead(404).end("Not found");
  }
});
server.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () =>
  console.log("Aliquot preview at http://127.0.0.1:" + port),
);
