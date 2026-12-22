import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../../lib/cn";
import { isFileLink, type Shelf } from "../../lib/files";
import { FileLink } from "../files/FileLink";

const plugins = [remarkGfm];

/** What a bot wrote. Images are shown as links, so a page a bot read cannot make this browser fetch anything. */
export function Markdown({ children, className, shelf }: { children: string; className?: string; /** Where the files it links to are. */ shelf?: Shelf }) {
  return (
    <div className={cn("prose-chat", className)}>
      <ReactMarkdown
        remarkPlugins={plugins}
        components={{
          a: ({ href, children: label }) =>
            shelf && href && isFileLink(href) ? (
              <FileLink shelf={shelf} href={href}>
                {label}
              </FileLink>
            ) : (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {label}
              </a>
            ),
          img: ({ src, alt }) => (
            <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer noopener">
              {alt || "Image"}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
