import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { pullModel } from '../src/lib/ollama.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// Serves the given text chunks as Ollama's streamed reply. With `hang`, the
// stream then goes silent until the request is aborted.
function stubPull(chunks: string[], { hang = false } = {}) {
  globalThis.fetch = async (_url, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        if (hang) init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        else controller.close();
      },
    });
    return new Response(body);
  };
}

const layer = (digest: string, total: number, completed?: number) =>
  JSON.stringify({ status: `pulling ${digest}`, digest, total, completed }) + '\n';
const SUCCESS = '{"status":"success"}\n';

test('reports each new download percentage once', async () => {
  stubPull(['{"status":"pulling manifest"}\n', layer('a', 200), layer('a', 200, 100), layer('a', 200, 101), layer('a', 200, 200), SUCCESS]);
  const seen: number[] = [];
  await pullModel('m', (p) => seen.push(p));
  assert.deepEqual(seen, [0, 50, 100]);
});

test('reads progress lines split across network chunks', async () => {
  const text = layer('a', 100, 40) + SUCCESS.trim();
  stubPull([text.slice(0, 15), text.slice(15, 70), text.slice(70)]);
  const seen: number[] = [];
  await pullModel('m', (p) => seen.push(p));
  assert.deepEqual(seen, [40]);
});

test('progress never goes backwards when another layer starts', async () => {
  stubPull([layer('a', 100, 80), layer('b', 100, 0), layer('a', 100, 100), layer('b', 100, 90), SUCCESS]);
  const seen: number[] = [];
  await pullModel('m', (p) => seen.push(p));
  assert.deepEqual(seen, [80, 95]);
});

test('surfaces an error sent partway through the stream', async () => {
  stubPull([layer('a', 100, 10), '{"error":"no space left on device"}\n']);
  await assert.rejects(pullModel('m'), /no space left on device/);
});

test('a stream that ends without success is a failed download', async () => {
  stubPull([layer('a', 100, 10)]);
  await assert.rejects(pullModel('m'), /interrupted/);
});

test('gives up once the download goes silent', async () => {
  stubPull([layer('a', 100, 10)], { hang: true });
  await assert.rejects(pullModel('m', undefined, 20), /stalled/);
});
