import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_STATES,
  emptyReads,
  withStates,
  targetPath,
  targetLabel
} from '../build/page-states.mjs';

// A page as the build writes it, with < escaped inside the data block.
const page = (data) =>
  `<html><head><script type="application/json" id="site-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script></head><body></body></html>`;

const dataOf = (html) =>
  JSON.parse(html.match(/<script[^>]*id="site-data"[^>]*>([\s\S]*?)<\/script>/)[1]);

test('empties only the named reads and keeps the rest of the block', () => {
  const html = page({
    build: { fixture: true },
    reads: { 'A.list': [1, 2], 'B.list': [3] },
    lazy: { x: 1 }
  });
  const data = dataOf(emptyReads(html, ['A.list']));
  assert.deepEqual(data.reads, { 'A.list': [], 'B.list': [3] });
  assert.deepEqual(data.build, { fixture: true });
  assert.deepEqual(data.lazy, { x: 1 });
});

test('adds an empty read the page did not have', () => {
  const data = dataOf(emptyReads(page({ reads: {} }), ['A.list']));
  assert.deepEqual(data.reads, { 'A.list': [] });
});

test('escapes < so a value cannot close the script early', () => {
  const html = emptyReads(page({ reads: { note: '</script><b>' } }), ['A.list']);
  assert.equal(html.match(/<\/script>/g).length, 1);
  assert.equal(dataOf(html).reads.note, '</script><b>');
});

test('leaves a page with no block, or a block that does not parse, unchanged', () => {
  assert.equal(emptyReads('<html></html>', ['A.list']), '<html></html>');
  const broken = '<script id="site-data">{not json</script>';
  assert.equal(emptyReads(broken, ['A.list']), broken);
});

test('adds each state after the routes as built, only for a route that was built', () => {
  const targets = withStates(['/', '/testimonials']);
  assert.equal(targets.length, 3);
  assert.deepEqual(targets.slice(0, 2), ['/', '/testimonials']);
  assert.equal(targetPath(targets[2]), '/testimonials');
  assert.equal(targetLabel(targets[2]), '/testimonials (no reviews)');
  assert.deepEqual(withStates(['/']), ['/']);
});

test('checks Testimonials with no approved reviews, the state the live site is in', () => {
  const state = PAGE_STATES.find((item) => item.route === '/testimonials');
  assert.ok(state);
  assert.deepEqual([...state.empty], ['TestimonialController.getApprovedTestimonials']);
});
