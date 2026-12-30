'use strict';
/* RekAI core tests. Zero-dependency: plain Node.
   Extracts the REKAI CORE section from index.html and exercises the pure
   logic (request building, response parsing, settings validation, i18n,
   history). Browser APIs are not touched here.
   Run: node tests/run-tests.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const m = html.match(/\/\* ==== REKAI CORE BEGIN ==== \*\/([\s\S]*?)\/\* ==== REKAI CORE END ==== \*\//);
if (!m) { console.error('FAIL: REKAI CORE section not found in index.html'); process.exit(1); }
global.window = {};
eval(m[1]);
const R = global.window.REKAI;
if (!R) { console.error('FAIL: REKAI not defined by core section'); process.exit(1); }

let passed = 0, failed = 0;
const pending = [];
function ok(cond, name) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL: ' + name); }
}
function eq(a, b, name) { ok(JSON.stringify(a) === JSON.stringify(b), name + ' (got ' + JSON.stringify(a) + ')'); }

function runPersistence(seed, after, storageOptions) {
  const pStart = html.indexOf('  /* ---------- persistence');
  const pEnd = html.indexOf('  /* ---------- status / errors', pStart);
  if (pStart < 0 || pEnd < 0) throw new Error('persistence block not found');
  const persistence = html.slice(pStart, pEnd);
  const constants = "var LS_SETTINGS = 'rekai.settings.v1', LS_HISTORY = 'rekai.history.v1', LS_LANG = 'rekai.lang.v1';\n";
  const map = new Map(Object.entries(seed || {}));
  const failKeys = (storageOptions && storageOptions.failKeys) || {};
  const writes = [];
  const storage = {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      writes.push([k, String(v)]);
      if (failKeys[k]) throw new Error('denied');
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); }
  };
  const state = {
    lang: 'ja',
    settings: { preset: 'custom', endpoint: '', model: '', apiKey: '', confirmBeforeSend: true },
    history: []
  };
  const src = constants + persistence + '\nloadAll();\nvar historyAfterLoad = state.history.slice();\nvar backupAfterLoad = map.get(R.HISTORY_CORRUPT_BACKUP_KEY);\n' + (after || '') + '\nreturn { state: state, historyAfterLoad: historyAfterLoad, backupAfterLoad: backupAfterLoad, storageReadFailed: storageReadFailed, corruptSettingsFound: typeof corruptSettingsFound !== "undefined" ? corruptSettingsFound : null, corruptHistoryFound: corruptHistoryFound, corruptHistoryBackupFailed: corruptHistoryBackupFailed, values: Object.fromEntries(map), writes: writes };';
  return new Function('R', 'state', 'localStorage', 'navigator', 'map', 'writes', src)(R, state, storage, { language: 'ja-JP' }, map, writes);
}

/* ---- identity / philosophy flags ---- */
eq(R.version, '1.0.0', 'version');
ok(R.config.singleFile && R.config.zeroDep && R.config.localFirst && R.config.zeroTelemetry, 'config flags');

/* ---- presets ---- */
const ids = R.PRESETS.map(p => p.id);
eq(new Set(ids).size, ids.length, 'preset ids unique');
eq(R.presetById('pasture').endpoint, 'http://localhost:8080/v1', 'pasture preset endpoint');
eq(R.presetById('ollama').endpoint, 'http://localhost:11434/v1', 'ollama preset endpoint');
eq(R.presetById('ollama').model, 'llama3.2-vision', 'ollama preset model is vision-capable');
eq(R.presetById('openai').needsKey, true, 'openai preset needs key');
eq(R.presetById('does-not-exist').id, 'custom', 'presetById falls back to custom');
for (const p of R.PRESETS) {
  for (const lang of R.LANGS) ok(typeof p.name[lang] === 'string' && p.name[lang].length > 0, 'preset ' + p.id + ' has name in ' + lang);
}

/* ---- endpoint normalization & settings validation ---- */
eq(R.normalizeEndpoint('  http://localhost:8080/v1/  '), 'http://localhost:8080/v1', 'normalize trims + strips slash');
eq(R.normalizeEndpoint('http://x/v1///'), 'http://x/v1', 'normalize strips many slashes');
eq(R.normalizeEndpoint(''), '', 'normalize empty');
eq(R.normalizeEndpoint(null), '', 'normalize null');
eq(R.normalizeEndpoint(42), '', 'normalize non-string');

eq(R.validateSettings({ endpoint: 'http://localhost:8080/v1', model: 'm' }), { ok: true, errors: [] }, 'valid settings');
eq(R.validateSettings({ endpoint: '', model: 'm' }).errors, ['endpoint-required'], 'endpoint required');
eq(R.validateSettings({ endpoint: 'ftp://x', model: 'm' }).errors, ['endpoint-invalid'], 'ftp endpoint invalid');
eq(R.validateSettings({ endpoint: 'not a url', model: 'm' }).errors, ['endpoint-invalid'], 'garbage endpoint invalid');
eq(R.validateSettings({ endpoint: 'https://api.openai.com/v1', model: ' ' }).errors, ['model-required'], 'model required');
eq(R.validateSettings({}).errors, ['endpoint-required', 'model-required'], 'both missing');
eq(R.validateSettings(null).ok, false, 'null settings not ok');

