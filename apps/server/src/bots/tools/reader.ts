import { posix } from "node:path";
import { z } from "zod";
import type { CommandResult } from "../../sandbox/computers";
import { ToolError, type ToolContent } from "./tool";

export const MAX_TEXT = 48_000;
const MAX_LINE = 2000;
const DEFAULT_LINES = 2000;
export const MAX_FILE = 5 * 1024 * 1024;
const MAX_PAGES = 5;

export const pagesInput = z.string().regex(/^\d{1,5}(-\d{1,5})?$/).optional().describe(`For a PDF, to see these pages as pictures. One page, or a range of up to ${MAX_PAGES} such as 2-4`);

/** What to read, and how to run a program on a computer that has it at $2. */
export interface Source {
  path: string;
  run(argv: string[]): Promise<CommandResult>;
  /** The start of the file, one byte more than the most that is read, so a longer one can be told. */
  start(bytes: number): Promise<Buffer>;
}

const PICTURES = new Set("png jpg jpeg gif webp heic heif avif bmp tif tiff ico psd".split(" "));
const OFFICE = new Set("docx docm xlsx xlsm pptx pptm".split(" "));

/** Models take four formats, up to 5 MB once encoded, and large pictures only in a smaller size. */
const PICTURE = `
size=$(stat -c %s -- "$2" 2>/dev/null || stat -f %z -- "$2")
if command -v vipsthumbnail >/dev/null; then
  wide=$(vipsheader -f width -- "$2" 2>/dev/null || echo 9999); high=$(vipsheader -f height -- "$2" 2>/dev/null || echo 9999)
  case "$(head -c 12 -- "$2" | od -An -tx1 | tr -d ' \\n')" in 89504e47*|ffd8ff*|47494638*|52494646????????57454250) plain=1;; *) plain=;; esac
  if [ -z "$plain" ] || [ "$size" -gt 3500000 ] || [ "$wide" -gt 2000 ] || [ "$high" -gt 2000 ]; then
    out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
    vipsthumbnail "$2" -s '2000x2000>' -o "$out/seen.jpg[Q=85,background=255]" >&2 && [ -s "$out/seen.jpg" ] && cat "$out/seen.jpg"
    exit
  fi
fi
[ "$size" -le ${MAX_FILE} ] || { echo "That picture is over 5 MB." >&2; exit 1; }
cat -- "$2"`;

const PDF = `command -v pdftotext >/dev/null || { echo "This computer has no program for PDFs." >&2; exit 1; }
pdftotext -layout -- "$2" - | head -c ${MAX_FILE}`;
const PAGE = `pdftoppm -f "$3" -l "$3" -scale-to 1600 -jpeg -singlefile -- "$2"`;

const OFFICE_TEXT = `python3 - "$2" "$1" <<'PY' | head -c ${MAX_FILE}
import re, sys, zipfile
from xml.etree import ElementTree
path, kind = sys.argv[1:]
if kind.startswith("doc"):
    import docx
    from docx.table import Table
    for part in docx.Document(path).iter_inner_content():
        if isinstance(part, Table):
            for row in part.rows: print(" | ".join(cell.text.replace("\\n", " ") for cell in row.cells))
        else:
            style = part.style.name if part.style is not None else ""
            level = re.fullmatch(r"Heading (\\d)", style)
            print("#" * int(level[1]) + " " + part.text if level else ("- " if style.startswith("List") else "") + part.text)
elif kind.startswith("xls"):
    import openpyxl
    for sheet in openpyxl.load_workbook(path, read_only=True, data_only=True):
        print("# Sheet:", sheet.title)
        for row in sheet.iter_rows(values_only=True):
            cells = ["" if value is None else str(value).replace("\\n", " ") for value in row]
            while cells and not cells[-1]: cells.pop()
            print("\\t".join(cells))
else:
    main = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    with zipfile.ZipFile(path) as pack:
        slides = [name for name in pack.namelist() if re.fullmatch(r"ppt/slides/slide\\d+\\.xml", name)]
        for name in sorted(slides, key=lambda name: int(re.search(r"\\d+", name)[0])):
            print("# Slide", re.search(r"\\d+", name)[0])
            for line in ElementTree.fromstring(pack.read(name)).iter(main + "p"):
                text = "".join(run.text or "" for run in line.iter(main + "t"))
                if text.strip(): print(text)
PY
exit \${PIPESTATUS[0]}`;

