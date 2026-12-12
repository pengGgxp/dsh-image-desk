import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import { register } from './tools.js';

function setup(config, getSelection) {
  const tools = new Map();
  const saved = [];
  register({
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name); } },
    attachments: { async saveImage(input) { saved.push(input); return { attachmentId: 'att-1', mediaType: input.mediaType, bytes: input.data.length, width: 1, height: 1, name: input.name }; } },
  }, async () => {
    if (config instanceof Error) throw config;
    return config;
  }, getSelection);
  return { tools, saved, applyConfig(next) { config = next; } };
}

const configured = { baseURL: 'https://provider.example/v1', apiKey: 'test-key', models: ['image-a', 'image-b'], model: 'image-a' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const toolContext = () => ({ signal: new AbortController().signal });

function mockProvider(t, { statusCode = 200, body = { data: [{ b64_json: png.toString('base64') }] } } = {}) {
  const requests = [];
  t.mock.method(https, 'request', (url, options, respond) => {
    const request = new EventEmitter();
    request.end = data => {
      requests.push({ url: url.href, options, data: JSON.parse(data) });
      respond(Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { statusCode, headers: {} }));
    };
    return request;
  });
  return requests;
}

test('image_models reads fresh local settings and exposes checked IDs only', async t => {
  const requests = mockProvider(t);
  const { tools, applyConfig } = setup({ ...configured, models: ['image-a', 'image-a', '', 3] });
  const tool = tools.get('image_models');
  assert.deepEqual(await tool.execute({}, toolContext()), { models: ['image-a'], model: 'image-a' });
  applyConfig({ ...configured, models: ['image-b'] });
  assert.deepEqual(await tool.execute({}, toolContext()), { models: ['image-b'], model: null });
  applyConfig({ ...configured, models: [] });
  assert.deepEqual(await tool.execute({}, toolContext()), { models: [], model: null });
  assert.equal(requests.length, 0);
});

test('image_models does not load provider credentials when given a settings-only reader', async () => {
  const { tools } = setup(new Error('credentials unavailable'), async () => ({ models: ['image-b'], model: 'image-b' }));
  assert.deepEqual(await tools.get('image_models').execute({}, toolContext()), { models: ['image-b'], model: 'image-b' });
});

test('image_create rejects unchecked IDs (including empty and non-exact IDs) before generation', async t => {
  const requests = mockProvider(t);
  const { tools, saved } = setup({ ...configured, models: ['image-a'] });
  for (const model of ['image-b', ' image-a ', 'IMAGE-A', '', null]) {
    await assert.rejects(tools.get('image_create').execute({ prompt: 'a cat', model }, toolContext()), /未勾选/);
  }
  assert.equal(requests.length, 0);
  assert.equal(saved.length, 0);
});

test('image_create does not infer a default, even with one checked model', async t => {
  const requests = mockProvider(t);
  const { tools, saved } = setup({ ...configured, models: ['image-b'] });
  await assert.rejects(tools.get('image_create').execute({ prompt: 'a cat' }, toolContext()), /默认图片模型/);
  assert.equal(requests.length, 0);
  assert.equal(saved.length, 0);
});

test('image_create uses the configured default and renders a durable attachment', async t => {
  const requests = mockProvider(t);
  const { tools, saved } = setup(configured);
  const tool = tools.get('image_create');
  const args = { prompt: 'a cat', size: '1024x1024', quality: 'high' };
  const result = await tool.execute(args, toolContext());
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://provider.example/v1/images/generations');
  assert.deepEqual(requests[0].data, { ...args, model: 'image-a', n: 1 });
  assert.deepEqual(saved, [{ data: png, mediaType: 'image/png', name: 'image-desk.png' }]);
  assert.deepEqual(result, { model: 'image-a', image: { attachmentId: 'att-1', mediaType: 'image/png', bytes: png.length, width: 1, height: 1, name: 'image-desk.png' } });
  assert.deepEqual(tool.output.render(args, result)[1], { type: 'image', attachment: result.image });
});

test('image_create forwards an explicit checked model and does not retry on provider failure', async t => {
  const requests = mockProvider(t, { statusCode: 503, body: { error: { message: 'test-key' } } });
  const { tools, saved } = setup(configured);
  await assert.rejects(tools.get('image_create').execute({ prompt: 'a cat', model: 'image-b' }, toolContext()), /HTTP 503/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].data.model, 'image-b');
  assert.equal(saved.length, 0);
});