/* ---- guarded storage access: localStorage itself may throw ---- */
{
  const good = {
    value: null,
    getItem(k) { return this.value; },
    setItem(k, v) { this.value = v; },
    removeItem(k) { this.value = null; }
  };
  eq(R.storageGet(good, 'k'), { ok: true, value: null }, 'storageGet reads a missing value');
  good.value = 'stored';
  eq(R.storageGet(good, 'k'), { ok: true, value: 'stored' }, 'storageGet reads a stored value');
  eq(R.storageSet(good, 'k', 'new'), true, 'storageSet reports success');
  eq(good.value, 'new', 'storageSet writes the value');
  const throwing = {
    getItem(k) { throw new Error('denied'); },
    setItem(k, v) { throw new Error('denied'); },
    removeItem(k) { throw new Error('denied'); }
  };
  eq(R.storageGet(throwing, 'k'), { ok: false, value: null }, 'storageGet catches getItem failure');
  eq(R.storageSet(throwing, 'k', 'v'), false, 'storageSet catches setItem failure');
  eq(R.storageGet(function () { throw new Error('denied'); }, 'k'), { ok: false, value: null }, 'storageGet catches storage getter failure');
  eq(R.storageSet(function () { throw new Error('denied'); }, 'k', 'v'), false, 'storageSet catches storage getter failure');
  eq(R.storageGet(null, 'k'), { ok: false, value: null }, 'storageGet rejects missing storage');
  eq(R.storageSet(null, 'k', 'v'), false, 'storageSet rejects missing storage');
  eq(R.storageRemove(good, 'k'), true, 'storageRemove reports success');
  eq(good.value, null, 'storageRemove removes the value');
  eq(R.storageRemove(throwing, 'k'), false, 'storageRemove catches removeItem failure');
  eq(R.storageRemove(function () { throw new Error('denied'); }, 'k'), false, 'storageRemove catches storage getter failure');
  eq(R.storageRemove(null, 'k'), false, 'storageRemove rejects missing storage');
  ok(/var lang = readStorage\(LS_LANG\);/.test(html), 'language storage read uses the guarded path');
  ok(!/localStorage\.(?:getItem|setItem)\(/.test(html), 'app has no unguarded localStorage getItem/setItem calls');
  ok(/var saved = saveSettingsFromForm\(\);\s*if \(!els\.dlg\.open && saved\)/.test(html), 'detected settings do not overwrite a storage failure');
  for (const lang of R.LANGS) {
    ok(R.t(lang, 'storageReadFailed') !== 'storageReadFailed', 'storageReadFailed text in ' + lang);
    ok(R.t(lang, 'storageSaveFailed') !== 'storageSaveFailed', 'storageSaveFailed text in ' + lang);
    ok(R.t(lang, 'historyCorruptBackedUp') !== 'historyCorruptBackedUp', 'historyCorruptBackedUp text in ' + lang);
    ok(R.t(lang, 'historyCorruptNoBackup') !== 'historyCorruptNoBackup', 'historyCorruptNoBackup text in ' + lang);
  }
}


{
  const broken = '[{"q":"important question","a":"important answer","ts":1';
  const overwritten = runPersistence({ 'rekai.history.v1': broken }, "state.history.push({q:'new',a:'new',ts:2}); saveHistory();");
  eq(overwritten.historyAfterLoad, [], 'corrupt history probe: truncated JSON initializes empty');
  eq(overwritten.backupAfterLoad, broken, 'corrupt history probe: truncated JSON is backed up before initialization');
  eq(overwritten.corruptHistoryFound, true, 'corrupt history probe: corruption is detected');
  eq(overwritten.corruptHistoryBackupFailed, false, 'corrupt history probe: backup write succeeds');
  eq(overwritten.values['rekai.history.v1'], JSON.stringify([{ q: 'new', a: 'new', ts: 2 }]), 'corrupt history probe: ordinary save can replace the damaged original');
  eq(overwritten.values[R.HISTORY_CORRUPT_BACKUP_KEY], broken, 'corrupt history regression: original bytes survive the later overwrite in the backup');

  const valid = JSON.stringify([{ q: 'q', a: 'a', ts: 1 }]);
  const clean = runPersistence({ 'rekai.history.v1': valid });
  eq(clean.historyAfterLoad, [{ q: 'q', a: 'a', ts: 1 }], 'stored history probe: valid history loads');
  eq(clean.corruptHistoryFound, false, 'stored history probe: valid history is not flagged corrupt');
  ok(!Object.prototype.hasOwnProperty.call(clean.values, R.HISTORY_CORRUPT_BACKUP_KEY), 'stored history probe: valid history creates no backup');

  const mixedRaw = JSON.stringify([{ q: 'valid', a: 'valid', ts: 1 }, null, { q: 42, a: 'bad', ts: 2 }]);
  const mixed = runPersistence({ 'rekai.history.v1': mixedRaw });
  eq(mixed.historyAfterLoad, [{ q: 'valid', a: 'valid', ts: 1 }], 'corrupt history probe: valid entries are kept from a mixed array');
  eq(mixed.backupAfterLoad, mixedRaw, 'corrupt history regression: mixed invalid array is backed up');
  eq(mixed.corruptHistoryFound, true, 'corrupt history probe: mixed invalid array is detected');

  const noBackup = runPersistence({ 'rekai.history.v1': broken }, '', { failKeys: { 'rekai.history.v1.corrupt-backup': true } });
  eq(noBackup.corruptHistoryBackupFailed, true, 'corrupt history probe: backup write failure is detected');
  eq(noBackup.values['rekai.history.v1'], broken, 'corrupt history regression: failed backup does not destroy the damaged original');

  const removed = runPersistence({ 'rekai.history.v1': broken, 'rekai.history.v1.corrupt-backup': broken }, "removeStorage(R.HISTORY_CORRUPT_BACKUP_KEY);");
  ok(!Object.prototype.hasOwnProperty.call(removed.values, R.HISTORY_CORRUPT_BACKUP_KEY), 'corrupt history privacy: explicit removal can delete the backup');
}
ok(/clearHistoryBtn\.addEventListener\('click', function \(\) \{[\s\S]{0,180}removeStorage\(R\.HISTORY_CORRUPT_BACKUP_KEY\)/.test(html), 'clear history wiring removes the corruption backup');
ok(/corruptHistoryFound/.test(html) && /historyCorruptBackedUp/.test(html) && /historyCorruptNoBackup/.test(html), 'startup wires corrupt-history visibility');

/* ---- corrupted settings are visible and are not silently overwritten ---- */
{
  const brokenSettings = '{"endpoint":"http://localhost:8080/v1","model":';
  const corrupted = runPersistence({ 'rekai.settings.v1': brokenSettings });
  eq(corrupted.corruptSettingsFound, true, 'corrupt settings probe: broken JSON is detected');
  eq(corrupted.state.settings, { preset: 'custom', endpoint: '', model: '', apiKey: '', confirmBeforeSend: true },
     'corrupt settings probe: startup falls back to a clean in-memory default');
  eq(corrupted.values['rekai.settings.v1'], brokenSettings,
     'corrupt settings probe: the original stored value is left intact');
  for (const malformed of [
    JSON.stringify([]),
    JSON.stringify({ endpoint: 'http://localhost:8080/v1', model: 42 }),
    JSON.stringify({ endpoint: 'http://localhost:8080/v1', model: 'm', confirmBeforeSend: 'false' })
  ]) {
    eq(runPersistence({ 'rekai.settings.v1': malformed }).corruptSettingsFound, true,
       'corrupt settings probe: malformed shape is detected ' + malformed);
  }
  const partial = runPersistence({ 'rekai.settings.v1': JSON.stringify({ endpoint: 'http://localhost:8080/v1', model: 42, apiKey: 'key' }) });
  eq(partial.state.settings.endpoint, 'http://localhost:8080/v1',
     'corrupt settings probe: valid sibling fields still survive partial corruption');
  eq(partial.state.settings.model, '', 'corrupt settings probe: the malformed field itself falls back');
  eq(runPersistence({ 'rekai.settings.v1': JSON.stringify({ endpoint: 'http://localhost:8080/v1', model: 'm' }) }).corruptSettingsFound,
     false, 'corrupt settings probe: valid settings with omitted optional fields are not corrupt');
  ok(/settingsCorrupt/.test(html), 'startup wires corrupt-settings visibility');
  for (const lang of R.LANGS) {
    ok(R.t(lang, 'settingsCorrupt') !== 'settingsCorrupt', 'settingsCorrupt text in ' + lang);
  }
}

/* ---- chat URL & headers ---- */
eq(R.buildChatUrl('http://localhost:8080/v1'), 'http://localhost:8080/v1/chat/completions', 'chat url appended');
eq(R.buildChatUrl('http://localhost:8080/v1/'), 'http://localhost:8080/v1/chat/completions', 'chat url with trailing slash');
eq(R.buildChatUrl('http://x/v1/chat/completions'), 'http://x/v1/chat/completions', 'chat url not doubled');
eq(R.buildChatUrl(''), '', 'chat url empty');
eq(R.buildHeaders(''), { 'Content-Type': 'application/json' }, 'headers without key');
eq(R.buildHeaders('  sk-abc '), { 'Content-Type': 'application/json', 'Authorization': 'Bearer sk-abc' }, 'headers with trimmed key');
eq(R.buildHeaders(null), { 'Content-Type': 'application/json' }, 'headers null key');
eq(R.buildHeaders(123), { 'Content-Type': 'application/json' }, 'headers numeric key treated as absent');
eq(R.buildHeaders({}), { 'Content-Type': 'application/json' }, 'headers object key treated as absent');

/* ---- request body ---- */
{
  const b = R.buildRequestBody({ model: 'm1', question: '  what is this? ', defaultQuestion: 'DQ' });
  eq(b.model, 'm1', 'body model');
  eq(b.messages, [{ role: 'user', content: 'what is this?' }], 'body text-only, question trimmed');
  eq(R.buildRequestBody({ model: '  m1  ', question: 'x' }).model, 'm1',
     'body model: surrounding whitespace is trimmed like validation expects');
}
{
  const img = 'data:image/jpeg;base64,AAAA';
  const b = R.buildRequestBody({ model: 'm1', question: '', defaultQuestion: 'DQ', imageDataUrl: img });
  eq(b.messages.length, 1, 'body with image: one message');
  eq(b.messages[0].content, [
    { type: 'text', text: 'DQ' },
    { type: 'image_url', image_url: { url: img } }
  ], 'body with image: default question + image part');
}
{
  const hist = [];
  for (let i = 0; i < 5; i++) hist.push({ q: 'q' + i, a: 'a' + i, ts: i });
  const b = R.buildRequestBody({ model: 'm', question: 'now', history: hist });
  eq(b.messages.length, 1 + R.HISTORY_CONTEXT_TURNS * 2, 'history context capped at N turns');
  eq(b.messages[0], { role: 'user', content: 'q2' }, 'history context starts at the right turn');
  eq(b.messages[b.messages.length - 1], { role: 'user', content: 'now' }, 'current question last');
}
{
  const b = R.buildRequestBody({ model: 'm', question: 'x', history: [{ q: 'only-q' }, null, { a: 'only-a' }] });
  eq(b.messages, [
    { role: 'user', content: 'only-q' },
    { role: 'assistant', content: 'only-a' },
    { role: 'user', content: 'x' }
  ], 'partial history entries handled');
}
eq(R.buildRequestBody({}).messages[0].content.length > 0, true, 'empty everything still yields a question');

/* ---- response parsing ---- */
eq(R.parseChatResponse({ choices: [{ message: { content: ' hello ' } }] }), { ok: true, text: 'hello' }, 'parse string content, trimmed');
eq(R.parseChatResponse({ choices: [{ message: { content: [{ type: 'text', text: 'a' }, { type: 'image_url', image_url: {} }, { type: 'text', text: 'b' }] } }] }),
   { ok: true, text: 'ab' }, 'parse array content joins text parts');
eq(R.parseChatResponse({ error: { message: 'bad key' } }), { ok: false, error: 'api-error', message: 'bad key' }, 'parse api error object');
eq(R.parseChatResponse({ error: 'oops' }), { ok: false, error: 'api-error', message: 'oops' }, 'parse api error string');
eq(R.parseChatResponse(null), { ok: false, error: 'bad-response' }, 'parse null');
eq(R.parseChatResponse('str'), { ok: false, error: 'bad-response' }, 'parse non-object');
eq(R.parseChatResponse({}), { ok: false, error: 'bad-response' }, 'parse missing choices');
eq(R.parseChatResponse({ choices: [] }), { ok: false, error: 'bad-response' }, 'parse empty choices');
eq(R.parseChatResponse({ choices: [{ message: { content: '   ' } }] }), { ok: false, error: 'empty-answer' }, 'parse whitespace-only answer');
eq(R.parseChatResponse({ choices: [{ message: {} }] }), { ok: false, error: 'empty-answer' }, 'parse missing content');

/* ---- raw response text cap: bound input before JSON.parse ---- */
eq(R.MAX_RESPONSE_TEXT_LENGTH, 5 * 1024 * 1024, 'response cap: limit value matches the history file ceiling');
ok(typeof R.responseTextAcceptable === 'function', 'response cap: predicate exists');
if (typeof R.responseTextAcceptable === 'function') {
  ok(R.responseTextAcceptable('x'.repeat(R.MAX_RESPONSE_TEXT_LENGTH)), 'response cap: exactly at the limit is acceptable');
  ok(!R.responseTextAcceptable('x'.repeat(R.MAX_RESPONSE_TEXT_LENGTH + 1)), 'response cap: one over the limit is rejected');
  ok(!R.responseTextAcceptable(null), 'response cap: null is rejected');
  ok(!R.responseTextAcceptable({}), 'response cap: non-string is rejected');
  ok(R.responseTextAcceptable('{"choices":[]}'), 'response cap: ordinary short response text is acceptable');
}
{
  const sendStart = html.indexOf('function send(req)');
  const sendEnd = html.indexOf('/* ---------- history UI', sendStart);
  const sendSource = sendStart >= 0 ? html.slice(sendStart, sendEnd) : '';
  const streamingAt = sendSource.indexOf('readResponseTextWithLimit(res)');
  const acceptableAt = sendSource.indexOf('responseTextAcceptable(txt)');
  const parseAt = sendSource.indexOf('JSON.parse(txt)');
  ok(acceptableAt >= 0 && parseAt >= 0 && acceptableAt < parseAt,
     'send wiring: response text cap is checked before JSON.parse');
  ok(streamingAt >= 0 && acceptableAt >= 0 && streamingAt < acceptableAt,
     'send wiring: response body is read through the streaming cap');
}
{
  const probeStart = html.indexOf('function probeCandidate');
  const probeEnd = html.indexOf('function runDetection', probeStart);
  const probeSource = probeStart >= 0 ? html.slice(probeStart, probeEnd) : '';
  const streamingAt = probeSource.indexOf('readResponseTextWithLimit(res)');
  const acceptableAt = probeSource.indexOf('responseTextAcceptable(txt)');
  const parseAt = probeSource.indexOf('JSON.parse(txt)');
  ok(acceptableAt >= 0 && parseAt >= 0 && acceptableAt < parseAt,
     'detect probe wiring: response text cap is checked before JSON.parse');
  ok(streamingAt >= 0 && acceptableAt >= 0 && streamingAt < acceptableAt,
     'detect probe wiring: response body is read through the streaming cap');
}

ok(typeof R.readResponseTextWithLimit === 'function', 'stream response cap: reader helper exists');
if (typeof R.readResponseTextWithLimit === 'function' && typeof ReadableStream === 'function' && typeof Response === 'function' && typeof TextEncoder === 'function') {
  const textEncoder = new TextEncoder();
  function responseFromChunks(chunks, hooks, headers) {
    let index = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (hooks) hooks.pulls = (hooks.pulls || 0) + 1;
        if (index < chunks.length) controller.enqueue(chunks[index++]);
        else controller.close();
      },
      cancel() { if (hooks) hooks.cancels = (hooks.cancels || 0) + 1; }
    });
    return new Response(stream, { headers: headers || {} });
  }
  pending.push(R.readResponseTextWithLimit(responseFromChunks([
    textEncoder.encode('ab'), textEncoder.encode('cd')
  ]), 4).then(function (txt) {
    eq(txt, 'abcd', 'stream response cap: exactly at the limit keeps the full text');
  }, function (err) {
    ok(false, 'stream response cap: exact-limit read resolves (' + (err && err.message) + ')');
  }));
  const multibyte = textEncoder.encode('あい');
  pending.push(R.readResponseTextWithLimit(responseFromChunks([
    multibyte.slice(0, 1), multibyte.slice(1, 4), multibyte.slice(4)
  ]), 2).then(function (txt) {
    eq(txt, 'あい', 'stream response cap: split multibyte text is decoded without loss');
  }, function (err) {
    ok(false, 'stream response cap: split multibyte read resolves (' + (err && err.message) + ')');
  }));
  {
    const exactBytes = new Uint8Array(R.MAX_RESPONSE_TEXT_LENGTH).fill(120);
    pending.push(R.readResponseTextWithLimit(responseFromChunks([exactBytes])).then(function (txt) {
      eq(txt && txt.length, R.MAX_RESPONSE_TEXT_LENGTH, 'stream response cap: default exact limit is accepted');
    }, function (err) {
      ok(false, 'stream response cap: default exact-limit read resolves (' + (err && err.message) + ')');
    }));
  }
  {
    const hooks = { pulls: 0, cancels: 0 };
    const chunks = ['ab', 'cd', 'ef', 'gh', 'ij'].map(function (s) { return textEncoder.encode(s); });
    const res = responseFromChunks(chunks, hooks);
    ok(res.headers.get('content-length') === null, 'stream response cap: missing content-length fixture has no length header');
    pending.push(R.readResponseTextWithLimit(res, 3).then(function (txt) {
      eq(txt, null, 'stream response cap: one over the limit returns null');
      eq(hooks.cancels, 1, 'stream response cap: over-limit read cancels the body stream');
      ok(hooks.pulls < chunks.length + 1, 'stream response cap: over-limit read stops before the final chunks');
    }, function (err) {
      ok(false, 'stream response cap: over-limit read resolves (' + (err && err.message) + ')');
    }));
  }
  pending.push(R.readResponseTextWithLimit(responseFromChunks([
    textEncoder.encode('ab'), textEncoder.encode('cd')
  ], null, { 'content-length': '999999' }), 4).then(function (txt) {
    eq(txt, 'abcd', 'stream response cap: a lying content-length does not decide acceptance');
  }, function (err) {
    ok(false, 'stream response cap: lying-length read resolves (' + (err && err.message) + ')');
  }));
  pending.push(R.readResponseTextWithLimit({
    text: function () { return Promise.resolve('abcd'); }
  }, 4).then(function (txt) {
    eq(txt, 'abcd', 'stream response cap: no-stream fallback keeps exact-limit text');
  }, function (err) {
    ok(false, 'stream response cap: no-stream exact fallback resolves (' + (err && err.message) + ')');
  }));
  pending.push(R.readResponseTextWithLimit({
    text: function () { return Promise.resolve('abcd'); }
  }, 3).then(function (txt) {
    eq(txt, null, 'stream response cap: no-stream fallback rejects over-limit text');
  }, function (err) {
    ok(false, 'stream response cap: no-stream over-limit fallback resolves (' + (err && err.message) + ')');
  }));
  ok(/value\.subarray\(offset, Math\.min\(offset \+ step, value\.byteLength\)\)/.test(html),
     'stream response cap: large stream chunks are decoded in bounded slices');
}

/* ---- HTTP error classification ---- */
eq(R.classifyHttpError(0), 'network', 'classify 0');
eq(R.classifyHttpError(400), 'bad-request', 'classify 400');
eq(R.classifyHttpError(401), 'auth', 'classify 401');
eq(R.classifyHttpError(403), 'auth', 'classify 403');
eq(R.classifyHttpError(404), 'not-found', 'classify 404');
eq(R.classifyHttpError(408), 'timeout', 'classify 408');
eq(R.classifyHttpError(429), 'rate-limit', 'classify 429');
eq(R.classifyHttpError(500), 'server', 'classify 500');
eq(R.classifyHttpError(503), 'server', 'classify 503');
eq(R.classifyHttpError(418), 'unknown-http', 'classify 418');

/* ---- HTTP error bodies: endpoint-provided reasons must survive ---- */
ok(typeof R.httpErrorInfo === 'function', 'http error info: helper exists');
if (typeof R.httpErrorInfo === 'function') {
  eq(R.httpErrorInfo(404, { error: "model 'missing' not found" }),
     { code: 'api-error', detail: "model 'missing' not found" },
     'http error info: string error body keeps the endpoint reason');
  eq(R.httpErrorInfo(401, { error: { message: 'bad key' } }),
     { code: 'api-error', detail: 'bad key' },
     'http error info: object error body keeps the endpoint reason');
  eq(R.httpErrorInfo(503, { error: {} }),
     { code: 'api-error', detail: 'HTTP 503' },
     'http error info: empty error object falls back to the status');
  eq(R.httpErrorInfo(404, null),
     { code: 'not-found', detail: 'HTTP 404' },
     'http error info: non-JSON error keeps the classified status');
  ok(/R\.httpErrorInfo\(res\.status, json\)/.test(html), 'http error wiring: send uses the shared parser');
}

/* ---- auto-detection: loopback-only candidates, in order ---- */
eq(R.isLoopbackEndpoint('http://localhost:8080/v1'), true, 'loopback: localhost');
eq(R.isLoopbackEndpoint('http://127.0.0.1:11434/v1'), true, 'loopback: 127.0.0.1');
eq(R.isLoopbackEndpoint('http://127.0.0.2:11434/v1'), true, 'loopback: 127.0.0.2 is inside 127/8');
eq(R.isLoopbackEndpoint('http://127.255.0.1:11434/v1'), true, 'loopback: high 127/8 address');
eq(R.isLoopbackEndpoint('http://[::1]:1234/v1'), true, 'loopback: [::1]');
eq(R.isLoopbackEndpoint('http://localhost.:8080/v1'), true, 'loopback: localhost FQDN form');
eq(R.isLoopbackEndpoint('http://foo.localhost:8080/v1'), true, 'loopback: *.localhost');
eq(R.isLoopbackEndpoint('http://foo.localhost.:8080/v1'), true, 'loopback: *.localhost FQDN form');
eq(R.isLoopbackEndpoint('https://api.openai.com/v1'), false, 'not loopback: openai');
eq(R.isLoopbackEndpoint('http://192.168.1.10:11434/v1'), false, 'not loopback: LAN address is not probed');
eq(R.isLoopbackEndpoint('http://128.0.0.1:11434/v1'), false, 'not loopback: outside 127/8');
eq(R.isLoopbackEndpoint('http://127.0.0.2.evil.example/v1'), false, 'not loopback: numeric-prefix lookalike host');
eq(R.isLoopbackEndpoint('http://localhost.evil.example/v1'), false, 'not loopback: lookalike host');
eq(R.isLoopbackEndpoint(''), false, 'not loopback: empty');
eq(R.isLoopbackEndpoint('not a url'), false, 'not loopback: garbage');
eq(R.isLoopbackEndpoint(null), false, 'not loopback: null');
{
  const cands = R.detectCandidates();
  eq(cands.map(p => p.id), ['pasture', 'ollama', 'lmstudio'], 'detect candidates: local presets in order');
  for (const p of cands) ok(R.isLoopbackEndpoint(p.endpoint), 'detect candidate is loopback: ' + p.id);
  ok(cands.every(p => p.id !== 'openai' && p.id !== 'custom'), 'detect candidates exclude openai/custom');
}
ok(R.DETECT_TIMEOUT_MS > 0 && R.DETECT_TIMEOUT_MS <= 10000, 'detect timeout is short');