/** Told by the bytes, because a picture under the wrong name would break the whole conversation. */
function pictureType(bytes: Buffer): string | null {
  const start = bytes.toString("latin1", 0, 12);
  if (start.startsWith("\x89PNG")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("GIF8")) return "image/gif";
  return start.startsWith("RIFF") && start.endsWith("WEBP") ? "image/webp" : null;
}

function textOf(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 8000).includes(0))
    throw new ToolError("That is not text, a picture, a PDF or an Office file. On a computer, bash can take it apart: ffmpeg and ffprobe for video and sound, unzip, tar and 7z for archives, strings or Python for the rest. Pictures taken out of a video can be read here.");
  return bytes.toString();
}

/** Lines with their numbers, and where to go on when that was not all. */
export function numbered(text: string, offset = 1, limit = DEFAULT_LINES): string {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 0) return "(empty file)";
  if (offset > lines.length) throw new ToolError(`The file has ${lines.length} lines.`);
  const part: string[] = [];
  let size = 0;
  for (const [i, line] of lines.slice(offset - 1, offset - 1 + limit).entries()) {
    const shown = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)} [line cut, ${line.length} characters in all]` : line;
    const row = `${offset + i}: ${shown}`;
    if (size + row.length > MAX_TEXT) break;
    size += row.length + 1;
    part.push(row);
  }
  const end = offset - 1 + part.length;
  return part.join("\n") + (end < lines.length ? `\n[lines ${offset} to ${end} of ${lines.length}. Read on with offset ${end + 1}.]` : "");
}

/** Reads a file of any type in the form a model can take: text with numbered lines, or pictures. */
export async function readAny({ path, run, start }: Source, { offset, limit, pages }: { offset?: number; limit?: number; pages?: string }): Promise<string | ToolContent[]> {
  const kind = posix.extname(path).slice(1).toLowerCase();
  const get = async (script: string, ...more: string[]) => {
    const { code, stdout, stderr } = await run(["bash", "-c", `[ -f "$2" ] && [ -r "$2" ] || { echo "Could not read that file." >&2; exit 1; }\n${script}`, "read", kind, path, ...more]);
    if (code !== 0) throw new ToolError(stderr.trim().slice(-1000) || "Could not read that file.");
    return stdout;
  };
  const picture = (bytes: Buffer): ToolContent => {
    const mimeType = pictureType(bytes);
    if (!mimeType) throw new ToolError("That picture could not be opened. It may be broken, or of a type that is not known here.");
    return { type: "image", data: bytes.toString("base64"), mimeType };
  };

  if (PICTURES.has(kind)) return [picture(await get(PICTURE))];
  if (kind === "pdf") {
    if (pages) {
      const [first = 1, last = first] = pages.split("-").map(Number);
      if (last < first || last - first >= MAX_PAGES) throw new ToolError(`Give one page or a range of up to ${MAX_PAGES}, such as 2-4.`);
      const seen: ToolContent[] = [];
      for (let page = first; page <= last; page += 1) seen.push({ type: "text", text: `Page ${page}` }, picture(await get(PAGE, String(page))));
      return seen;
    }
    const parts = (await get(PDF)).toString().split("\f").slice(0, -1);
    if (!parts.some((part) => part.trim())) return `This PDF has ${parts.length} pages and no text in it, so it is probably scanned. Look at it with pages, such as pages "1-${Math.min(MAX_PAGES, Math.max(1, parts.length))}".`;
    return numbered(parts.map((part, i) => `--- page ${i + 1} of ${parts.length} ---\n${part.trimEnd()}`).join("\n"), offset, limit);
  }
  if (OFFICE.has(kind)) return numbered((await get(OFFICE_TEXT)).toString(), offset, limit);
  const bytes = await start(MAX_FILE + 1);
  const text = textOf(bytes);
  if (bytes.length > MAX_FILE) throw new ToolError("That file is over 5 MB. Use bash on a computer to read part of it.");
  return numbered(text, offset, limit);
}

export const READING = "Pictures come back as pictures, including HEIC photos. PDFs and Word, Excel and PowerPoint files come back as text.";
