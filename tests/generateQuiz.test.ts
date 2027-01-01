import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { GenerationCancelledError, generateQuiz } from '../src/lib/ollama.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubReply(body: string, init?: ResponseInit) {
  globalThis.fetch = async () => new Response(body, init);
}

// Never answers: the request fails only once its signal aborts.
function stubSilentServer() {
  globalThis.fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    });
}

// Sends the headers and part of the body, then goes silent until aborted.
function stubStalledBody() {
  globalThis.fetch = async (_url, init) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"response": "'));
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      }),
    );
}

// AbortSignal.timeout doesn't keep Node running by itself, so a test waiting
// on nothing else would be abandoned before the timeout fires.
async function keepAlive<T>(work: Promise<T>): Promise<T> {
  const timer = setInterval(() => {}, 1000);
  try {
    return await work;
  } finally {
    clearInterval(timer);
  }
}

test('returns the text the model generated', async () => {
  stubReply(JSON.stringify({ response: '{"questions": []}' }));
  assert.equal(await generateQuiz('Rome'), '{"questions": []}');
});

test('returns an empty string when the reply has no text', async () => {
  for (const body of ['{}', 'null', '{"response": 5}']) {
    stubReply(body);
    assert.equal(await generateQuiz('Rome'), '', body);
  }
});

test('points at the in-app setup when the model is missing', async () => {
  stubReply('{"error": "model \'m\' not found"}', { status: 404 });
  await assert.rejects(generateQuiz('Rome', 'm'), /Model "m" isn't installed.*Setup local model/);
});

test("passes on Ollama's own reason for other failures", async () => {
  stubReply('{"error": "out of memory"}', { status: 500 });
  await assert.rejects(generateQuiz('Rome'), /out of memory/);
  stubReply('<html>', { status: 502, statusText: 'Bad Gateway' });
  await assert.rejects(generateQuiz('Rome'), /Bad Gateway/);
});

test('says so when Ollama is unreachable or its reply is unreadable', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(generateQuiz('Rome'), /Could not reach Ollama/);
  stubReply('not json');
  await assert.rejects(generateQuiz('Rome'), /unreadable response/);
});

test('reports a timeout before or during the reply', async () => {
  for (const stub of [stubSilentServer, stubStalledBody]) {
    stub();
    await assert.rejects(keepAlive(generateQuiz('Rome', 'm', undefined, 20)), /took longer than 0.02s/, stub.name);
  }
});

test('reports a cancel before or during the reply', async () => {
  for (const stub of [stubSilentServer, stubStalledBody]) {
    stub();
    const controller = new AbortController();
    const quiz = generateQuiz('Rome', 'm', controller.signal);
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(keepAlive(quiz), GenerationCancelledError, stub.name);
  }
});
