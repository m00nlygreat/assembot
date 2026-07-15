import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { downloadImage } from "../src/image-fetch.js";
import { fetchOpenGraphImage } from "../src/open-graph.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

test("외부 응답의 크기, MIME, 실제 이미지 디코딩을 검증한다", async (context) => {
  const server = http.createServer((request, response) => {
    if (request.url === "/image.png") {
      response.writeHead(200, { "Content-Type": "image/png", "Content-Length": PNG.length });
      response.end(PNG);
      return;
    }
    if (request.url === "/fake.png") {
      response.writeHead(200, { "Content-Type": "image/png" });
      response.end("not an image");
      return;
    }
    if (request.url === "/og") {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end('<meta property="og:image" content="/image.png">');
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end("x".repeat(600_000));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const image = await downloadImage(`${baseUrl}/image.png`, { maxBytes: 1024 });
  assert.equal(image.contentType, "image/png");
  assert.deepEqual(image.buffer, PNG);
  assert.equal(await downloadImage(`${baseUrl}/fake.png`), null);
  assert.equal(await downloadImage(`${baseUrl}/image.png`, { maxBytes: 10 }), null);
  assert.equal(await fetchOpenGraphImage(`${baseUrl}/og`), `${baseUrl}/image.png`);
  assert.equal(await fetchOpenGraphImage(`${baseUrl}/large`), null);
});
