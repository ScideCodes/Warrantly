import assert from 'node:assert/strict';
import { test } from 'node:test';
import { code128, SYMBOLS_FOR_TEST } from './barcode.ts';

test('the symbol table is well formed', () => {
  assert.equal(SYMBOLS_FOR_TEST.length, 106);
  assert.equal(new Set(SYMBOLS_FOR_TEST).size, 106);
  for (const s of SYMBOLS_FOR_TEST) {
    const w = [...s].map(Number);
    assert.equal(w.length, 6, s);
    assert.equal(w.reduce((a, b) => a + b), 11, s);
    assert.equal((w[0] + w[2] + w[4]) % 2, 0, s); // Code 128 bars always cover an even number of modules
  }
});

test('encodes start, data, check symbol and stop', () => {
  // "A": value 33, check = (104 + 33) % 103 = 34
  assert.equal(code128('A')?.join(''), '211214' + '111323' + '131123' + '2331112');
  assert.equal(code128(''), null);
  assert.equal(code128('é'), null);
});