/* ---- auto-detection: /models URL, response parsing, model picking ---- */
eq(R.buildModelsUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1/models', 'models url appended');
eq(R.buildModelsUrl('http://localhost:11434/v1/'), 'http://localhost:11434/v1/models', 'models url with trailing slash');
eq(R.buildModelsUrl('http://x/v1/models'), 'http://x/v1/models', 'models url not doubled');
eq(R.buildModelsUrl(''), '', 'models url empty');
eq(R.parseModelsResponse({ data: [{ id: 'a' }, { id: 'b' }] }), { ok: true, models: ['a', 'b'] }, 'parse models list');
eq(R.parseModelsResponse({ data: [{ id: 'a' }, { name: 'no-id' }, null, { id: '' }, { id: 7 }] }),
   { ok: true, models: ['a'] }, 'parse models drops entries without a string id');
eq(R.parseModelsResponse({ data: [] }), { ok: true, models: [] }, 'parse models empty list is ok');
eq(R.parseModelsResponse({ choices: [] }), { ok: false, models: [] }, 'parse models rejects chat-shaped body');
eq(R.MAX_MODELS, 1000, 'models cap: count limit value');
eq(R.MAX_MODEL_ID_LENGTH, 1024, 'models cap: id length limit value');
{
  const many = [];
  for (let i = 0; i < R.MAX_MODELS + 25; i++) many.push({ id: 'm' + i });
  const parsed = R.parseModelsResponse({ data: many });
  eq(parsed.models.length, R.MAX_MODELS, 'models cap: response count is capped');
  eq(parsed.models[0], 'm0', 'models cap: first valid model is kept');
  eq(parsed.models[parsed.models.length - 1], 'm' + (R.MAX_MODELS - 1), 'models cap: valid models are cut off at the cap');
}
{
  const atLimit = 'y'.repeat(R.MAX_MODEL_ID_LENGTH);
  const overLimit = 'x'.repeat(R.MAX_MODEL_ID_LENGTH + 1);
  eq(R.parseModelsResponse({ data: [{ id: overLimit }, { id: atLimit }] }),
     { ok: true, models: [atLimit] }, 'models cap: overlong id is dropped and limit-length id is kept');
}
{
  const mixed = [{ id: '' }, { id: 7 }, null, { name: 'no-id' }];
  for (let i = 0; i < R.MAX_MODELS + 5; i++) mixed.push({ id: 'valid' + i });
  const parsed = R.parseModelsResponse({ data: mixed });
  eq(parsed.models.length, R.MAX_MODELS, 'models cap: invalid entries do not consume the count cap');
  eq(parsed.models[0], 'valid0', 'models cap: count cap applies after the existing id filter');
}
{
  const probeStart = html.indexOf('function probeCandidate');
  const probeEnd = html.indexOf('function runDetection', probeStart);
  const probeSource = probeStart >= 0 ? html.slice(probeStart, probeEnd) : '';
  ok(/redirect:\s*'error'/.test(probeSource),
     'detect probe wiring: redirects are rejected so loopback-only probing cannot leave the device');
}
eq(R.parseModelsResponse(null), { ok: false, models: [] }, 'parse models null');
eq(R.parseModelsResponse('str'), { ok: false, models: [] }, 'parse models non-object');

eq(R.looksVisionCapable('llama3.2-vision'), true, 'vision hint: llama3.2-vision');
eq(R.looksVisionCapable('llava:7b'), true, 'vision hint: llava');
eq(R.looksVisionCapable('qwen2.5-vl-7b'), true, 'vision hint: qwen vl');
eq(R.looksVisionCapable('moondream'), true, 'vision hint: moondream');
eq(R.looksVisionCapable('llama3.1:8b'), false, 'vision hint: text model not flagged');
eq(R.looksVisionCapable(''), false, 'vision hint: empty');
eq(R.looksVisionCapable(null), false, 'vision hint: null');

eq(R.pickModel(['a', 'llama3.2-vision'], 'llama3.2-vision'), 'llama3.2-vision', 'pick: preferred present wins');
eq(R.pickModel(['text-only', 'llava:7b'], 'not-installed'), 'llava:7b', 'pick: vision-looking model');
eq(R.pickModel(['only-one'], ''), 'only-one', 'pick: single model');
eq(R.pickModel(['m1', 'm2'], ''), 'm1', 'pick: falls back to first reported');
eq(R.pickModel([], 'x'), null, 'pick: empty list -> null');
eq(R.pickModel(null, 'x'), null, 'pick: null list -> null');
eq(R.pickModel([42, 'real'], ''), 'real', 'pick: non-string entries ignored');

/* ---- images ---- */
ok(R.isImageDataUrl('data:image/png;base64,AAAA'), 'isImageDataUrl png');
ok(R.isImageDataUrl('data:image/jpeg;base64,/9j/'), 'isImageDataUrl jpeg');
ok(!R.isImageDataUrl('data:text/html;base64,AAAA'), 'isImageDataUrl rejects html');
ok(!R.isImageDataUrl('https://x/y.png'), 'isImageDataUrl rejects url');
eq(R.dataUrlBytes('data:image/png;base64,AAAA'), 3, 'dataUrlBytes 4 chars');
eq(R.dataUrlBytes('data:image/png;base64,AA=='), 1, 'dataUrlBytes pad 2');
eq(R.dataUrlBytes('data:image/png;base64,AAA='), 2, 'dataUrlBytes pad 1');
eq(R.dataUrlBytes('not-a-data-url'), -1, 'dataUrlBytes invalid');
eq(R.downscaleDims(4000, 3000, 1280), { width: 1280, height: 960 }, 'downscale landscape');
eq(R.downscaleDims(3000, 4000, 1280), { width: 960, height: 1280 }, 'downscale portrait');
eq(R.downscaleDims(800, 600, 1280), { width: 800, height: 600 }, 'no upscale');
eq(R.downscaleDims(0, 600, 1280), null, 'downscale zero width');
eq(R.downscaleDims(800, 600, 0), null, 'downscale zero edge');

/* ---- region crop: selection (display px) -> source px ---- */
ok(R.MAX_SOURCE_EDGE > R.MAX_IMAGE_EDGE, 'source keeps more pixels than what is sent');
{
  const full = { x: 0, y: 0, w: 2560, h: 1440 };
  eq(R.selectionToSource({ x0: 0, y0: 0, x1: 640, y1: 360 }, 640, 360, full), { x: 0, y: 0, w: 2560, h: 1440 }, 'crop: whole preview -> whole source');
  eq(R.selectionToSource({ x0: 100, y0: 50, x1: 300, y1: 162.5 }, 640, 360, full), { x: 400, y: 200, w: 800, h: 450 }, 'crop: scaled to source px');
  eq(R.selectionToSource({ x0: 300, y0: 162.5, x1: 100, y1: 50 }, 640, 360, full), { x: 400, y: 200, w: 800, h: 450 }, 'crop: any drag direction');
  eq(R.selectionToSource({ x0: -50, y0: -50, x1: 9999, y1: 9999 }, 640, 360, full), full, 'crop: clamped to the image');
  eq(R.selectionToSource({ x0: 10, y0: 10, x1: 15, y1: 200 }, 640, 360, full), null, 'crop: too narrow -> null');
  eq(R.selectionToSource({ x0: 10, y0: 10, x1: 10, y1: 10 }, 640, 360, full), null, 'crop: click without drag -> null');
  const view = { x: 400, y: 200, w: 800, h: 450 };
  eq(R.selectionToSource({ x0: 0, y0: 0, x1: 400, y1: 225 }, 800, 450, view), { x: 400, y: 200, w: 400, h: 225 }, 'crop: nested crop is relative to the current view');
  eq(R.selectionToSource({ x0: 0, y0: 0, x1: 800, y1: 450 }, 800, 450, view), view, 'crop: nested crop never exceeds the view');
  eq(R.selectionToSource(null, 640, 360, full), null, 'crop: null selection');
  eq(R.selectionToSource({ x0: 0, y0: 0, x1: 100, y1: 100 }, 0, 360, full), null, 'crop: zero display size');
  eq(R.selectionToSource({ x0: 0, y0: 0, x1: 100, y1: 100 }, 640, 360, null), null, 'crop: no view');
  eq(R.selectionToSource({ x0: NaN, y0: 0, x1: 100, y1: 100 }, 640, 360, full), null, 'crop: NaN rejected');
  // Sending only the region keeps its resolution: 800x450 of a 2560x1440 screen
  // is sent 1:1 instead of at half scale inside a 1280x720 full-screen image.
  eq(R.downscaleDims(800, 450, R.MAX_IMAGE_EDGE), { width: 800, height: 450 }, 'crop: region sent at native resolution');
  eq(R.downscaleDims(2560, 1440, R.MAX_IMAGE_EDGE), { width: 1280, height: 720 }, 'crop: full screen is halved');
}

/* ---- history ---- */
{
  const e = R.makeEntry('q', 'a', 123);
  eq(e, { q: 'q', a: 'a', ts: 123 }, 'makeEntry');
  eq(typeof R.makeEntry(null, undefined).ts, 'number', 'makeEntry defaults ts');
  eq(R.makeEntry(null, undefined).q, '', 'makeEntry null q -> empty string');
  const many = [];
  for (let i = 0; i < 80; i++) many.push({ q: 'q' + i, a: 'a' + i, ts: i });
  const trimmed = R.trimHistory(many);
  eq(trimmed.length, R.MAX_HISTORY, 'trimHistory caps at MAX_HISTORY');
  eq(trimmed[0].q, 'q30', 'trimHistory keeps the newest');
  eq(R.trimHistory('nope'), [], 'trimHistory non-array');
  eq(R.sanitizeHistory([{ q: 'a', a: 'b', ts: 1 }, { q: 5, a: 'b' }, null, { q: 'c', a: 'd' }]),
     [{ q: 'a', a: 'b', ts: 1 }, { q: 'c', a: 'd', ts: 0 }], 'sanitizeHistory drops invalid entries');
  eq(R.sanitizeHistory([{ q: 'inf', a: 'b', ts: Infinity }, { q: 'ninf', a: 'b', ts: -Infinity }, { q: 'nan', a: 'b', ts: NaN }]),
     [{ q: 'inf', a: 'b', ts: 0 }, { q: 'ninf', a: 'b', ts: 0 }, { q: 'nan', a: 'b', ts: 0 }], 'sanitizeHistory normalizes non-finite ts');
  eq(R.sanitizeHistory({}), [], 'sanitizeHistory non-array');
  eq(R.parseStoredHistory(null), { ok: true, error: null, entries: [] }, 'stored history parse: missing value is empty, not corrupt');
  eq(R.parseStoredHistory('[]'), { ok: true, error: null, entries: [] }, 'stored history parse: empty array');
  const storedValid = JSON.stringify([{ q: 'q', a: 'a', ts: 1 }]);
  eq(R.parseStoredHistory(storedValid), { ok: true, error: null, entries: [{ q: 'q', a: 'a', ts: 1 }] }, 'stored history parse: valid entries');
  const truncated = R.parseStoredHistory('[{"q":"important"');
  eq(truncated, { ok: false, error: 'not-json', entries: [] }, 'stored history parse: truncated JSON');
  eq(R.parseStoredHistory('{}'), { ok: false, error: 'wrong-format', entries: [] }, 'stored history parse: wrong root type');
  eq(R.parseStoredHistory(JSON.stringify([{ q: 'valid', a: 'valid', ts: 1 }, null, { q: 42, a: 'bad', ts: 2 }])),
     { ok: false, error: 'invalid-entries', entries: [{ q: 'valid', a: 'valid', ts: 1 }] }, 'stored history parse: invalid entries are corruption but valid entries survive');
  eq(R.MAX_HISTORY_TEXT_LENGTH, 10000, 'history text cap: constant');
  const cap = 10000;
  const longQ = 'q'.repeat(cap + 1);
  const longA = 'a'.repeat(cap + 1);
  const capped = R.sanitizeHistory([{ q: longQ, a: longA, ts: 7 }]);
  ok(capped.length === 1 && capped[0].ts === 7 &&
     capped[0].q === 'q'.repeat(cap) && capped[0].a === 'a'.repeat(cap),
     'sanitizeHistory caps overlong q/a without dropping the entry');
  const exactQ = 'q'.repeat(cap);
  const exactA = 'a'.repeat(cap);
  eq(R.makeEntry(longQ, longA, 6),
     { q: 'q'.repeat(cap), a: 'a'.repeat(cap), ts: 6 }, 'makeEntry caps overlong q/a');
  eq(R.makeEntry(exactQ, exactA, 7),
     { q: exactQ, a: exactA, ts: 7 }, 'makeEntry exact-length q/a unchanged');
  eq(R.makeEntry('通常の質問', '通常の回答', 8),
     { q: '通常の質問', a: '通常の回答', ts: 8 }, 'makeEntry normal-length q/a unchanged');
  eq(R.sanitizeHistory([{ q: exactQ, a: exactA, ts: 8 }]),
     [{ q: exactQ, a: exactA, ts: 8 }], 'history text cap: exact-length q/a unchanged');
  const parsedLong = R.parseHistoryFile(JSON.stringify({
    format: 'rekai-history', version: 1,
    entries: [{ q: longQ, a: longA, ts: 9 }]
  }));
  ok(parsedLong.ok && parsedLong.entries.length === 1 && parsedLong.entries[0].ts === 9 &&
     parsedLong.entries[0].q === 'q'.repeat(cap) && parsedLong.entries[0].a === 'a'.repeat(cap),
     'parseHistoryFile caps overlong q/a without dropping the entry');
  const normal = [{ q: '通常の質問', a: '通常の回答', ts: 42 }];
  eq(R.parseHistoryFile(R.exportHistory(normal)).entries, normal, 'history text cap: normal entries round-trip unchanged');
  /* surrogate-pair guard: a cut that would leave a lone high surrogate at
     the cap drops it (result is cap-1); a pair that completes exactly at
     the cap is kept whole. */
  const emoji = '😀'; // \uD83D\uDE00: 2 code units
  eq(emoji.length, 2, 'test emoji is a surrogate pair');
  const splitQ = 'q'.repeat(cap - 1) + emoji; // cap+1 units: pair straddles the cut
  const wholeQ = 'q'.repeat(cap - 2) + emoji; // exactly cap units: pair completes
  eq(R.truncateText(splitQ, cap), 'q'.repeat(cap - 1), 'truncateText drops lone high surrogate at the cap');
  eq(R.truncateText(wholeQ, cap), wholeQ, 'truncateText keeps a pair completing exactly at the cap');
  eq(R.makeEntry(splitQ, splitQ, 6),
     { q: 'q'.repeat(cap - 1), a: 'q'.repeat(cap - 1), ts: 6 }, 'makeEntry: no lone surrogate at the cap');
  eq(R.makeEntry(wholeQ, wholeQ, 7),
     { q: wholeQ, a: wholeQ, ts: 7 }, 'makeEntry: exact-cap surrogate pair unchanged');
  eq(R.sanitizeHistory([{ q: splitQ, a: 'a', ts: 8 }]),
     [{ q: 'q'.repeat(cap - 1), a: 'a', ts: 8 }], 'sanitizeHistory: no lone surrogate at the cap');
  eq(R.parseStoredHistory(JSON.stringify([{ q: splitQ, a: 'a', ts: 9 }])).entries,
     [{ q: 'q'.repeat(cap - 1), a: 'a', ts: 9 }], 'stored history parse: no lone surrogate at the cap');
  const parsedSplit = R.parseHistoryFile(JSON.stringify({
    format: 'rekai-history', version: 1,
    entries: [{ q: splitQ, a: wholeQ, ts: 10 }]
  }));
  eq(parsedSplit.entries, [{ q: 'q'.repeat(cap - 1), a: wholeQ, ts: 10 }],
     'parseHistoryFile: split pair dropped, exact-cap pair kept');
}

/* ---- i18n completeness ---- */
{
  const enKeys = Object.keys(R.STRINGS.en).sort();
  for (const lang of R.LANGS) {
    eq(Object.keys(R.STRINGS[lang]).sort(), enKeys, 'strings complete for ' + lang);
    ok(typeof R.SPEECH_LANG[lang] === 'string' && R.SPEECH_LANG[lang].length >= 5, 'speech lang for ' + lang);
    ok(R.t(lang, 'defaultQuestion').length > 0, 'default question in ' + lang);
  }
  eq(R.t('xx', 'ask'), R.STRINGS.en.ask, 't falls back to en for unknown lang');
  eq(R.t('ja', 'no-such-key'), 'no-such-key', 't returns key when missing');
  for (const code of ['network', 'auth', 'not-found', 'rate-limit', 'server', 'bad-request', 'timeout', 'bad-response', 'empty-answer', 'api-error', 'unknown-http']) {
    const key = R.errorKey(code);
    for (const lang of R.LANGS) ok(R.t(lang, key).length > 0 && R.t(lang, key) !== key, 'error text for ' + code + ' in ' + lang);
  }
}

/* ---- static safety / privacy invariants over the whole file ---- */
{
  // No innerHTML anywhere: untrusted answers must go through textContent.
  ok(!/\.innerHTML\s*=/.test(html), 'no innerHTML assignment in index.html');
  ok(!/document\.write/.test(html), 'no document.write');
  // Every absolute URL in the file must be a user-endpoint preset (localhost or OpenAI).
  const urls = html.match(/https?:\/\/[A-Za-z0-9.\-]+/g) || [];
  const allowed = ['http://localhost', 'https://api.openai.com'];
  for (const u of urls) ok(allowed.indexOf(u) >= 0, 'URL allowlist: ' + u);
  // No analytics / telemetry endpoints by name.
  ok(!/google-analytics|gtag\(|mixpanel|segment\.com|plausible\.io|analytics\./i.test(html), 'no telemetry/analytics code');
  // History persists text only: the entry builder must not accept an image field.
  ok(!/image/i.test(JSON.stringify(R.makeEntry('q', 'a', 0))), 'history entry has no image');
}

/* ---- share intake: core helpers ---- */
eq(R.SHARE_INBOX_CACHE, 'rekai-share-inbox', 'share inbox cache name');
ok(R.SHARE_IMAGE_KEY.length > 0 && R.SHARE_META_KEY.length > 0 && R.SHARE_IMAGE_KEY !== R.SHARE_META_KEY, 'share inbox keys distinct');
eq(R.SHARE_ACTION_SUFFIX, '/share-target', 'share action suffix');
eq(R.parseSharedLaunch('?shared=1'), true, 'shared launch: flag present');
eq(R.parseSharedLaunch('?x=2&shared=1'), true, 'shared launch: flag among others');
eq(R.parseSharedLaunch('?shared=0'), false, 'shared launch: 0 is not a launch');
eq(R.parseSharedLaunch('?shared=10'), false, 'shared launch: 10 is not a launch');
eq(R.parseSharedLaunch(''), false, 'shared launch: empty');
eq(R.parseSharedLaunch(null), false, 'shared launch: null');
eq(R.parseSharedLaunch(undefined), false, 'shared launch: undefined');
eq(R.sharedQuestionText({ title: 'T', text: 'body', url: 'https://example.com/a' }), 'T\nbody\nhttps://example.com/a', 'shared text joins title/text/url');
eq(R.sharedQuestionText({ text: '  padded  ' }), 'padded', 'shared text trims');
eq(R.sharedQuestionText({ title: 42, text: 'ok', url: null }), 'ok', 'shared text drops non-strings');
eq(R.sharedQuestionText({}), '', 'shared text empty meta');
eq(R.sharedQuestionText(null), '', 'shared text null meta');
eq(R.sharedQuestionText('str'), '', 'shared text non-object');
{
  const long = R.sharedQuestionText({ text: 'x'.repeat(5000) });
  eq(long.length, R.SHARE_QUESTION_MAX, 'shared text capped at max length');
  const smax = R.SHARE_QUESTION_MAX;
  eq(R.sharedQuestionText({ text: 'x'.repeat(smax - 1) + '😀' }), 'x'.repeat(smax - 1),
     'shared text: no lone surrogate at the cap');
  const wholeShare = 'x'.repeat(smax - 2) + '😀';
  eq(R.sharedQuestionText({ text: wholeShare }), wholeShare,
     'shared text: exact-cap surrogate pair unchanged');
}

/* ---- share intake: PWA manifest ---- */
{
  const manifestPath = path.join(__dirname, '..', 'manifest.webmanifest');
  ok(fs.existsSync(manifestPath), 'manifest.webmanifest exists');
  let man = null;
  try { man = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { /* asserted below */ }
  ok(man && typeof man === 'object', 'manifest parses as JSON');
  if (man) {
    ok(typeof man.name === 'string' && man.name.length > 0, 'manifest has a name');
    eq(man.start_url, './index.html', 'manifest start_url is the app page');
    eq(man.display, 'standalone', 'manifest display standalone');
    const sizes = (man.icons || []).map(i => i.sizes);
    ok(sizes.indexOf('192x192') >= 0 && sizes.indexOf('512x512') >= 0, 'manifest icons cover 192 and 512');
    ok((man.icons || []).some(i => i.purpose === 'maskable'), 'manifest has a maskable icon');
    for (const ic of man.icons || []) {
      ok(fs.existsSync(path.join(__dirname, '..', ic.src)), 'manifest icon file exists: ' + ic.src);
    }
    const st = man.share_target || {};
    eq(st.method, 'POST', 'share_target method is POST (required for files)');
    eq(st.enctype, 'multipart/form-data', 'share_target enctype is multipart');
    ok(typeof st.action === 'string' && st.action.slice(-R.SHARE_ACTION_SUFFIX.length) === R.SHARE_ACTION_SUFFIX,
       'share_target action matches the core suffix');
    const files = (st.params && st.params.files) || [];
    eq(files.length, 1, 'share_target takes exactly one file param');
    if (files.length === 1) {
      eq(files[0].name, 'image', 'share_target file param is named image');
      ok((files[0].accept || []).every(a => typeof a === 'string' && a.indexOf('image/') === 0),
         'share_target accepts images only');
    }
    ok(!/https?:\/\//.test(JSON.stringify(man)), 'manifest contains no absolute URLs');
  }
}

/* ---- pre-send confirmation summary ---- */
{
  eq(R.confirmEnabled(undefined), true, 'confirm: on when settings missing');
  eq(R.confirmEnabled({}), true, 'confirm: on by default (old saved settings)');
  eq(R.confirmEnabled({ confirmBeforeSend: true }), true, 'confirm: on when enabled');
  eq(R.confirmEnabled({ confirmBeforeSend: false }), false, 'confirm: off only when explicitly disabled');
  eq(R.formatBytes(512), '512 B', 'formatBytes: bytes');
  eq(R.formatBytes(2048), '2.0 KB', 'formatBytes: KB');
  eq(R.formatBytes(3 * 1048576), '3.0 MB', 'formatBytes: MB');
  eq(R.formatBytes(-1), '', 'formatBytes: invalid');
  const img = 'data:image/jpeg;base64,' + 'A'.repeat(400);
  const hist = [R.makeEntry('q1', 'a1', 1), R.makeEntry('q2', 'a2', 2)];
  const body = R.buildRequestBody({ model: 'm1', question: 'What?', defaultQuestion: 'D', imageDataUrl: img, history: hist });
  const d = R.describeOutgoing({ endpoint: 'http://localhost:11434/v1', apiKey: '', body: body });
  eq(d.url, R.buildChatUrl('http://localhost:11434/v1'), 'describe: url is the chat URL that is posted to');
  eq(d.host, 'localhost:11434', 'describe: host');
  eq(d.local, true, 'describe: loopback is local');
  eq(d.insecure, false, 'describe: local http is not flagged');
  const d127 = R.describeOutgoing({ endpoint: 'http://127.0.0.2:11434/v1', apiKey: '', body: body });
  eq(d127.local, true, 'describe: 127/8 endpoint is local');
  eq(d127.insecure, false, 'describe: 127/8 local http is not flagged');
  eq(d.model, 'm1', 'describe: model from body');
  eq(d.question, 'What?', 'describe: question from body');
  eq(d.hasImage, true, 'describe: image detected in body');
  eq(d.imageBytes, R.dataUrlBytes(img), 'describe: image size from body');
  eq(d.historyTurns, 2, 'describe: history turns counted from body');
  eq(d.sendsKey, false, 'describe: no key');
  const body2 = R.buildRequestBody({ model: 'm2', question: '', defaultQuestion: 'Describe', imageDataUrl: null, history: [] });
  const d2 = R.describeOutgoing({ endpoint: 'http://192.168.1.5:8080/v1', apiKey: ' sk-x ', body: body2 });
  eq(d2.local, false, 'describe: LAN host is not local');
  eq(d2.insecure, true, 'describe: non-local http flagged');
  eq(d2.hasImage, false, 'describe: no image');
  eq(d2.imageBytes, 0, 'describe: no image bytes');
  eq(d2.question, 'Describe', 'describe: default question is what is sent');
  eq(d2.historyTurns, 0, 'describe: no history');
  eq(d2.sendsKey, true, 'describe: key sent');
  const d3 = R.describeOutgoing({ endpoint: 'https://api.openai.com/v1', apiKey: 'k', body: body2 });
  eq(d3.local === false && d3.insecure === false, true, 'describe: https remote is not flagged insecure');
  const d4 = R.describeOutgoing({});
  eq(typeof d4.url === 'string' && d4.hasImage === false && d4.historyTurns === 0, true, 'describe: tolerates empty input');
  ok(/id="confirmDlg"/.test(html) && /id="confirmSendBtn"/.test(html) && /id="confirmCancelBtn"/.test(html), 'confirm dialog present');
  ok(/id="confirmInput" type="checkbox" checked/.test(html), 'confirm setting present and on by default');
}

/* ---- local engine setup commands (CORS origin) ---- */
{
  eq(R.pageOriginToAllow('file://'), '', 'origin: file page needs no allow');
  eq(R.pageOriginToAllow('null'), '', 'origin: opaque needs no allow');
  eq(R.pageOriginToAllow('http://localhost:8080'), '', 'origin: localhost needs no allow');
  eq(R.pageOriginToAllow('http://127.0.0.1:5500'), '', 'origin: loopback needs no allow');
  eq(R.pageOriginToAllow('http://127.0.0.2:5500'), '', 'origin: any 127/8 page needs no allow');
  eq(R.pageOriginToAllow('https://shizukutanaka.github.io'), 'https://shizukutanaka.github.io', 'origin: pages origin must be allowed');
  eq(R.pageOriginToAllow('https://a.example:8443/x?y'), 'https://a.example:8443', 'origin: only scheme+host+port');
  eq(R.pageOriginToAllow('app://rekai'), '', 'origin: non-http scheme ignored');
  const local = R.localSetupCommands('file://');
  eq(local.ollama.map(c => c.cmd), ['ollama pull llama3.2-vision'], 'setup: file page shows only the model pull');
  eq(local.lmstudio.map(c => c.cmd), ['lms server start --cors'], 'setup: LM Studio always needs CORS');
  const web = R.localSetupCommands('https://shizukutanaka.github.io');
  eq(web.origin, 'https://shizukutanaka.github.io', 'setup: origin reported');
  eq(web.ollama.map(c => c.cmd), ['ollama pull llama3.2-vision',
    'OLLAMA_ORIGINS=https://shizukutanaka.github.io ollama serve',
    '$env:OLLAMA_ORIGINS="https://shizukutanaka.github.io"; ollama serve'], 'setup: web page adds OLLAMA_ORIGINS');
  ok(web.ollama.concat(web.lmstudio).every(c => typeof R.STRINGS.ja[c.key] === 'string'), 'setup: every step has a label');
}

/* ---- history export / import (the user's own file) ---- */
{
  const h = [R.makeEntry('q1', 'a1', 1000), R.makeEntry('q2', 'a2', 2000)];
  const txt = R.exportHistory(h, Date.UTC(2026, 10, 19));
  const obj = JSON.parse(txt);
  eq(obj.format, 'rekai-history', 'export: format tag');
  eq(obj.version, 1, 'export: version');
  eq(obj.entries, h, 'export: entries are the history');
  ok(txt.indexOf('data:image') < 0, 'export: no image data');
  eq(R.exportHistory([{ q: 'x', a: 'y', ts: 1, img: 'data:image/png;base64,AA' }, { bad: 1 }]).indexOf('data:image'), -1, 'export: strips unknown fields and bad entries');
  ok(/^rekai-history-\d{4}-\d{2}-\d{2}\.json$/.test(R.historyFileName(Date.now())), 'export: file name');
  eq(R.parseHistoryFile(txt), { ok: true, entries: h }, 'import: round trip');
  eq(R.parseHistoryFile(JSON.stringify(h)).ok, true, 'import: bare array accepted');
  for (const badVersion of [999, 2, -1, '1']) {
    eq(R.parseHistoryFile(JSON.stringify({ format: 'rekai-history', version: badVersion, entries: h })).error,
       'wrong-format', 'import: version ' + JSON.stringify(badVersion) + ' rejected');
  }
  eq(R.parseHistoryFile(JSON.stringify({ format: 'rekai-history', version: 1, entries: h })),
     { ok: true, entries: h }, 'import: version 1 accepted');
  eq(R.parseHistoryFile(JSON.stringify({ format: 'rekai-history', entries: h })),
     { ok: true, entries: h }, 'import: missing version accepted');
  eq(R.parseHistoryFile('').error, 'empty', 'import: empty');
  eq(R.parseHistoryFile('{nope').error, 'not-json', 'import: not json');
  eq(R.parseHistoryFile('{"format":"other","entries":[]}').error, 'wrong-format', 'import: other format rejected');
  eq(R.parseHistoryFile('[{"x":1}]').error, 'wrong-format', 'import: array without entries rejected');
  eq(R.parseHistoryFile('x'.repeat(R.MAX_HISTORY_FILE_BYTES + 1)).error, 'too-large', 'import: size cap');
  eq(R.parseHistoryFile('{"format":"rekai-history","entries":[{"q":"a","a":"b","ts":"x"}]}').entries, [{ q: 'a', a: 'b', ts: 0 }], 'import: bad ts normalized');
  eq(R.parseHistoryFile('{"format":"rekai-history","entries":[{"q":"pos","a":"b","ts":1e999},{"q":"neg","a":"b","ts":-1e999}]}').entries,
     [{ q: 'pos', a: 'b', ts: 0 }, { q: 'neg', a: 'b', ts: 0 }], 'import: non-finite ts normalized');
  for (const badTs of [Infinity, -Infinity, NaN]) {
    const entry = R.makeEntry('q', 'a', badTs);
    ok(typeof entry.ts === 'number' && isFinite(entry.ts), 'makeEntry: non-finite ts falls back');
  }
  for (const badNow of [Infinity, -Infinity, NaN]) {
    let threw = false, badObj = null;
    try { badObj = JSON.parse(R.exportHistory(h, badNow)); } catch (e) { threw = true; }
    ok(!threw && badObj && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(badObj.exportedAt) && !isNaN(Date.parse(badObj.exportedAt)),
       'export: non-finite now still exports a valid ISO timestamp');
    ok(R.historyFileName(badNow).indexOf('NaN') < 0 && /^rekai-history-\d{4}-\d{2}-\d{2}\.json$/.test(R.historyFileName(badNow)),
       'export: non-finite now still makes a valid file name');
  }
  eq(R.makeEntry('q', 'a', 123).ts, 123, 'makeEntry: finite ts unchanged');
  eq(obj.exportedAt, new Date(Date.UTC(2026, 10, 19)).toISOString(), 'export: finite now unchanged');
  const finiteNameDate = new Date(Date.UTC(2026, 10, 19));
  const finiteName = 'rekai-history-' + finiteNameDate.getFullYear() + '-' + String(finiteNameDate.getMonth() + 1).padStart(2, '0') + '-' + String(finiteNameDate.getDate()).padStart(2, '0') + '.json';
  eq(R.historyFileName(Date.UTC(2026, 10, 19)), finiteName, 'export: finite file-name date unchanged');
  const m1 = R.mergeHistory(h, [R.makeEntry('q2', 'a2', 2000), R.makeEntry('q0', 'a0', 500), R.makeEntry('q3', 'a3', 3000)]);
  eq(m1.added, 2, 'merge: duplicates skipped');
  eq(m1.history.map(e => e.q), ['q0', 'q1', 'q2', 'q3'], 'merge: sorted by time');
  eq(R.mergeHistory(h, h).added, 0, 'merge: same file twice adds nothing');
  const many = []; for (let i = 0; i < 80; i++) many.push(R.makeEntry('m' + i, 'a', i));
  const m2 = R.mergeHistory([], many);
  eq(m2.history.length, R.MAX_HISTORY, 'merge: trimmed to MAX_HISTORY');
  eq(m2.history[m2.history.length - 1].q, 'm79', 'merge: newest kept');
  const m3 = R.mergeHistory([], [null, 'nope', { q: 5, a: 'bad', ts: 1 }, { q: 'ok', a: 'good', ts: 10 }]);
  eq(m3.history, [{ q: 'ok', a: 'good', ts: 10 }], 'merge: invalid incoming entries dropped');
  eq(m3.added, 1, 'merge: invalid incoming entries not counted');
  const nulPair = [
    { q: 'x', a: 'y\u0000z', ts: 1000 },
    { q: 'x\u0000y', a: 'z', ts: 1000 }
  ];
  const nulMerge = R.mergeHistory([], nulPair);
  eq(nulMerge.added, 2, 'merge: NUL-containing distinct entries are not duplicates');
  eq(nulMerge.history, nulPair, 'merge: NUL-containing distinct entries survive');
  const nulRoundTrip = R.mergeHistory([], R.parseHistoryFile(R.exportHistory(nulPair)).entries);
  eq(nulRoundTrip.history, nulPair, 'import: NUL-containing entries round-trip through export and merge');
  ok(/id="historyFileInput" type="file" accept="application\/json,\.json" hidden/.test(html), 'import file input present');
  /* parse count bound: parseHistoryFile intentionally returns all valid
     entries (no count cap at parse); the MAX_HISTORY bound is applied by
     the only consumer, mergeHistory. The byte cap (MAX_HISTORY_FILE_BYTES)
     is what bounds parse/merge cost. Pin both halves of that contract. */
  const bulk = []; for (let i = 0; i < 5000; i++) bulk.push(R.makeEntry('bulk' + i, 'a', i));
  const bulkText = JSON.stringify({ format: 'rekai-history', version: 1, entries: bulk });
  const bulkParsed = R.parseHistoryFile(bulkText);
  eq(bulkParsed.entries.length, 5000, 'import: parse returns all valid entries (no count cap at parse)');
  const bulkMerged = R.mergeHistory([], bulkParsed.entries);
  eq(bulkMerged.history.length, R.MAX_HISTORY, 'import: merge of an over-cap file is trimmed to MAX_HISTORY');
  eq(bulkMerged.history[bulkMerged.history.length - 1].q, 'bulk4999', 'import: merge of an over-cap file keeps the newest entries');
  const minimal = []; let mi = 0, minimalBytes = 60;
  while (minimalBytes < R.MAX_HISTORY_FILE_BYTES - 40) {
    const e = { q: String(mi), a: '', ts: mi };
    minimal.push(e); minimalBytes += JSON.stringify(e).length + 1; mi++;
  }
  const minimalParsed = R.parseHistoryFile(JSON.stringify({ format: 'rekai-history', version: 1, entries: minimal }));
  ok(minimalParsed.ok && minimalParsed.entries.length === minimal.length && minimal.length > 100000,
     'import: maximal minimal-entry file under the byte cap parses fully (' + minimal.length + ' entries)');
  eq(R.mergeHistory([], minimalParsed.entries).history.length, R.MAX_HISTORY,
     'import: maximal minimal-entry file merges down to MAX_HISTORY');
}

/* ---- import display count: kept vs added ----
   mergeHistory.added counts distinct new entries before the MAX_HISTORY
   trim; kept counts how many of them survive into the final history.
   The import status displays kept (with added alongside) whenever the
   two differ, so it never claims entries the history does not hold. */
{
  const seq = function (prefix, n, ts0) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(R.makeEntry(prefix + i, 'a', ts0 + i));
    return out;
  };
  const noTrim = R.mergeHistory(seq('k', 3, 100), seq('n', 2, 200));
  eq(noTrim.added, 2, 'kept: added counts distinct new entries');
  eq(noTrim.kept, 2, 'kept: equals added when nothing is trimmed');
  const full = R.mergeHistory([], seq('m', 80, 1000));
  eq(full.added, 80, 'kept: added counts every distinct entry in an over-cap file');
  eq(full.kept, R.MAX_HISTORY, 'kept: over-cap file into empty history keeps MAX_HISTORY');
  const duplicateHeavy = [];
  for (let ui = 0; ui < 10; ui++) duplicateHeavy.push({ q: 'unique-' + ui, a: 'a', ts: ui });
  for (let di = 10; di < 35; di++) {
    duplicateHeavy.push({ q: 'dup-' + di, a: 'a', ts: di });
    duplicateHeavy.push({ q: 'dup-' + di, a: 'a', ts: di });
  }
  const duplicateMerged = R.mergeHistory([], duplicateHeavy);
  eq(duplicateMerged.added, 35, 'merge regression: dedupe happens before the final count cap');
  eq(duplicateMerged.history.length, 35, 'merge regression: unique entries before duplicate runs are not silently dropped');
  eq(duplicateMerged.history[0].q, 'unique-0', 'merge regression: the first surviving entry is the oldest unique one');
  const allOlder = R.mergeHistory(seq('e', 50, 10000), seq('o', 30, 1));
  eq(allOlder.added, 30, 'kept: older distinct entries still count as added');
  eq(allOlder.kept, 0, 'kept: zero when every imported entry sorts older than a full history');
  eq(allOlder.history, seq('e', 50, 10000), 'kept: history unchanged when nothing imported survives');
  const mixed = R.mergeHistory(seq('f', 40, 1000), seq('g', 15, 10).concat(seq('h', 15, 9000)));
  eq(mixed.added, 30, 'kept: mixed file counts all distinct new entries as added');
  eq(mixed.kept, 15, 'kept: only the newer half of a mixed file survives the trim');
  const displaced = R.mergeHistory(seq('i', 30, 5000), seq('j', 80, 1000));
  eq(displaced.added, 80, 'kept: added counts all distinct incoming entries before the final trim');
  eq(displaced.kept, 20, 'kept: only the newest imported entries survive against a newer existing history');
  ok(/merged\.kept === merged\.added/.test(html) &&
     /t\('historyImported'\) \+ merged\.kept \+ t\('historyImportKeptOf'\) \+ merged\.added \+ t\('historyImportKeptTail'\)/.test(html),
     'import display: status shows kept with added when the trim dropped imported entries');
}

/* ---- image header dimensions and decoded-pixel cap ---- */
{
  function asciiBytes(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  function be32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
  function le32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
  function dimsEq(actual, w, h, name) {
    ok(actual && actual.width === w && actual.height === h,
       name + ' (got ' + JSON.stringify(actual) + ')');
  }
  function pngBytes(w, h) {
    return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0, 0, 0, 13].concat(asciiBytes('IHDR'), be32(w), be32(h), [8, 2, 0, 0, 0]);
  }
  function gifBytes(w, h) {
    return asciiBytes('GIF89a').concat([w & 255, (w >>> 8) & 255, h & 255, (h >>> 8) & 255, 0, 0, 0]);
  }
  function bmpBytes(w, h) {
    const a = new Array(26).fill(0);
    a[0] = 0x42; a[1] = 0x4d;
    const dib = le32(40), bw = le32(w), bh = le32(h);
    for (let i = 0; i < 4; i++) {
      a[14 + i] = dib[i];
      a[18 + i] = bw[i];
      a[22 + i] = bh[i];
    }
    return a;
  }
  function webpBytes(kind, payload) {
    return asciiBytes('RIFF').concat(le32(payload.length + 12), asciiBytes('WEBP'),
      asciiBytes(kind), le32(payload.length), payload, payload.length % 2 ? [0] : []);
  }
  function webpLossyBytes(w, h) {
    return webpBytes('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a,
      w & 255, (w >>> 8) & 0x3f, h & 255, (h >>> 8) & 0x3f]);
  }
  function webpLosslessBytes(w, h) {
    const bits = (w - 1) + ((h - 1) << 14);
    return webpBytes('VP8L', [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
  }
  function webpExtendedBytes(w, h) {
    const ww = w - 1, hh = h - 1;
    return webpBytes('VP8X', [0, 0, 0, 0,
      ww & 255, (ww >>> 8) & 255, (ww >>> 16) & 255,
      hh & 255, (hh >>> 8) & 255, (hh >>> 16) & 255]);
  }
  function jpegBytes(marker, w, h, withAppSegment) {
    const sof = [0xff, marker, 0x00, 0x11, 0x08,
      (h >>> 8) & 255, h & 255, (w >>> 8) & 255, w & 255,
      3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    if (!withAppSegment) return [0xff, 0xd8].concat(sof);
    return [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x41, 0x30].concat(sof);
  }
  function bmffBox(type, payload) {
    return be32(payload.length + 8).concat(asciiBytes(type), payload);
  }
  function avifPayloads(w, h, majorBrand, compatibleBrand) {
    const major = asciiBytes(majorBrand || 'avif');
    const compat = asciiBytes(compatibleBrand === undefined ? 'avif' : compatibleBrand);
    const ftypPayload = major.concat([0, 0, 0, 0], compat, asciiBytes('mif1'));
    const ispePayload = [0, 0, 0, 0].concat(be32(w), be32(h));
    const ipcoPayload = bmffBox('ispe', ispePayload);
    const iprpPayload = bmffBox('ipco', ipcoPayload);
    return { ftyp: ftypPayload, meta: [0, 0, 0, 0].concat(bmffBox('iprp', iprpPayload)) };
  }
  function avifBytes(w, h, majorBrand, compatibleBrand) {
    const p = avifPayloads(w, h, majorBrand, compatibleBrand);
    return bmffBox('ftyp', p.ftyp).concat(bmffBox('meta', p.meta));
  }
  function bmffExtendedBox(type, payload) {
    return [0, 0, 0, 1].concat(asciiBytes(type), [0, 0, 0, 0], be32(payload.length + 16), payload);
  }
  function avifBytesExtendedMeta(w, h) {
    const p = avifPayloads(w, h);
    return bmffBox('ftyp', p.ftyp).concat(bmffExtendedBox('meta', p.meta));
  }
  function avifBytesZeroMeta(w, h) {
    const p = avifPayloads(w, h);
    return bmffBox('ftyp', p.ftyp).concat([0, 0, 0, 0], asciiBytes('meta'), p.meta);
  }
  function avifBytesExtendedFtyp(w, h) {
    const p = avifPayloads(w, h);
    return bmffExtendedBox('ftyp', p.ftyp).concat(bmffBox('meta', p.meta));
  }
  function bmffFreeBox(totalBytes) {
    return be32(totalBytes).concat(asciiBytes('free'), new Array(totalBytes - 8).fill(0));
  }
  function insertBeforeAvifMeta(bytes, insertion) {
    const ftypSize = bytes[0] * 16777216 + bytes[1] * 65536 + bytes[2] * 256 + bytes[3];
    return bytes.slice(0, ftypSize).concat(insertion, bytes.slice(ftypSize));
  }
  function avifBytesLateMeta(w, h, paddingBytes) {
    return insertBeforeAvifMeta(avifBytes(w, h), bmffFreeBox(paddingBytes));
  }
  function avifBytesBoxFlood(w, h, boxCount) {
    let insertion = [];
    for (let i = 0; i < boxCount; i++) insertion = insertion.concat(bmffFreeBox(8));
    return insertBeforeAvifMeta(avifBytes(w, h), insertion);
  }
  function avifBytesLargeFtyp(w, h, totalBytes) {
    const p = avifPayloads(w, h);
    const padding = new Array(totalBytes - 8 - p.ftyp.length).fill(0);
    return bmffBox('ftyp', p.ftyp.concat(padding)).concat(bmffBox('meta', p.meta));
  }
  function avifBytesLargeMeta(w, h, totalBytes) {
    const p = avifPayloads(w, h);
    const paddingBytes = totalBytes - 8 - p.meta.length;
    return bmffBox('ftyp', p.ftyp).concat(be32(totalBytes), asciiBytes('meta'), p.meta.concat(bmffFreeBox(paddingBytes)));
  }

  eq(R.MAX_IMAGE_PIXELS, 16384 * 16384, 'pixel cap: 16384 x 16384');
  ok(typeof R.imageDimsAcceptable === 'function', 'pixel cap: imageDimsAcceptable exists');
  ok(typeof R.imageHeaderDims === 'function', 'pixel cap: imageHeaderDims exists');
  const dimsAcceptable = typeof R.imageDimsAcceptable === 'function' ? R.imageDimsAcceptable : function () { return false; };
  const headerDims = typeof R.imageHeaderDims === 'function' ? R.imageHeaderDims : function () { return null; };
  ok(dimsAcceptable(16384, 16384), 'pixel cap: exact 16384 x 16384 accepted');
  ok(dimsAcceptable(R.MAX_IMAGE_PIXELS, 1), 'pixel cap: exact pixel count accepted');
  ok(!dimsAcceptable(R.MAX_IMAGE_PIXELS + 1, 1), 'pixel cap: one pixel over the cap rejected');
  ok(!dimsAcceptable(16385, 16384), 'pixel cap: 16385 x 16384 rejected');
  ok(!dimsAcceptable(50000, 50000), 'pixel cap: 50000 x 50000 rejected');
  for (const bad of [[0, 1], [1, 0], [-1, 1], [1, -1], [Infinity, 1], [1, Infinity], [NaN, 1], [1, NaN], ['100', 100], [100, '100'], [null, 1], [undefined, 1], [1e20, 1e20]]) {
    ok(!dimsAcceptable(bad[0], bad[1]), 'pixel cap: invalid dimensions rejected ' + JSON.stringify(bad));
  }

  dimsEq(headerDims(pngBytes(640, 480)), 640, 480, 'header dims: PNG normal dimensions');
  dimsEq(headerDims(new Uint8Array(pngBytes(320, 200))), 320, 200, 'header dims: PNG accepts Uint8Array');
  dimsEq(headerDims(pngBytes(50000, 50000)), 50000, 50000, 'header dims: PNG huge dimensions read before decode');
  ok(!dimsAcceptable(50000, 50000), 'header dims: PNG huge dimensions rejected by pixel cap');
  eq(headerDims(pngBytes(0, 480)), null, 'header dims: PNG zero width is null');
  eq(headerDims(pngBytes(640, 0)), null, 'header dims: PNG zero height is null');
  eq(headerDims(pngBytes(640, 480).slice(0, 10)), null, 'header dims: truncated PNG is null');

  dimsEq(headerDims(gifBytes(320, 200)), 320, 200, 'header dims: GIF normal dimensions');
  eq(headerDims(gifBytes(0, 200)), null, 'header dims: GIF zero width is null');
  eq(headerDims(gifBytes(320, 200).slice(0, 8)), null, 'header dims: truncated GIF is null');

  dimsEq(headerDims(bmpBytes(800, 600)), 800, 600, 'header dims: BMP normal dimensions');
  dimsEq(headerDims(bmpBytes(800, -600)), 800, 600, 'header dims: BMP top-down negative height is absolute');
  eq(headerDims(bmpBytes(0, 600)), null, 'header dims: BMP zero width is null');
  eq(headerDims(bmpBytes(800, 600).slice(0, 20)), null, 'header dims: truncated BMP is null');
  const bmpFixture = function (name) {
    return new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'bmp', name)));
  };
  dimsEq(headerDims(bmpFixture('pal8os2v2-16.bmp')), 127, 64, 'header dims: BMP Suite OS/2 v2 16-byte DIB dimensions');
  dimsEq(headerDims(bmpFixture('rgb24.bmp')), 127, 64, 'header dims: BMP Suite simple BMP dimensions');

  dimsEq(headerDims(webpLossyBytes(640, 480)), 640, 480, 'header dims: WebP lossy dimensions');
  dimsEq(headerDims(webpLosslessBytes(641, 481)), 641, 481, 'header dims: WebP lossless dimensions');
  dimsEq(headerDims(webpExtendedBytes(642, 482)), 642, 482, 'header dims: WebP extended dimensions');
  eq(headerDims(webpLossyBytes(640, 480).slice(0, 20)), null, 'header dims: truncated WebP is null');

  dimsEq(headerDims(jpegBytes(0xc0, 640, 480, false)), 640, 480, 'header dims: JPEG SOF0 dimensions');
  dimsEq(headerDims(jpegBytes(0xc1, 641, 481, false)), 641, 481, 'header dims: JPEG SOF1 dimensions');
  dimsEq(headerDims(jpegBytes(0xc2, 642, 482, true)), 642, 482, 'header dims: JPEG scans segments to SOF2');
  eq(headerDims(jpegBytes(0xc0, 640, 480, false).slice(0, 6)), null, 'header dims: truncated JPEG is null');
  eq(headerDims(jpegBytes(0xc0, 0, 480, false)), null, 'header dims: JPEG zero width is null');

  dimsEq(headerDims(avifBytes(640, 480)), 640, 480, 'header dims: AVIF ispe dimensions');
  dimsEq(headerDims(avifBytes(641, 481, 'avis', 'avis')), 641, 481, 'header dims: AVIF sequence brand dimensions');
  dimsEq(headerDims(avifBytes(642, 482, 'mif1', 'avif')), 642, 482, 'header dims: AVIF compatible brand dimensions');
  dimsEq(headerDims(avifBytesExtendedMeta(643, 483)), 643, 483, 'header dims regression: AVIF extended-size meta box dimensions');
  dimsEq(headerDims(avifBytesZeroMeta(644, 484)), 644, 484, 'header dims regression: AVIF size-zero meta box dimensions');
  dimsEq(headerDims(avifBytesExtendedFtyp(645, 485)), 645, 485, 'header dims regression: AVIF extended-size ftyp box dimensions');
  const avifHugeDims = headerDims(new Uint8Array(avifBytes(50000, 50000)));
  dimsEq(avifHugeDims, 50000, 50000, 'header dims: AVIF huge dimensions read before decode');
  ok(avifHugeDims && !dimsAcceptable(avifHugeDims.width, avifHugeDims.height),
     'header dims: AVIF huge dimensions rejected by pixel cap');
  const avifBoundaryDims = headerDims(avifBytes(16384, 16384));
  dimsEq(avifBoundaryDims, 16384, 16384, 'header dims: AVIF boundary dimensions');
  ok(avifBoundaryDims && dimsAcceptable(avifBoundaryDims.width, avifBoundaryDims.height),
     'header dims: AVIF exact 16384 x 16384 accepted by pixel cap');
  eq(headerDims(avifBytes(640, 480).slice(0, avifBytes(640, 480).length - 4)), null, 'header dims: truncated AVIF is null');
  eq(headerDims(avifBytes(640, 480, 'heic', 'heic')), null, 'header dims: ispe inside non-AVIF ftyp is ignored');
  eq(headerDims(avifBytes(0, 480)), null, 'header dims: AVIF zero width is null');

  eq(R.MAX_AVIF_SCAN_BOXES, 1024, 'AVIF scan cap: box limit is the recorded value');
  eq(R.MAX_AVIF_METADATA_BYTES, 1024 * 1024, 'AVIF scan cap: metadata byte limit is the recorded value');
  eq(R.MAX_AVIF_FTYP_BYTES, 4096, 'AVIF scan cap: ftyp byte limit is the recorded value');
  ok(typeof R.avifHeaderDimsFromReader === 'function', 'pixel cap: sparse AVIF header reader exists');
  const sparseAvifDims = typeof R.avifHeaderDimsFromReader === 'function' ? R.avifHeaderDimsFromReader : function () { return Promise.resolve(null); };
  const lateAvif = avifBytesLateMeta(646, 486, 270 * 1024);
  eq(headerDims(lateAvif.slice(0, 256 * 1024)), null, 'header dims regression fixture: AVIF meta is beyond the old 256 KiB window');
  pending.push(sparseAvifDims(sparseJpegReader(lateAvif, { reads: 0 }), lateAvif.length).then(function (dims) {
    dimsEq(dims, 646, 486, 'header dims regression: sparse AVIF reader crosses large padding boxes');
  }, function (e) {
    ok(false, 'header dims regression: sparse AVIF reader resolves rather than throwing (' + (e && e.message) + ')');
  }));
  {
    const flooded = avifBytesBoxFlood(647, 487, R.MAX_AVIF_SCAN_BOXES + 1);
    const counters = { reads: 0 };
    pending.push(sparseAvifDims(sparseJpegReader(flooded, counters), flooded.length).then(function (dims) {
      eq(dims, null, 'AVIF scan cap: box flood returns null past the box cap');
      ok(counters.reads <= R.MAX_AVIF_SCAN_BOXES + 3,
         'AVIF scan cap: box flood stays within the read-count bound (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'AVIF scan cap: box flood resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const boundary = avifBytesBoxFlood(652, 492, R.MAX_AVIF_SCAN_BOXES - 1);
    pending.push(sparseAvifDims(sparseJpegReader(boundary, { reads: 0 }), boundary.length).then(function (dims) {
      dimsEq(dims, 652, 492, 'AVIF scan cap: exactly the box cap still reaches meta');
    }, function (e) {
      ok(false, 'AVIF scan cap: exact box cap resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = avifBytesLargeFtyp(654, 494, R.MAX_AVIF_FTYP_BYTES);
    pending.push(sparseAvifDims(sparseJpegReader(bytes, { reads: 0 }), bytes.length).then(function (dims) {
      dimsEq(dims, 654, 494, 'AVIF scan cap: exactly the ftyp byte cap still reaches meta');
    }, function (e) {
      ok(false, 'AVIF scan cap: exact ftyp byte cap resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = avifBytesLargeFtyp(648, 488, R.MAX_AVIF_FTYP_BYTES + 1);
    const counters = { reads: 0 };
    pending.push(sparseAvifDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      eq(dims, null, 'AVIF scan cap: oversized ftyp returns null');
      ok(counters.reads <= 1, 'AVIF scan cap: oversized ftyp is rejected after the header read (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'AVIF scan cap: oversized ftyp resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = avifBytesLargeMeta(653, 493, R.MAX_AVIF_METADATA_BYTES);
    pending.push(sparseAvifDims(sparseJpegReader(bytes, { reads: 0 }), bytes.length).then(function (dims) {
      dimsEq(dims, 653, 493, 'AVIF scan cap: exactly the metadata byte cap still reaches ispe');
    }, function (e) {
      ok(false, 'AVIF scan cap: exact metadata byte cap resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = avifBytesLargeMeta(649, 489, R.MAX_AVIF_METADATA_BYTES + 1);
    const counters = { reads: 0 };
    pending.push(sparseAvifDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      eq(dims, null, 'AVIF scan cap: oversized meta returns null');
      ok(counters.reads <= 3, 'AVIF scan cap: oversized meta is not read in full (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'AVIF scan cap: oversized meta resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const extended = avifBytesExtendedFtyp(650, 490);
    pending.push(sparseAvifDims(sparseJpegReader(extended, { reads: 0 }), extended.length).then(function (dims) {
      dimsEq(dims, 650, 490, 'header dims regression: sparse AVIF reader handles extended-size ftyp');
    }, function (e) {
      ok(false, 'header dims regression: sparse extended-ftyp AVIF resolves rather than throwing (' + (e && e.message) + ')');
    }));
    const zero = avifBytesZeroMeta(651, 491);
    pending.push(sparseAvifDims(sparseJpegReader(zero, { reads: 0 }), zero.length).then(function (dims) {
      dimsEq(dims, 651, 491, 'header dims regression: sparse AVIF reader handles size-zero meta');
    }, function (e) {
      ok(false, 'header dims regression: sparse size-zero-meta AVIF resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }

  const validJpeg1x1 = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDjqKKK8c98/9k=', 'base64'));
  function patchedJpegDims(baseBytes, w, h) {
    const out = Uint8Array.from(baseBytes);
    for (let i = 2; i + 9 < out.length; i++) {
      if (out[i] === 0xff && (out[i + 1] === 0xc0 || out[i + 1] === 0xc1 || out[i + 1] === 0xc2)) {
        out[i + 5] = (h >>> 8) & 255; out[i + 6] = h & 255;
        out[i + 7] = (w >>> 8) & 255; out[i + 8] = w & 255;
        return out;
      }
    }
    throw new Error('test JPEG fixture has no SOF');
  }
  function appSegmentBytes(marker, payload) {
    const len = payload.length + 2;
    const out = new Uint8Array(len + 2);
    out[0] = 0xff; out[1] = marker; out[2] = (len >>> 8) & 255; out[3] = len & 255;
    out.set(payload, 4);
    return out;
  }
  function insertJpegSegments(baseBytes, segments) {
    const extra = segments.reduce(function (n, segment) { return n + segment.length; }, 0);
    const out = new Uint8Array(baseBytes.length + extra);
    out.set(baseBytes.slice(0, 2), 0);
    let at = 2;
    for (const segment of segments) {
      out.set(segment, at);
      at += segment.length;
    }
    out.set(baseBytes.slice(2), at);
    return out;
  }
  function jpegWithLargeMetadata(baseBytes, metadataBytes) {
    const segments = [];
    let left = metadataBytes;
    while (left > 0) {
      const payloadLength = Math.min(left, 60000);
      const payload = new Uint8Array(payloadLength);
      payload.fill(0x41);
      segments.push(appSegmentBytes(0xe1, payload));
      left -= payloadLength;
    }
    return insertJpegSegments(baseBytes, segments);
  }
  function jpegWithEmptyCommentSegments(baseBytes, segmentCount) {
    const segments = [];
    for (let i = 0; i < segmentCount; i++) segments.push(Uint8Array.from([0xff, 0xfe, 0x00, 0x02]));
    return insertJpegSegments(baseBytes, segments);
  }
  function jpegWithFillBytes(baseBytes, fillBytes) {
    const out = new Uint8Array(baseBytes.length + fillBytes);
    out.set(baseBytes.slice(0, 2), 0);
    out.fill(0xff, 2, 2 + fillBytes);
    out.set(baseBytes.slice(2), 2 + fillBytes);
    return out;
  }
  function jpegWithRestartMarkers(baseBytes, markerCount) {
    const out = new Uint8Array(baseBytes.length + markerCount * 2);
    out.set(baseBytes.slice(0, 2), 0);
    for (let i = 0; i < markerCount; i++) {
      out[2 + i * 2] = 0xff;
      out[3 + i * 2] = 0xd0;
    }
    out.set(baseBytes.slice(2), 2 + markerCount * 2);
    return out;
  }
  function jpegWithExifAndIccMetadata(baseBytes, exifBytes, iccBytes) {
    const exifPayload = new Uint8Array(exifBytes);
    exifPayload.fill(0x41);
    exifPayload.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0);
    const segments = [appSegmentBytes(0xe1, exifPayload)];
    const label = Array.from('ICC_PROFILE').map(function (c) { return c.charCodeAt(0); }).concat([0]);
    const capacity = 65533 - label.length - 2;
    const count = Math.ceil(iccBytes / capacity);
    let left = iccBytes;
    for (let seq = 1; seq <= count; seq++) {
      const n = Math.min(left, capacity);
      const payload = new Uint8Array(label.length + 2 + n);
      payload.fill(0x49);
      payload.set(label, 0);
      payload[label.length] = seq;
      payload[label.length + 1] = count;
      segments.push(appSegmentBytes(0xe2, payload));
      left -= n;
    }
    return insertJpegSegments(baseBytes, segments);
  }
  function sparseJpegReader(bytes, counters) {
    return function (start, end) {
      counters.reads++;
      return Promise.resolve(bytes.slice(start, end));
    };
  }
  function fakeBlob(bytes, type) {
    const ranges = [];
    return {
      size: bytes.length,
      type: type || 'image/jpeg',
      ranges: ranges,
      slice(start, end) {
        const from = Math.max(0, start), to = Math.min(bytes.length, end);
        ranges.push([from, to]);
        return {
          arrayBuffer() {
            const part = Uint8Array.from(bytes.slice(from, to));
            return Promise.resolve(part.buffer);
          }
        };
      }
    };
  }
  const lateOversizedJpeg = jpegWithLargeMetadata(patchedJpegDims(validJpeg1x1, 50000, 50000), 270000);
  const lateAcceptableJpeg = jpegWithLargeMetadata(validJpeg1x1, 270000);
  eq(headerDims(lateOversizedJpeg.slice(0, 256 * 1024)), null, 'header dims regression fixture: SOF is beyond the old 256 KiB window');
  ok(lateOversizedJpeg.length > 256 * 1024 && lateAcceptableJpeg.length > 256 * 1024, 'header dims regression fixture: JPEG metadata pushes the file past 256 KiB');
  ok(typeof R.jpegHeaderDimsFromReader === 'function', 'pixel cap: sparse JPEG header reader exists');
  const sparseJpegDims = typeof R.jpegHeaderDimsFromReader === 'function' ? R.jpegHeaderDimsFromReader : function () { return Promise.resolve(null); };
  pending.push(sparseJpegDims(function (start, end) {
    return Promise.resolve(lateOversizedJpeg.slice(start, end));
  }, lateOversizedJpeg.length).then(function (dims) {
    dimsEq(dims, 50000, 50000, 'header dims: sparse JPEG reader crosses large metadata segments');
  }, function (e) {
    ok(false, 'header dims: sparse JPEG reader resolves rather than throwing (' + (e && e.message) + ')');
  }));

  eq(R.MAX_JPEG_SCAN_SEGMENTS, 192, 'JPEG scan cap: segment limit is the recorded value');
  eq(R.MAX_JPEG_SCAN_BYTES, 8 * 1024 * 1024, 'JPEG scan cap: byte limit is the recorded value');
  [[0xc0, 640, 480], [0xc1, 641, 481], [0xc2, 642, 482]].forEach(function (test) {
    const bytes = Uint8Array.from(jpegBytes(test[0], test[1], test[2], true));
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      dimsEq(dims, test[1], test[2], 'JPEG scan cap regression: sparse reader keeps SOF' + (test[0] - 0xc0) + ' dimensions');
    }, function (e) {
      ok(false, 'JPEG scan cap regression: sparse SOF' + (test[0] - 0xc0) + ' resolves rather than throwing (' + (e && e.message) + ')');
    }));
  });
  {
    const bytes = jpegWithEmptyCommentSegments(Uint8Array.from(jpegBytes(0xc0, 1, 1, false)), R.MAX_JPEG_SCAN_SEGMENTS);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      dimsEq(dims, 1, 1, 'JPEG scan cap: exactly the segment cap still reaches SOF');
    }, function (e) {
      ok(false, 'JPEG scan cap: exact segment cap resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = jpegWithEmptyCommentSegments(Uint8Array.from(jpegBytes(0xc0, 1, 1, false)), R.MAX_JPEG_SCAN_SEGMENTS + 1000);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      eq(dims, null, 'JPEG scan cap: crafted empty segments return null past the segment cap');
      ok(counters.reads <= 2 * R.MAX_JPEG_SCAN_SEGMENTS + 2,
         'JPEG scan cap: crafted empty segments stay within the read-count bound (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'JPEG scan cap: crafted empty segments resolve rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = jpegWithLargeMetadata(validJpeg1x1, R.MAX_JPEG_SCAN_BYTES + 1);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      eq(dims, null, 'JPEG scan cap: oversized metadata returns null past the byte cap');
      ok(counters.reads <= 2 * R.MAX_JPEG_SCAN_SEGMENTS + 2,
         'JPEG scan cap: oversized metadata stays within the read-count bound (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'JPEG scan cap: oversized metadata resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = jpegWithExifAndIccMetadata(validJpeg1x1, 65527, 4 * 1024 * 1024);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      dimsEq(dims, 1, 1, 'JPEG scan cap: large EXIF and ICC metadata still reaches SOF');
    }, function (e) {
      ok(false, 'JPEG scan cap: large EXIF and ICC metadata resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = jpegWithFillBytes(validJpeg1x1, 1024 * 1024);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      dimsEq(dims, 1, 1, 'JPEG scan cap regression: a valid long fill run still reaches SOF');
      ok(counters.reads <= 2048,
         'JPEG scan cap regression: valid fill bytes are scanned in bounded chunks (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'JPEG scan cap regression: valid fill bytes resolve rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = jpegWithFillBytes(validJpeg1x1, R.MAX_JPEG_SCAN_BYTES);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      eq(dims, null, 'JPEG scan cap regression: fill bytes past the byte cap return null');
      ok(counters.reads <= 8192,
         'JPEG scan cap regression: fill-byte cap stays within a bounded read count (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'JPEG scan cap regression: capped fill bytes resolve rather than throwing (' + (e && e.message) + ')');
    }));
  }
  {
    const bytes = jpegWithRestartMarkers(validJpeg1x1, R.MAX_JPEG_SCAN_SEGMENTS + 1000);
    const counters = { reads: 0 };
    pending.push(sparseJpegDims(sparseJpegReader(bytes, counters), bytes.length).then(function (dims) {
      eq(dims, null, 'JPEG scan cap regression: standalone marker flood returns null past the scan cap');
      ok(counters.reads <= 2 * R.MAX_JPEG_SCAN_SEGMENTS + 2,
         'JPEG scan cap regression: standalone marker flood stays within the read-count bound (got ' + counters.reads + ')');
    }, function (e) {
      ok(false, 'JPEG scan cap regression: standalone marker flood resolves rather than throwing (' + (e && e.message) + ')');
    }));
  }

  const blobFnMatch = html.match(/function blobToSource\(blob\) \{[\s\S]*?\n  \}(?=\n  function imageRejectionKey)/);
  ok(!!blobFnMatch, 'pixel cap wiring: blobToSource can be extracted for behavioral tests');
  function extractedBlobToSource(decodeWidth, decodeHeight, counters) {
    if (!blobFnMatch) return null;
    function FakeImage() {
      counters.decodeCount++;
      this.naturalWidth = decodeWidth;
      this.naturalHeight = decodeHeight;
    }
    Object.defineProperty(FakeImage.prototype, 'src', {
      set: function (value) {
        const self = this;
        Promise.resolve().then(function () { if (self.onload) self.onload(); });
      }
    });
    const fakeURL = {
      createObjectURL() { counters.objectUrls++; return 'blob:rekai-test'; },
      revokeObjectURL() { counters.revokedUrls++; }
    };
    return new Function('R', 'toSourceCanvas', 'URL', 'Image', 'return (' + blobFnMatch[0] + ');')(
      R,
      function (img, w, h) { return { width: w, height: h }; },
      fakeURL,
      FakeImage
    );
  }
  {
    const counters = { decodeCount: 0, objectUrls: 0, revokedUrls: 0 };
    const fn = extractedBlobToSource(50000, 50000, counters);
    const blob = fakeBlob(lateOversizedJpeg);
    pending.push((fn ? fn(blob) : Promise.reject(new Error('blobToSource extraction failed'))).then(function () {
      ok(false, 'pre-decode cap: oversized JPEG with late SOF is rejected');
    }, function (err) {
      eq(err && err.rekaiImageRejectionKey, 'imageRejectedTooLarge', 'pre-decode cap: oversized JPEG with late SOF is rejected');
      eq(counters.decodeCount, 0, 'pre-decode cap: oversized JPEG with late SOF never reaches decode');
      const longest = blob.ranges.reduce(function (n, r) { return Math.max(n, r[1] - r[0]); }, 0);
      ok(longest <= 16, 'pre-decode cap: JPEG scan reads marker headers rather than image payloads');
    }));
  }
  {
    const counters = { decodeCount: 0, objectUrls: 0, revokedUrls: 0 };
    const fn = extractedBlobToSource(1, 1, counters);
    const blob = fakeBlob(lateAcceptableJpeg);
    pending.push((fn ? fn(blob) : Promise.reject(new Error('blobToSource extraction failed'))).then(function (cv) {
      eq(cv, { width: 1, height: 1 }, 'pre-decode cap: acceptable JPEG with late SOF is accepted');
      eq(counters.decodeCount, 1, 'pre-decode cap: acceptable JPEG with late SOF reaches decode once');
    }, function (err) {
      ok(false, 'pre-decode cap: acceptable JPEG with late SOF is accepted (' + (err && err.message) + ')');
    }));
  }
  {
    const lateOversizedAvif = avifBytesLateMeta(50000, 50000, 270 * 1024);
    const counters = { decodeCount: 0, objectUrls: 0, revokedUrls: 0 };
    const fn = extractedBlobToSource(50000, 50000, counters);
    const blob = fakeBlob(lateOversizedAvif, 'image/avif');
    pending.push((fn ? fn(blob) : Promise.reject(new Error('blobToSource extraction failed'))).then(function () {
      ok(false, 'pre-decode cap: oversized AVIF with late meta is rejected');
    }, function (err) {
      eq(err && err.rekaiImageRejectionKey, 'imageRejectedTooLarge', 'pre-decode cap: oversized AVIF with late meta is rejected');
      eq(counters.decodeCount, 0, 'pre-decode cap: oversized AVIF with late meta never reaches decode');
    }));
  }
  {
    const svgBytes = Uint8Array.from(asciiBytes('<svg xmlns="http://www.w3.org/2000/svg" width="50000" height="50000"></svg>'));
    const counters = { decodeCount: 0, objectUrls: 0, revokedUrls: 0 };
    const fn = extractedBlobToSource(50000, 50000, counters);
    const blob = fakeBlob(svgBytes, 'image/svg+xml');
    pending.push((fn ? fn(blob) : Promise.reject(new Error('blobToSource extraction failed'))).then(function () {
      ok(false, 'post-decode cap: oversized dimensions in an unparsed format are rejected');
    }, function (err) {
      eq(err && err.rekaiImageRejectionKey, 'imageRejectedTooLarge', 'post-decode cap: oversized dimensions in an unparsed format are rejected');
      eq(counters.decodeCount, 1, 'post-decode cap: dimensions are checked after decode when the header is unparsed');
      eq(counters.revokedUrls, 1, 'post-decode cap: rejected object URL is revoked');
    }));
  }

  eq(headerDims([]), null, 'header dims: empty input is null');
  eq(headerDims([1, 2, 3]), null, 'header dims: short garbage is null');
  eq(headerDims(asciiBytes('this is not an image at all')), null, 'header dims: garbage is null');
  eq(headerDims(null), null, 'header dims: null input is null');
  eq(headerDims(undefined), null, 'header dims: undefined input is null');

  const blobFn = blobFnMatch ? blobFnMatch[0] : '';
  ok(blobFn.indexOf('arrayBuffer') >= 0 && blobFn.indexOf('R.imageHeaderDims') >= 0 && blobFn.indexOf('R.imageDimsAcceptable') >= 0,
     'pixel cap wiring: blobToSource reads header bytes and applies imageDimsAcceptable');
  ok(blobFn.indexOf('256 * 1024') >= 0 && blobFn.indexOf('blob.slice') >= 0,
     'pixel cap wiring: blobToSource caps the non-JPEG pre-decode header read at 256 KiB');
  ok(blobFn.indexOf("rekaiImageRejectionKey = 'imageRejectedTooLarge'") >= 0,
     'pixel cap wiring: oversized decoded dimensions surface through the existing too-large rejection key');
  ok(blobFn.indexOf('decode()') >= 0 && blobFn.indexOf("typeof head.arrayBuffer !== 'function'") >= 0,
     'pixel cap wiring: missing arrayBuffer falls back to the legacy decode path');
  ok(/if \(!got && !sharedImageRejectionShown\) showError\(t\('sharedFailed'\)\)/.test(html),
     'pixel cap wiring: shared intake does not overwrite a shown pixel rejection with the generic share error');
  ok(/var detail = e && e\.rekaiImageRejectionKey \? t\(e\.rekaiImageRejectionKey\)/.test(html),
     'pixel cap wiring: direct intake displays the existing localized rejection key');
}

/* ---- share intake image size cap ---- */
{
  eq(R.MAX_SHARE_IMAGE_BYTES, 20 * 1024 * 1024, 'share image cap: 20 MiB');
  const sharedImage = function (size, type) { return { size: size, type: type }; };
  ok(R.shareImageAcceptable(sharedImage(1, 'image/png')), 'share image cap: minimal image accepted');
  ok(R.shareImageAcceptable(sharedImage(R.MAX_SHARE_IMAGE_BYTES, 'image/png')), 'share image cap: exact cap accepted');
  ok(!R.shareImageAcceptable(sharedImage(0, 'image/png')), 'share image cap: zero rejected');
  ok(!R.shareImageAcceptable(sharedImage(R.MAX_SHARE_IMAGE_BYTES + 1, 'image/png')), 'share image cap: cap + 1 rejected');
  ok(!R.shareImageAcceptable(sharedImage(1, 'text/plain')), 'share image cap: non-image type rejected');
  ok(!R.shareImageAcceptable(sharedImage('1', 'image/png')), 'share image cap: non-numeric size rejected');
  ok(!R.shareImageAcceptable(null), 'share image cap: null rejected');
}

/* ---- direct image intake: picker and paste reach the same capped entry ---- */
{
  ok(/els\.fileInput\.addEventListener\('change', function \(\) \{\s*if \(els\.fileInput\.files && els\.fileInput\.files\[0\]\) takeImageBlob\(els\.fileInput\.files\[0\]\);/.test(html),
     'direct intake: file picker feeds takeImageBlob');
  ok(/if \(f\) \{ takeImageBlob\(f\); ev\.preventDefault\(\); \}/.test(html),
     'direct intake: paste feeds takeImageBlob');
  ok(/function takeImageBlob\(blob\) \{\s*if \(!R\.shareImageAcceptable\(blob\)\) \{\s*showError\(t\('imageFailed'\) \+ t\(imageRejectionKey\(blob\)\)\);\s*return;\s*\}\s*blobToSource\(blob\)/.test(html),
     'direct intake: takeImageBlob rejects unacceptable blobs before decoding');
}

/* ---- service worker behavior: shell cache and share metadata bounds ---- */
function loadSwHarness(fetchImpl) {
  const swPath = path.join(__dirname, '..', 'sw.js');
  const sw = fs.readFileSync(swPath, 'utf8');
  const listeners = {};
  const puts = [];
  const cache = {
    put(req, res) {
      puts.push({ url: typeof req === 'string' ? req : req.url, body: res && res.body });
      return Promise.resolve(true);
    },
    delete() { return Promise.resolve(true); },
    match() { return Promise.resolve(null); }
  };
  function MockResponse(body, options) {
    this.body = body;
    this.options = options;
  }
  MockResponse.redirect = function (url, status) { return { redirectedTo: url, status: status }; };
  const context = {
    URL: URL,
    Promise: Promise,
    Error: Error,
    JSON: JSON,
    Object: Object,
    caches: {
      open() { return Promise.resolve(cache); },
      keys() { return Promise.resolve([]); },
      delete() { return Promise.resolve(true); },
      match() { return Promise.resolve(null); }
    },
    fetch: fetchImpl,
    Response: MockResponse,
    console: console
  };
  context.self = {
    location: new URL('https://app.example/'),
    registration: { scope: 'https://app.example/' },
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting() { return Promise.resolve(); },
    clients: { claim() { return Promise.resolve(); } }
  };
  vm.runInNewContext(sw, context, { filename: 'sw.js' });
  return { listeners: listeners, puts: puts };
}
function triggerSwFetch(harness, req) {
  let response = null;
  harness.listeners.fetch({
    request: req,
    respondWith(p) { response = p; }
  });
  return Promise.resolve(response);
}
function flushSwAsync() { return new Promise(function (resolve) { setTimeout(resolve, 0); }); }

pending.push((async function () {
  const okResponse = { ok: true, clone() { return { ok: true }; } };
  const harness = loadSwHarness(function () { return Promise.resolve(okResponse); });
  await triggerSwFetch(harness, { url: 'https://app.example/index.html', method: 'GET', mode: 'navigate' });
  await flushSwAsync();
  await triggerSwFetch(harness, { url: 'https://app.example/api/models', method: 'GET', mode: 'cors' });
  await flushSwAsync();
  await triggerSwFetch(harness, { url: 'https://app.example/index.html?unchecked=1', method: 'GET', mode: 'navigate' });
  await flushSwAsync();
  eq(harness.puts.map(function (p) { return p.url; }), ['https://app.example/index.html'],
     'sw shell cache: only the exact shell URLs are persisted');
})());

pending.push((async function () {
  const harness = loadSwHarness(function () { return Promise.resolve({ ok: false, clone() { return this; } }); });
  const fields = {
    title: 't'.repeat(1999) + '😀' + 't'.repeat(4000),
    text: 'x'.repeat(5000),
    url: 'u'.repeat(5000)
  };
  const expected = R.sharedQuestionText(fields);
  await triggerSwFetch(harness, {
    url: 'https://app.example/share-target',
    method: 'POST',
    formData() {
      return Promise.resolve({
        get(k) { return Object.prototype.hasOwnProperty.call(fields, k) ? fields[k] : null; }
      });
    }
  });
  eq(harness.puts.length, 1, 'sw share metadata: text-only share stores one inbox entry');
  if (harness.puts.length === 1) {
    ok(harness.puts[0].body.length <= R.SHARE_QUESTION_MAX + 64,
       'sw share metadata: cached text is bounded even when the shared fields are huge (got ' + harness.puts[0].body.length + ')');
    const stored = JSON.parse(harness.puts[0].body);
    eq(R.sharedQuestionText(stored), expected,
       'sw share metadata: bounding the cache preserves the exact visible prefill');
  }
})());

/* ---- share intake: service worker contract ---- */
{
  const swPath = path.join(__dirname, '..', 'sw.js');
  ok(fs.existsSync(swPath), 'sw.js exists');
  const sw = fs.readFileSync(swPath, 'utf8');
  // The SW and the app must agree on the inbox contract, or shares vanish.
  ok(sw.indexOf("'" + R.SHARE_INBOX_CACHE + "'") >= 0, 'sw uses the same inbox cache name as the core');
  ok(sw.indexOf("'" + R.SHARE_IMAGE_KEY + "'") >= 0, 'sw uses the same image key as the core');
  ok(sw.indexOf("'" + R.SHARE_META_KEY + "'") >= 0, 'sw uses the same meta key as the core');
  ok(sw.indexOf("'" + R.SHARE_ACTION_SUFFIX + "'") >= 0, 'sw matches the same action suffix as the core');
  const capMatch = sw.match(/var MAX_SHARE_IMAGE_BYTES = ([0-9]+) \* ([0-9]+) \* ([0-9]+);/);
  ok(capMatch && Number(capMatch[1]) * Number(capMatch[2]) * Number(capMatch[3]) === R.MAX_SHARE_IMAGE_BYTES,
     'sw uses the same share image byte cap as the core');
  ok(/file\.size <= MAX_SHARE_IMAGE_BYTES/.test(sw), 'sw enforces the share image byte cap');
  const questionCapMatch = sw.match(/var SHARE_QUESTION_MAX = ([0-9]+);/);
  ok(questionCapMatch && Number(questionCapMatch[1]) === R.SHARE_QUESTION_MAX,
     'sw uses the same shared-question text cap as the core');
  ok(/req\.method === 'POST'/.test(sw) && /formData\(\)/.test(sw), 'sw reads the share POST form data');
  ok(/Response\.redirect\(/.test(sw) && /303/.test(sw) && sw.indexOf('index.html?shared=1') >= 0,
     'sw redirects 303 to the app with the shared flag');
  ok(/image\//.test(sw), 'sw checks the shared payload is an image');
  // Activate cleanup must never delete the share inbox (a pending shared image).
  ok(/indexOf\('rekai-shell-'\)/.test(sw), 'sw cleanup is scoped to shell caches only');
  ok(!/https?:\/\//.test(sw), 'sw.js contains no absolute URLs (nothing external is contacted)');
}

/* ---- share intake: app wiring in index.html ---- */
{
  ok(/<link rel="manifest" href="manifest\.webmanifest">/.test(html), 'index.html links the manifest');
  ok(/serviceWorker/.test(html) && /location\.protocol !== 'http:'/.test(html),
     'service worker is registered only over http(s)');
  ok(/consumeShared/.test(html), 'app consumes the share inbox');
  ok(/SHARE_INBOX_CACHE/.test(html), 'app reads the inbox via the shared constant');
  ok(/if \(R\.shareImageAcceptable\(blob\)\)/.test(html), 'consumeShared applies the share image byte cap');
  for (const lang of R.LANGS) {
    ok(R.t(lang, 'sharedImageReady') !== 'sharedImageReady', 'sharedImageReady text in ' + lang);
    ok(R.t(lang, 'sharedFailed') !== 'sharedFailed', 'sharedFailed text in ' + lang);
  }
}

/* ---- screen capture error path: a failed play must not leave capture running ---- */
{
  const captureStart = html.indexOf('function captureScreen');
  const captureEnd = html.indexOf('/* ---------- ask the user', captureStart);
  const captureSource = captureStart >= 0 ? html.slice(captureStart, captureEnd) : '';
  ok(/var stopCapture = function \(\) \{\s*stream\.getTracks\(\)\.forEach[\s\S]{0,120}els\.video\.srcObject = null/.test(captureSource),
     'screen capture wiring: cleanup stops every acquired track and detaches the video');
  ok(/play\(.*\)\.then\(function \(\) \{ return stream; \}, function \(playError\) \{\s*stopCapture\(\);\s*throw playError/.test(captureSource),
     'screen capture wiring: play failure cleans up before surfacing the error');
}

/* ---- cancel an in-flight ask: a user cancel is not a failure ---- */
{
  eq(R.askFailureKind({ name: 'AbortError' }, true), 'canceled', 'ask failure: user cancel wins over abort');
  eq(R.askFailureKind({ name: 'AbortError' }, false), 'timeout', 'ask failure: abort without a user cancel is the timeout');
  eq(R.askFailureKind({ rekaiCode: 'auth' }, false), 'auth', 'ask failure: classified error passes through');
  eq(R.askFailureKind({ rekaiCode: 'auth' }, true), 'canceled', 'ask failure: user cancel wins over an api error');
  eq(R.askFailureKind(new Error('boom'), false), 'network', 'ask failure: plain error is network');
  eq(R.askFailureKind(null, false), 'network', 'ask failure: null is network');
  ok(/id="cancelAskBtn"/.test(html), 'cancel button present');
  ok(/cancelAskBtn\.hidden = !on/.test(html), 'cancel button follows the busy state');
  ok(/addEventListener\('click', cancelAsk\)/.test(html), 'cancel button wired');
  for (const lang of R.LANGS) {
    ok(R.t(lang, 'cancelAsk') !== 'cancelAsk', 'cancelAsk text in ' + lang);
    ok(R.t(lang, 'askCanceled') !== 'askCanceled', 'askCanceled text in ' + lang);
  }
}

Promise.all(pending).then(function () {
  console.log('RekAI tests: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}, function (err) {
  failed++;
  console.error('FAIL: asynchronous test harness (' + (err && err.stack || err) + ')');
  console.log('RekAI tests: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(1);
});
