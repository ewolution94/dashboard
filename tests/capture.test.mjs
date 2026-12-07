// The widget's error capture, its pure parts (widget/capture.ts): frames from each browser's stacks,
// the noise left out, the batch and its size, the build. The listeners are checked in a browser
// (plans/error-inbox.md, Phase 2). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOf, CAPTURE, caught, createBatch, frameFile, parseStack } from '../widget/capture.ts';
import { cleanBatch } from '../server/errors.mjs';

const ORIGIN = 'https://pitcher.ewolution.cloud';

test('a frame keeps this page’s own script by path; anyone else’s only by kind', () => {
  assert.equal(frameFile(`${ORIGIN}/assets/index-BxY12abc.js?v=2#x`, ORIGIN), '/assets/index-BxY12abc.js');
  assert.equal(frameFile('chrome-extension://abcdef/content.js', ORIGIN), 'extension');
  assert.equal(frameFile('safari-web-extension://ABC/inject.js', ORIGIN), 'extension');
  assert.equal(frameFile('https://www.youtube.com/s/player.js', ORIGIN), 'other origin');
  assert.equal(frameFile('https://pitcher.ewolution.cloud.evil.example/x.js', ORIGIN), 'other origin');
  assert.equal(frameFile('<anonymous>', ORIGIN), null);
});

test('stacks from Chrome, Safari and Firefox read alike', () => {
  const chrome = `TypeError: Cannot read properties of undefined (reading 'bpm')
    at readTempo (${ORIGIN}/assets/index-BxY12abc.js:1:4211)
    at ${ORIGIN}/assets/index-BxY12abc.js:1:900
    at async Promise.all (index 0)
    at https://www.youtube.com/s/player.js:3:3
    at https://www.youtube.com/s/player.js:4:4
    at chrome-extension://abc/c.js:1:1`;
  assert.deepEqual(parseStack(chrome, ORIGIN), [
    { file: '/assets/index-BxY12abc.js', fn: 'readTempo', line: 1, col: 4211 },
    { file: '/assets/index-BxY12abc.js', line: 1, col: 900 },
    { file: 'other origin' },
    { file: 'extension' },
  ]);
  const safari = `readTempo@${ORIGIN}/assets/index-BxY12abc.js:1:4211
@${ORIGIN}/assets/index-BxY12abc.js:1:900
promiseReactionJob@[native code]`;
  assert.deepEqual(parseStack(safari, ORIGIN), [
    { file: '/assets/index-BxY12abc.js', fn: 'readTempo', line: 1, col: 4211 },
    { file: '/assets/index-BxY12abc.js', line: 1, col: 900 },
  ]);
  const long = Array.from({ length: 30 }, (_, i) => `f${i}@${ORIGIN}/a.js:1:${i}`).join('\n');
  assert.equal(parseStack(long, ORIGIN).length, CAPTURE.frames);
  assert.deepEqual(parseStack(undefined, ORIGIN), []);
});

test('noise is left out: extensions, the empty cross-origin error, ResizeObserver', () => {
  assert.equal(caught('error', null, ORIGIN, { message: 'Script error.' }), null);
  assert.equal(caught('error', null, ORIGIN, { message: 'ResizeObserver loop completed with undelivered notifications.' }), null);
  assert.equal(caught('error', null, ORIGIN, { message: 'x is not defined', filename: 'chrome-extension://abc/c.js' }), null);
  const fromExtension = Object.assign(new Error('boom'), { stack: 'Error: boom\n    at chrome-extension://abc/c.js:1:1' });
  assert.equal(caught('error', fromExtension, ORIGIN), null);
  assert.equal(caught('rejection', undefined, ORIGIN), null);
});

test('an error, a rejection and a script that didn’t load', () => {
  const error = Object.assign(new TypeError("Cannot read properties of undefined (reading 'bpm')"), { stack: `TypeError: x\n    at readTempo (${ORIGIN}/assets/index-BxY12abc.js:1:4211)` });
  assert.deepEqual(caught('error', error, ORIGIN), {
    type: 'error',
    message: "TypeError: Cannot read properties of undefined (reading 'bpm')",
    frames: [{ file: '/assets/index-BxY12abc.js', fn: 'readTempo', line: 1, col: 4211 }],
  });
  assert.equal(caught('rejection', 'no seat', ORIGIN).message, 'Unhandled rejection: no seat');
  assert.equal(caught('rejection', { code: 7 }, ORIGIN).message, 'Unhandled rejection: {"code":7}');
  const chunk = caught('rejection', new TypeError(`Failed to fetch dynamically imported module: ${ORIGIN}/assets/Stage-Qq77ZZ0p.js`), ORIGIN);
  assert.equal(chunk.type, 'chunk');
  assert.equal(caught('rejection', new TypeError('Importing a module script failed.'), ORIGIN).type, 'chunk', 'Safari');
  // An error event without an Error object: the file and line from the event.
  assert.deepEqual(caught('error', null, ORIGIN, { message: 'Uncaught x', filename: `${ORIGIN}/app.js`, lineno: 3, colno: 9 }).frames, [{ file: '/app.js', line: 3, col: 9 }]);
  assert.equal(caught('error', new Error('x'.repeat(1000)), ORIGIN).message.length, CAPTURE.message);
});

test('a batch counts repeats, holds twenty, stays under 16 KB, and Dashboard takes it', () => {
  const batch = createBatch();
  const e = (i) => ({ type: 'error', message: `failure ${i} ${'x'.repeat(280)}`, frames: Array.from({ length: 8 }, (_, j) => ({ file: `/assets/${'m'.repeat(60)}-${j}.js`, fn: 'f'.repeat(80), line: 1, col: j })) });
  batch.add(e(0));
  batch.add(e(0));
  for (let i = 1; i < 40; i++) batch.add(e(i));
  assert.equal(batch.size, CAPTURE.batch);
  const body = batch.take({ path: '/', browser: 'Safari 18 · iOS', online: true, openFor: 4000, version: 'BxY12abc' });
  assert.equal(batch.size, 0);
  assert.ok(Buffer.byteLength(body) <= 16 * 1024, `${Buffer.byteLength(body)} bytes`);
  const parsed = JSON.parse(body);
  assert.equal(parsed.kind, 'errors');
  assert.equal(parsed.errors[0].count, 2);
  assert.ok(parsed.errors.length >= 10, `${parsed.errors.length} kept`);
  const clean = cleanBatch(parsed);
  assert.equal(clean.error, undefined);
  assert.equal(clean.errors[0].count, 2);
  assert.equal(clean.version, 'BxY12abc');
  assert.equal(clean.context.openFor, 4000);
});

test('the build is the hash in the page’s own module script', () => {
  assert.equal(buildOf([`${ORIGIN}/assets/index-BxY12abc.js`], ORIGIN), 'BxY12abc');
  assert.equal(buildOf(['https://cdn.example/x-BxY12abc.js', `${ORIGIN}/main.js`], ORIGIN), null);
});
