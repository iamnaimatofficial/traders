import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

/**
 * A stand-in for the part of Cloudflare R2 this application uses.
 *
 * It speaks the S3 protocol over HTTP — path-style `PUT`, `HEAD`, `GET` and
 * `DELETE` on `/<bucket>/<key>` — so the real AWS SDK talks to it exactly as it
 * talks to R2: its retries, timeouts and error handling are all genuinely
 * exercised. What it cannot prove is that a real bucket accepts our requests;
 * `npm run storage:check` does that with real credentials.
 */

export const FAKE_BUCKET = 'test-bucket';

export interface FakeObject {
  body: Buffer;
  contentType: string;
  cacheControl: string;
}

export interface FakeS3 {
  /** `http://127.0.0.1:<port>` */
  endpoint: string;
  bucket: string;
  /** Everything currently stored, by key. */
  objects: Map<string, FakeObject>;
  /** Every request seen, in order. */
  calls: { method: string; key: string }[];
  /** Answer the next `count` requests with a failure instead of serving them. */
  failNext(count: number, behaviour: 'status500' | 'reset'): void;
  /** Serve a different body than the one stored, to prove a download is checked. */
  corruptGets(on: boolean): void;
  /** Number of requests of one kind. */
  count(method: string): number;
  /** Forget all objects and calls. */
  reset(): void;
  /** Stop answering: later requests are refused. */
  stop(): Promise<void>;
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function xmlError(response: ServerResponse, status: number, code: string): void {
  const body = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`;
  response.writeHead(status, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

export async function startFakeS3(): Promise<FakeS3> {
  const objects = new Map<string, FakeObject>();
  const calls: { method: string; key: string }[] = [];
  const sockets = new Set<Socket>();
  let failures: { remaining: number; behaviour: 'status500' | 'reset' } = { remaining: 0, behaviour: 'status500' };
  let corrupt = false;

  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://fake');
    const [, , ...rest] = url.pathname.split('/');
    const key = decodeURIComponent(rest.join('/'));
    const method = request.method ?? 'GET';
    calls.push({ method, key });

    // The body is read first even for a request that is about to fail, as a real server would.
    const body = method === 'PUT' ? await readBody(request) : Buffer.alloc(0);

    if (failures.remaining > 0) {
      failures.remaining -= 1;
      if (failures.behaviour === 'reset') {
        request.socket.destroy();
        return;
      }
      xmlError(response, 500, 'InternalError');
      return;
    }

    if (method === 'PUT') {
      objects.set(key, {
        body,
        contentType: String(request.headers['content-type'] ?? ''),
        cacheControl: String(request.headers['cache-control'] ?? ''),
      });
      response.writeHead(200, { etag: '"fake"', 'content-length': 0 });
      response.end();
      return;
    }

    const found = objects.get(key);

    if (method === 'DELETE') {
      objects.delete(key);
      response.writeHead(204);
      response.end();
      return;
    }

    if (!found) {
      if (method === 'HEAD') {
        response.writeHead(404, { 'content-length': 0 });
        response.end();
      } else {
        xmlError(response, 404, 'NoSuchKey');
      }
      return;
    }

    if (method === 'HEAD') {
      response.writeHead(200, {
        'content-length': found.body.byteLength,
        'content-type': found.contentType,
        'cache-control': found.cacheControl,
      });
      response.end();
      return;
    }

    if (method === 'GET') {
      const served = corrupt ? Buffer.concat([Buffer.from('X'), found.body.subarray(1)]) : found.body;
      response.writeHead(200, {
        'content-length': served.byteLength,
        'content-type': found.contentType,
        'cache-control': found.cacheControl,
      });
      response.end(served);
      return;
    }

    xmlError(response, 405, 'MethodNotAllowed');
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    endpoint: `http://127.0.0.1:${port}`,
    bucket: FAKE_BUCKET,
    objects,
    calls,
    failNext(count, behaviour) {
      failures = { remaining: count, behaviour };
    },
    corruptGets(on) {
      corrupt = on;
    },
    count(method) {
      return calls.filter((call) => call.method === method).length;
    },
    reset() {
      objects.clear();
      calls.length = 0;
      failures = { remaining: 0, behaviour: 'status500' };
      corrupt = false;
    },
    stop() {
      return new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      });
    },
  };
}
