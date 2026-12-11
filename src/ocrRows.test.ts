import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ocrRows } from './ocrRows.ts';
import { parseScanText } from './parser/scan.ts';

const at = (text: string, left: number, top: number) => ({ text, left, top, right: left + 200, bottom: top + 30 });

test('ocrRows puts a price column back beside its names', () => {
  // The order ML Kit gives: the left block, then the right block. The right column sits a little lower (tilt).
  const rows = ocrRows([
    at('SAMSUNG UE55CU7172 TV', 40, 100),
    at('HDMI KÁBEL 2M', 40, 140),
    at('ÖSSZESEN:', 40, 180),
    at('149 990 Ft', 600, 108),
    at('3 990 Ft', 600, 148),
    at('153 980 Ft', 600, 188),
  ]);
  assert.deepEqual(rows, ['SAMSUNG UE55CU7172 TV  149 990 Ft', 'HDMI KÁBEL 2M  3 990 Ft', 'ÖSSZESEN:  153 980 Ft']);
  const found = parseScanText(rows.join('\n'), '2026-12-11');
  assert.equal(found.productName, 'SAMSUNG UE55CU7172 TV');
  assert.equal(found.price, 153980);
});

test('ocrRows handles an empty page', () => assert.deepEqual(ocrRows([]), []));
