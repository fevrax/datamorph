const http = require("node:http");
const https = require("node:https");

const operations = new Map([
  ["/api/datamorph.meta.v1.MetaService/GetServerInfo", new Set(["GET", "POST"])],
  ["/api/datamorph.share.v1.ShareService/CreateShare", new Set(["POST"])],
  ["/api/datamorph.share.v1.ShareService/ReadShare", new Set(["POST"])],
  ["/api/datamorph.share.v1.ShareService/RevokeShare", new Set(["POST"])],
]);
const maxBytes = 2 * 1024 * 1024;

function requestShare(urlString, method, headers, body, signal) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.hash || !operations.get(url.pathname)?.has(method)) {
      reject(new Error("Invalid share request"));
      return;
    }
    if (body.byteLength > maxBytes) {
      reject(new Error("Share request is too large"));
      return;
    }
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(url, { method, headers, signal }, (response) => {
      const chunks = [];
      let bytes = 0;
      response.on("error", reject);
      response.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > maxBytes) request.destroy(new Error("Share response is too large"));
        else chunks.push(chunk);
      });
      response.on("end", () => resolve({
        status: response.statusCode,
        headers: response.rawHeaders,
        body: Uint8Array.from(Buffer.concat(chunks)),
      }));
    });
    request.on("error", reject);
    request.setTimeout(12_000, () => request.destroy(new Error("Share request timed out")));
    request.end(Buffer.from(body));
  });
}

window.datamorphShareFetch = requestShare;
