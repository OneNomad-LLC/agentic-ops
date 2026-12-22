/** Rows of a CSV file. The separator is the one its first line has most of. */
export function parseTable(text: string, given?: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const separator = given ?? [",", ";", "\t"].reduce((best, next) => (first.split(next).length > first.split(best).length ? next : best));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') cell += source[++i];
      else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      rows.push([...row, cell.replace(/\r$/, "")]);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((entry) => entry.some(Boolean));
}
