/**
 * The terminal font (JetBrains Mono Nerd Font), subset at build time to the
 * characters the site draws with it: ASCII, the hero terminal's prompt
 * icons, and whatever the plugin showcases use (eza's file icons, box
 * drawing, …). A new icon in a registry showcase is in the font on the next
 * build, with no font update here.
 *
 * The full fonts are Nerd Fonts' release files, pinned by version and sha256
 * and cached in node_modules/.cache. Licensed under the SIL OFL 1.1
 * (public/fonts/JetBrainsMono-OFL.txt).
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import subsetFont from "subset-font";
import { getPlugins, terminalText } from "@/lib/registry";

const NERD_FONTS = "v3.4.0";

export const FONTS = [
  {
    file: "JetBrainsMonoNerdFont-Regular.subset.woff2",
    source: "JetBrainsMonoNerdFont-Regular.ttf",
    url: `https://github.com/ryanoasis/nerd-fonts/raw/${NERD_FONTS}/patched-fonts/JetBrainsMono/Ligatures/Regular/JetBrainsMonoNerdFont-Regular.ttf`,
    sha256: "0ec29a68b539ece7078fc714cebff0c0accb2f4948f8f7963d9f5e86633b12d9",
  },
  {
    file: "JetBrainsMonoNerdFont-Bold.subset.woff2",
    source: "JetBrainsMonoNerdFont-Bold.ttf",
    url: `https://github.com/ryanoasis/nerd-fonts/raw/${NERD_FONTS}/patched-fonts/JetBrainsMono/Ligatures/Bold/JetBrainsMonoNerdFont-Bold.ttf`,
    sha256: "e82e27a7f37c9a0a13cc4e417503a149c6a0280586930772d2ebed803159c864",
  },
] as const;

/*
 * Always in the subset: printable ASCII, and what the hero terminal and the
 * built-in tools list draw (quotes, arrows, the prompt's ❯, git branch and
 * folder icons).
 */
const BASE = String.fromCodePoint(
  ...Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i),
  0xa0,
  0x2018,
  0x2019,
  0x201a,
  0x201b,
  0x201c,
  0x201d,
  0x201e,
  0x201f,
  0x2026,
  0x2190,
  0x2191,
  0x2192,
  0x2193,
  0x276e,
  0x276f,
  0xe0a0,
  0xe7a8,
  0xf017,
  0xf07c,
);

const CACHE = join(process.cwd(), "node_modules", ".cache", "goatty-fonts");

async function source(font: (typeof FONTS)[number]): Promise<Buffer> {
  const path = join(CACHE, `${font.sha256}-${font.source}`);
  const cached = await readFile(path).catch(() => null);
  if (cached) return cached;
  const res = await fetch(font.url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok)
    throw new Error(`Could not download ${font.url}: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== font.sha256) {
    throw new Error(`${font.url} does not match its pinned sha256 (${actual})`);
  }
  await mkdir(CACHE, { recursive: true });
  await writeFile(path, bytes);
  return bytes;
}

/** The characters the subset keeps, sorted and without repeats. */
export async function subsetText(): Promise<string> {
  const text = BASE + terminalText(await getPlugins());
  return [...new Set(text.replace(/\s/g, " "))].sort().join("");
}

/** The subset font `file` (one of FONTS), as WOFF2. */
export async function subset(file: string): Promise<Buffer> {
  const font = FONTS.find((f) => f.file === file);
  if (!font) throw new Error(`No font ${file}`);
  return subsetFont(await source(font), await subsetText(), {
    targetFormat: "woff2",
  });
}
