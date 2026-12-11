import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fontFor } from './fonts.ts';

test('each weight maps to its Sora file; a set family is left alone', () => {
  assert.equal(fontFor(undefined)?.fontFamily, 'Sora_400Regular');
  assert.equal(fontFor({ fontWeight: '600' })?.fontFamily, 'Sora_600SemiBold');
  assert.equal(fontFor({ fontWeight: 'bold' })?.fontFamily, 'Sora_700Bold');
  assert.equal(fontFor({ fontFamily: 'monospace' }), undefined);
});
