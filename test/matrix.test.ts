import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builds, fixtures } from './fixtures.ts';

// Set by scripts/matrix.mjs: the Pi release this copy of the suite runs against.
const expected = process.env.PI_GALETTE_MATRIX;

test('the matrix runs the Pi release it names, and pi-galette is active on it', { skip: !expected && 'not in check:matrix' }, t => {
  for (const build of builds) {
    assert.equal((build.Pi as { VERSION?: string }).VERSION, expected, `${build.name} is Pi ${expected}`);
    const { dispose, notices } = fixtures(build).install(t);
    assert.equal(typeof dispose, 'function', `${build.name}: active, not fallen back (${notices.join('; ')})`);
    dispose!();
  }
});
