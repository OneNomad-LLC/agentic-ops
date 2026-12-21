import { ToolError } from "./tool";

interface Span {
  start: number;
  end: number;
}

/** Models write plain quotes, dashes and spaces for the typeset ones in a file. Each is one character, so places stay the same. */
const plain = (value: string) =>
  value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");

function occurrences(text: string, wanted: string): Span[] {
  const found: Span[] = [];
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + wanted.length)) found.push({ start: at, end: at + wanted.length });
  return found;
}

/** Whole lines that differ only in the spaces at their ends. */
function lineOccurrences(text: string, wanted: string): Span[] {
  const loose = (line: string) => plain(line).trimEnd();
  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const whole = wanted.endsWith("\n");
  const expected = (whole ? wanted.slice(0, -1) : wanted).split("\n").map(loose);
  if (expected.every((line) => line === "")) return [];
  const loosened = lines.map(loose);
  const found: Span[] = [];
  for (let i = 0; i + expected.length <= lines.length; i += 1) {
    if (!expected.every((line, k) => loosened[i + k] === line)) continue;
    const last = i + expected.length - 1;
    if (whole && last === lines.length - 1) continue;
    found.push({ start: starts[i]!, end: starts[last]! + lines[last]!.length + (whole ? 1 : 0) });
    i = last;
  }
  return found;
}

/** What to say when the text is not there, so that the next try can work without reading the whole file again. */
function missing(view: string, wanted: string, replacement: string): string {
  if (replacement.trim().length >= 20 && view.includes(replacement)) return "old_text is not in the file, but new_text is. This edit may have been made already.";
  const key = (line: string) => plain(line).replace(/\s+/g, " ").trim();
  const lines = view.split("\n");
  const first = wanted.split("\n").findIndex((line) => key(line).length > 3 && lines.some((other) => key(other) === key(line)));
  if (first === -1) return "old_text is not in the file. Read it again and copy the text exactly.";
  const wantedLines = wanted.split("\n");
  const at = Math.max(0, lines.findIndex((line) => key(line) === key(wantedLines[first]!)) - first);
  const near = lines.slice(at, at + Math.min(12, wantedLines.length)).map((line, i) => `${at + i + 1}: ${line.slice(0, 200)}`);
  return `old_text is not in the file. The closest part is:\n${near.join("\n")}`;
}

/**
 * Replaces text in a file as a model means it: what it was shown has plain line breaks, and it may have typed plain
 * quotes or dropped spaces at the ends of lines. An exact match always goes first, and everything around it stays as it was.
 */
export function replaceText(source: string, oldText: string, newText: string, all: boolean): { text: string; count: number } {
  const lf = (value: string) => value.replaceAll("\r\n", "\n");
  const view = lf(source);
  const wanted = lf(oldText);
  const replacement = lf(newText);
  if (wanted === replacement) throw new ToolError("old_text and new_text are the same.");
  const ways = [() => occurrences(view, wanted), () => occurrences(plain(view), plain(wanted)), () => lineOccurrences(view, wanted)];
  let found: Span[] = [];
  for (const way of ways) if ((found = way()).length > 0) break;
  if (found.length === 0) throw new ToolError(missing(view, wanted, replacement));
  if (found.length > 1 && !all) throw new ToolError(`old_text appears ${found.length} times. Add more around it, or set replace_all.`);

  const breaks = [...source.matchAll(/\r\n/g)].map((match, i) => match.index - i);
  const windows = breaks.length > view.split("\n").length - 1 - breaks.length;
  const inserted = windows ? replacement.replaceAll("\n", "\r\n") : replacement;
  let passed = 0;
  /** Where a place in the view is in the file, which is further on by every carriage return before it. */
  const inSource = (at: number) => {
    while (passed < breaks.length && breaks[passed]! < at) passed += 1;
    return at + passed;
  };
  let text = "";
  let copied = 0;
  for (const { start, end } of found) {
    text += source.slice(copied, inSource(start)) + inserted;
    copied = inSource(end);
  }
  return { text: text + source.slice(copied), count: found.length };
}
