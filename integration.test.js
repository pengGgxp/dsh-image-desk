import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { createSettings } from './settings.js';
import { register } from './tools.js';

// All credentials are synthetic. The provider below is only an in-process spy.
const customURL = 'https://images-a.example/v1';
const otherURL = 'https://images-b.example/v1';
const customKey = 'synthetic-image-custom-key';
const otherKey = 'synthetic-image-replacement-key';
const providerModels = ['image-alpha', 'image-beta', 'image-gamma'];
const selection = { models: ['image-alpha', 'image-beta'], model: 'image-beta' };

function fixture({ list } = {}) {
  const records = new Map();
  const calls = [];
  const credentials = {
    async readRecord(name) { return structuredClone(records.get(name)); },
    async modifyRecord(name, change) {
      const revised = await change(structuredClone(records.get(name)));
      records.set(name, structuredClone(revised));
      return structuredClone(revised);
    },
  };
  const listModels = async input => {
    calls.push(input);
    return list ? list(input) : [...providerModels];
  };
  const open = () => createSettings(credentials, listModels);
  return { settings: open(), open, credentials, records, calls };
}

function excludesKey(value, key) {
  assert.ok(!inspect(value, { showHidden: true, depth: null }).includes(key),
    'a public result or error included the synthetic API key');
}

test('refresh previews provider IDs; saved selection and explicit default survive reopening and feed image_models', async () => {
  const { settings, open, calls } = fixture();
  const before = await settings.get();
  assert.equal(before.hasKey, false);
  const refreshed = await settings.list({ baseURL: `${customURL}/`, apiKey: customKey });
  assert.deepEqual(refreshed, { models: providerModels });
  assert.deepEqual(calls, [{ baseURL: customURL, apiKey: customKey }]);
  assert.deepEqual(await settings.get(), before, 'refreshing a draft must not save it');

  const saved = await settings.save({ baseURL: customURL, apiKey: customKey, ...selection, available: refreshed.models });
  assert.deepEqual(saved, { baseURL: customURL, hasKey: true, ...selection, available: providerModels });
  excludesKey(saved, customKey);
  const reopened = open();
  assert.deepEqual(await reopened.get(), saved);

  const tools = new Map();
  register({ tools: { register(definition) { tools.set(definition.name, definition); } } }, reopened.snapshot, reopened.selection);
  assert.deepEqual(await tools.get('image_models').execute({}), selection);
  assert.equal(calls.length, 1, 'reading the selection should not list the provider again');

  // Leaving the field blank for the same normalized URL must not erase the key.
  assert.deepEqual(await reopened.list({ baseURL: `${customURL}/` }), refreshed);
  assert.deepEqual(calls.at(-1), { baseURL: customURL, apiKey: customKey });
  assert.deepEqual(await reopened.save({ baseURL: `${customURL}/`, ...selection, available: providerModels }), saved);
  assert.equal((await open().snapshot()).apiKey, customKey);
});

test('fresh installs have no endpoint, key or preselected models', async () => {
  const { settings, calls } = fixture();
  assert.deepEqual(await settings.get(), { baseURL: '', hasKey: false, models: [], model: '', available: [] });
  await assert.rejects(() => settings.list({baseURL: customURL}));
  assert.equal(calls.length, 0);
});

test('a stored key is not reused for a changed path or origin; explicit replacement binds the new URL', async () => {
  const { settings, open, calls } = fixture();
  const initial = await settings.save({ baseURL: customURL, apiKey: customKey, ...selection });
  for (const changed of ['https://images-a.example/another-base', otherURL]) {
    await assert.rejects(() => settings.list({ baseURL: changed }), Error);
    await assert.rejects(() => settings.save({ baseURL: changed, ...selection }), Error);
  }
  assert.equal(calls.length, 0, 'no provider call may carry an implicitly reused key');
  assert.deepEqual(await open().get(), initial);

  await settings.list({ baseURL: otherURL, apiKey: otherKey });
  assert.deepEqual(calls, [{ baseURL: otherURL, apiKey: otherKey }]);
  assert.deepEqual(await settings.get(), initial, 'trying replacement credentials does not persist them');
  await settings.save({ baseURL: otherURL, apiKey: otherKey, ...selection });
  assert.equal((await open().snapshot()).apiKey, otherKey);
  await assert.rejects(() => open().list({ baseURL: customURL }), Error);
  await open().list({ baseURL: otherURL });
  assert.deepEqual(calls, [
    { baseURL: otherURL, apiKey: otherKey },
    { baseURL: otherURL, apiKey: otherKey },
  ]);
});

test('reject a default that is available upstream but not checked, without overwriting the old selection', async () => {
  const { settings, calls, open } = fixture();
  const saved = await settings.save({ baseURL: customURL, apiKey: customKey, ...selection, available: providerModels });
  await assert.rejects(() => settings.save({
    baseURL: customURL, models: ['image-alpha'], model: 'image-gamma', available: providerModels,
  }), Error);
  assert.deepEqual(await open().get(), saved);
  assert.equal(calls.length, 0);
});

test('provider and credential-store failures do not expose a key in the public error', async () => {
  const { settings, credentials, calls } = fixture({
    list({ apiKey }) { throw new Error(`HTTP 401; Authorization: Bearer ${apiKey}`, { cause: { apiKey } }); },
  });
  const saved = await settings.save({ baseURL: customURL, apiKey: customKey, ...selection });
  const expectSafeError = async operation => {
    await assert.rejects(operation, error => {
      assert.ok(error instanceof Error);
      excludesKey(error, customKey);
      return true;
    });
  };
  await expectSafeError(() => settings.list({ baseURL: customURL }));
  assert.deepEqual(calls, [{ baseURL: customURL, apiKey: customKey }]);

  credentials.modifyRecord = async () => {
    throw new Error(`simulated store write failure with ${customKey}`, { cause: { apiKey: customKey } });
  };
  await expectSafeError(() => settings.save({ baseURL: customURL, models: selection.models, model: 'image-alpha' }));
  assert.deepEqual(await settings.get(), saved);
});
