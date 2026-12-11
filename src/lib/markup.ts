/**
 * Showcase output markup, as goatty-plugin writes it: the 16 ANSI color
 * names as tags (`<red>`, `<bright-blue>`), `<b> <dim> <i> <u>`, and
 * `&lt; &gt; &amp;`. It becomes escaped text in `<span>`s with classes,
 * never raw HTML. Like goatty's own reader it is lenient: a tag it doesn't
 * know shows as the text it is, and open tags close at the end, so a newer
 * showcase never fails the build.
 */
import { escapeHtml } from "@/lib/html";

export const COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

const STYLES = ["b", "dim", "i", "u"] as const;

export interface Span {
  text: string;
  /** `ansi-red`, `ansi-b`, …: classes in global.css. */
  classes: string[];
}

export type Line = Span[];

function tagClass(name: string): string | null {
  if ((STYLES as readonly string[]).includes(name)) return `ansi-${name}`;
  const base = name.startsWith("bright-") ? name.slice(7) : name;
  if ((COLORS as readonly string[]).includes(base)) return `ansi-${name}`;
  return null;
}

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

/** Lines of styled spans. One trailing newline (TOML's `"""`) is dropped. */
export function parseMarkup(source: string): Line[] {
  const text = source.endsWith("\n") ? source.slice(0, -1) : source;
  const lines: Line[] = [[]];
  const stack: { name: string; cls: string }[] = [];
  let buf = "";

  const classes = () => {
    // The innermost color wins, like nested SGR codes.
    const color = stack.findLast((t) => !t.cls.match(/^ansi-(b|dim|i|u)$/));
    const styles = stack
      .filter((t) => t.cls.match(/^ansi-(b|dim|i|u)$/))
      .map((t) => t.cls);
    return [...new Set([...(color ? [color.cls] : []), ...styles])];
  };
  const flush = () => {
    if (!buf) return;
    lines[lines.length - 1].push({ text: buf, classes: classes() });
    buf = "";
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\n") {
      flush();
      lines.push([]);
      i++;
      continue;
    }
    if (c === "<") {
      const end = text.indexOf(">", i);
      const inner = end === -1 ? null : text.slice(i + 1, end);
      const closing = inner?.startsWith("/") ?? false;
      const name = inner === null ? null : closing ? inner.slice(1) : inner;
      const cls = name === null ? null : tagClass(name);
      if (inner !== null && name !== null && cls) {
        if (closing) {
          const at = stack.findLastIndex((t) => t.name === name);
          if (at !== -1) {
            flush();
            stack.length = at;
          }
        } else {
          flush();
          stack.push({ name, cls });
        }
        i = end + 1;
        continue;
      }
      buf += "<";
      i++;
      continue;
    }
    if (c === "&") {
      const entity = Object.keys(ENTITIES).find((e) => text.startsWith(e, i));
      if (entity) {
        buf += ENTITIES[entity];
        i += entity.length;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return lines;
}

/** One line as HTML: escaped text, styled spans. */
export function lineHtml(line: Line): string {
  return line
    .map((s) =>
      s.classes.length
        ? `<span class="${s.classes.join(" ")}">${escapeHtml(s.text)}</span>`
        : escapeHtml(s.text),
    )
    .join("");
}

/** The plain text of some lines, e.g. for the font subset. */
export function plainText(lines: Line[]): string {
  return lines.map((l) => l.map((s) => s.text).join("")).join("\n");
}
