import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import { useSnapshot } from "../../hooks/useSnapshot";
import { isFileLink, linkedFile, listedFile, viewUrl, type Shelf } from "../../lib/files";
import { FileLink } from "./FileLink";

const SECTION = "section-";

/** The HTML that people put in Markdown shows as on GitHub, by GitHub's own list of what is safe. */
const rehype = [rehypeRaw, rehypeSanitize, [rehypeSlug, { prefix: SECTION }], [rehypeHighlight, { detect: false }]] as NonNullable<Parameters<typeof ReactMarkdown>[0]["rehypePlugins"]>;

/** Settings at the top of a file, between two lines of dashes, are shown as what they are. */
const withFrontMatter = (text: string) => text.replace(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/, "```yaml\n$1\n```\n");

/** Pictures come only from the bot's own folder. One from elsewhere is a link, so that a document cannot report that it was opened. */
function Picture({ shelf, from, src, alt }: { shelf: Shelf; from: string; src: string; alt: string }) {
  const file = isFileLink(src) ? linkedFile(useSnapshot(), shelf, from, src) : undefined;
  const url = file && listedFile(file).url;
  if (url) return <img src={viewUrl(url)} alt={alt} loading="lazy" />;
  if (isFileLink(src)) return <span title={src}>{alt || src}</span>;
  return (
    <a href={src} target="_blank" rel="noreferrer noopener">
      {alt || "Image"}
    </a>
  );
}

/** Code with its colors, by the language its name ends with. A language this does not know stays plain. */
export function Code({ text, path }: { text: string; path: string }) {
  const fence = "`".repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return (
    <ReactMarkdown rehypePlugins={[[rehypeHighlight, { detect: false }]]} components={{ pre: ({ children }) => <>{children}</>, code: ({ children }) => <>{children}</> }}>
      {`${fence}${path.slice(path.lastIndexOf(".") + 1).toLowerCase()}\n${text}\n${fence}`}
    </ReactMarkdown>
  );
}

/** A Markdown file as a document. */
export default function Document({ text, path, shelf }: { text: string; path: string; shelf: Shelf }) {
  return (
    <div className="prose-doc">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={rehype}
        components={{
          a: ({ href = "", children }) => {
            if (href.startsWith("#"))
              return (
                <a
                  href={href}
                  onClick={(event) => {
                    // The address holds the open page, so it stays as it is.
                    event.preventDefault();
                    const id = SECTION + decodeURIComponent(href.slice(1)).replace(/^user-content-/, "");
                    event.currentTarget.closest(".prose-doc")?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth" });
                  }}
                >
                  {children}
                </a>
              );
            if (isFileLink(href))
              return (
                <FileLink shelf={shelf} from={path} href={href}>
                  {children}
                </FileLink>
              );
            return (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            );
          },
          img: ({ src, alt }) => (typeof src === "string" ? <Picture shelf={shelf} from={path} src={src} alt={alt ?? ""} /> : null),
        }}
      >
        {withFrontMatter(text)}
      </ReactMarkdown>
    </div>
  );
}
