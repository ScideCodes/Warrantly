// ML Kit groups text into blocks, so on a receipt it often returns every product name first and every price
// after them. These rebuild the printed rows from where each line sits on the page. Pure, tested in Node.
export interface OcrLine {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const middle = (l: OcrLine) => (l.top + l.bottom) / 2;

// Top to bottom; a line joins the row when its middle is within half a line height of the nearest line already
// in it (so a slightly tilted photo still follows the row). Cells are joined with two spaces, which keeps a
// number in one column from reading as the thousands of the next.
export function ocrRows(lines: OcrLine[]): string[] {
  const rows: OcrLine[][] = [];
  for (const line of [...lines].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.find((cells) => {
      const near = cells.reduce((a, b) => (Math.abs(b.left - line.left) < Math.abs(a.left - line.left) ? b : a));
      return Math.abs(middle(near) - middle(line)) < Math.min(near.bottom - near.top, line.bottom - line.top) / 2;
    });
    if (row) row.push(line);
    else rows.push([line]);
  }
  return rows.map((cells) => cells.sort((a, b) => a.left - b.left).map((c) => c.text.trim()).join('  '));
}
