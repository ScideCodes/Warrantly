import makeQr from 'qrcode-generator';

import type { Db } from './db/repo.ts';

// Numeric labels can be decoded for identification, but must never resolve to a reused row.
export const stickerLink = (id: string | number): string =>
  `warrantly://warranty/${typeof id === 'number' || id.startsWith('set-') ? id : 'key-' + id}`;
export function stickerId(data: string): number | string | null {
  const match = /^warrantly:\/\/warranty\/(\d+|(?:key|set)-[a-f0-9]{32})$/.exec(data.trim());
  return !match ? null : /^\d+$/.test(match[1]) ? Number(match[1]) : match[1];
}
export async function resolveSticker(db: Db, code: string | number | null): Promise<number | null> {
  if (typeof code !== 'string' || !/^(?:key|set)-[a-f0-9]{32}$/.test(code)) return null;
  const query = code.startsWith('set-')
    ? 'SELECT w.id FROM warranties w JOIN bundles b ON b.id=w.bundle_id WHERE b.public_id=? AND w.deleted_at IS NULL ORDER BY w.id LIMIT 1'
    : 'SELECT id FROM warranties WHERE public_id=? AND deleted_at IS NULL';
  return (await db.getFirstAsync<{ id: number }>(query, [code.slice(4)]))?.id ?? null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function stickerHtml(id: string | number, product: string, endLine: string, hint: string): string {
  const qr = makeQr(0, 'M');
  qr.addData(stickerLink(id));
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  // One 50 mm label with a cut line, at the top left so it fits sticker sheets and plain paper alike.
  return `<html><body style="margin:12mm;font-family:sans-serif">
<div style="width:50mm;padding:4mm;border:0.3mm dashed #999;border-radius:3mm;text-align:center">
<div style="width:34mm;height:34mm;margin:0 auto">${svg.replace('<svg', '<svg width="100%" height="100%"')}</div>
<div style="font-size:11pt;font-weight:600;margin-top:2mm;overflow-wrap:anywhere">${esc(product)}</div>
<div style="font-size:9pt;margin-top:1mm">${esc(endLine)}</div>
<div style="font-size:7pt;color:#555;margin-top:1mm">${esc(hint)}</div>
</div></body></html>`;
}
