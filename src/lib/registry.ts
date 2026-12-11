/**
 * Build-time view of the official plugin registry, for the plugin gallery.
 *
 * Everything here comes from goatty-registry; nothing about a plugin is kept
 * in this repository. At build time this reads the signed `index.json`,
 * picks each plugin's newest published version and reads its `plugin.toml`
 * (what it is, installs, aliases, settings), plus its `showcase.toml` when
 * the index pins one (its gallery group and examples with real output).
 * Every file is checked against the sha256 the index pins for it, so the
 * site shows exactly what goatty would offer.
 *
 * Set GOATTY_REGISTRY_DIR to a local checkout to build offline; otherwise the
 * registry's `main` branch is read from GitHub. A failed read fails the build
 * rather than shipping an empty gallery.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "smol-toml";
import { escapeHtml, inlineCode } from "@/lib/html";
import { type Line, parseMarkup, plainText } from "@/lib/markup";

export { escapeHtml, inlineCode };

export const REGISTRY_REPO = "https://github.com/goatty-dev/goatty-registry";
const RAW_BASE =
  "https://raw.githubusercontent.com/goatty-dev/goatty-registry/main";

export type Os = "linux" | "macos" | "windows";
export const ALL_OS: readonly Os[] = ["linux", "macos", "windows"];
export const OS_LABEL: Record<Os, string> = {
  linux: "Linux",
  macos: "macOS",
  windows: "Windows",
};

export interface PluginAlias {
  name: string;
  description: string;
}

/** One `[[example]]` of a plugin's showcase. */
export interface Example {
  /** What you type. */
  type?: string;
  /** A key combination instead, e.g. "Ctrl+R". */
  keys?: string;
  /** What it does, shown as a comment. */
  does?: string;
  /** What the terminal prints back. */
  output: Line[];
  /** Show the typed command as an unknown command. */
  fails: boolean;
}

export interface Plugin {
  id: string;
  name: string;
  summary: string;
  /** Plain text; inline `code` spans are kept as backticks. */
  description: string;
  homepage: string;
  keywords: string[];
  /** The plugin's own version, e.g. "1.2.0". */
  version: string;
  group: GroupId;
  os: Os[];
  /** Programs goatty downloads for this plugin, e.g. "eza 0.23.5". */
  installs: string[];
  /** Program names the plugin puts on PATH. */
  bins: string[];
  /** Commands it relies on and doesn't install, e.g. "docker". */
  usesYours: string[];
  /** Other plugins installed along with it. */
  withPlugins: string[];
  aliases: PluginAlias[];
  /** Command palette entries (Ctrl+Shift+P). */
  paletteCommands: string[];
  /** Snippets (Ctrl+Shift+S). */
  snippets: string[];
  /** Setting labels, everyday ones first. */
  settings: string[];
  /** From its showcase.toml; empty without one. */
  examples: Example[];
  manifestUrl: string;
  goattyLink: string;
}

/*
 * Gallery sections, the same ids and labels as goatty's own
 * (`goatty_plugin::showcase::GROUPS`). A plugin says which one it's in with
 * its showcase's `group`; without a showcase, or with a group this list
 * doesn't know yet, it goes under "More tools".
 */
export const GROUPS = [
  { id: "files", label: "Files & search" },
  { id: "git", label: "Git & projects" },
  { id: "languages", label: "Languages" },
  { id: "data", label: "Data, APIs & cloud" },
  { id: "shell", label: "Shell helpers" },
  { id: "system", label: "System & network" },
  { id: "more", label: "More tools" },
] as const;

export type GroupId = (typeof GROUPS)[number]["id"];

function groupOf(id: string | undefined): GroupId {
  const known = GROUPS.find((g) => g.id === id && g.id !== "more");
  return known ? known.id : "more";
}

interface IndexVersion {
  files: Record<string, string>;
  yanked?: boolean;
  os?: string[];
}

interface IndexFile {
  sequence: number;
  plugins: Record<
    string,
    {
      name: string;
      keywords?: string[];
      /** The showcase's group (goatty 0.5 and later). */
      group?: string;
      /** sha256 of plugins/<id>/showcase.toml. */
      showcase?: string;
      versions: Record<string, IndexVersion>;
    }
  >;
}

// showcase.toml, as far as the gallery reads it. Unknown fields are ignored.
interface ShowcaseFile {
  group?: string;
  example?: {
    type?: string;
    keys?: string;
    does?: string;
    output?: string;
    fails?: boolean;
  }[];
}

// Only the manifest fields the gallery reads.
interface Manifest {
  id: string;
  name: string;
  version: string;
  summary: string;
  description?: string;
  homepage?: string;
  keywords?: string[];
  compat?: { os?: string[] };
  requires?: { commands?: string[]; plugins?: string[] };
  package?: { id: string; version?: string; bin?: string[] }[];
  setting?: { label: string; advanced?: boolean }[];
  alias?: { name: string; description?: string }[];
  command?: { title: string }[];
  snippet?: { title: string }[];
}

async function readRegistryFile(path: string): Promise<string> {
  const dir = process.env.GOATTY_REGISTRY_DIR;
  if (dir) return readFile(join(dir, path), "utf8");

  const url = `${RAW_BASE}/${path}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not read ${url} for the plugin gallery`, {
    cause: lastError,
  });
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

const isOs = (value: string): value is Os =>
  (ALL_OS as readonly string[]).includes(value);

/** Collapse a TOML multi-line string into one paragraph. */
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** A file of the registry, checked against the sha256 the index pins. */
async function readPinned(path: string, expected: string): Promise<string> {
  const text = await readRegistryFile(path);
  const actual = sha256(text);
  if (actual !== expected) {
    throw new Error(
      `${path} does not match the sha256 in the registry index (${actual} != ${expected})`,
    );
  }
  return text;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

async function loadExamples(
  id: string,
  entry: IndexFile["plugins"][string],
): Promise<Example[]> {
  if (!entry.showcase) return [];
  const text = await readPinned(`plugins/${id}/showcase.toml`, entry.showcase);
  const file = parse(text) as unknown as ShowcaseFile;
  return (Array.isArray(file.example) ? file.example : [])
    .map((e) => ({
      type: str(e.type),
      keys: str(e.type) ? undefined : str(e.keys),
      does: str(e.does),
      output: str(e.output) ? parseMarkup(e.output as string) : [],
      fails: e.fails === true,
    }))
    .filter((e) => e.type || e.keys);
}

async function loadPlugin(
  id: string,
  entry: IndexFile["plugins"][string],
): Promise<Plugin | null> {
  const versions = Object.keys(entry.versions)
    .filter((v) => !entry.versions[v].yanked)
    .sort(compareVersions);
  const version = versions.at(-1);
  if (!version) return null;

  const path = `plugins/${id}/${version}/plugin.toml`;
  const text = await readPinned(
    path,
    entry.versions[version].files["plugin.toml"],
  );

  const m = parse(text) as unknown as Manifest;
  const os = (m.compat?.os ?? [...ALL_OS]).filter(isOs);
  const packages = m.package ?? [];
  const settings = m.setting ?? [];

  return {
    id,
    name: m.name,
    summary: tidy(m.summary),
    description: tidy(m.description ?? ""),
    homepage: m.homepage ?? "",
    keywords: m.keywords ?? entry.keywords ?? [],
    version,
    group: groupOf(entry.showcase ? entry.group : undefined),
    os: ALL_OS.filter((o) => os.includes(o)),
    installs: packages.map((p) => (p.version ? `${p.id} ${p.version}` : p.id)),
    bins: packages
      .flatMap((p) => p.bin ?? [])
      .map((bin) => bin.split("/").at(-1) ?? bin)
      .filter((bin) => !bin.startsWith("_")),
    usesYours: m.requires?.commands ?? [],
    withPlugins: m.requires?.plugins ?? [],
    aliases: (m.alias ?? []).map((a) => ({
      name: a.name,
      description: a.description ?? "",
    })),
    paletteCommands: (m.command ?? []).map((c) => c.title),
    snippets: (m.snippet ?? []).map((s) => s.title),
    settings: [
      ...settings.filter((s) => !s.advanced),
      ...settings.filter((s) => s.advanced),
    ].map((s) => s.label),
    examples: await loadExamples(id, entry),
    manifestUrl: `${REGISTRY_REPO}/blob/main/${path}`,
    goattyLink: `goatty://plugins/${id}`,
  };
}

export interface Registry {
  /** The index's `sequence`: goes up with every published change. */
  sequence: number;
  /** Every plugin, in gallery order. */
  plugins: Plugin[];
}

let cached: Promise<Registry> | undefined;

/** The official registry as the gallery shows it. */
export function getRegistry(): Promise<Registry> {
  cached ??= (async () => {
    const index = JSON.parse(await readRegistryFile("index.json")) as IndexFile;
    const loaded = await Promise.all(
      Object.entries(index.plugins).map(([id, entry]) => loadPlugin(id, entry)),
    );
    const plugins = loaded.filter((p): p is Plugin => p !== null);
    if (plugins.length === 0) {
      throw new Error("The plugin registry index lists no plugins");
    }
    const rank = (p: Plugin) => GROUPS.findIndex((g) => g.id === p.group);
    plugins.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    return { sequence: index.sequence, plugins };
  })();
  return cached;
}

/** Every plugin in the official registry, in gallery order. */
export async function getPlugins(): Promise<Plugin[]> {
  return (await getRegistry()).plugins;
}

export interface PromptLine {
  /** What you type, e.g. "ll" or "z dots", or the keys, e.g. "Ctrl+R". */
  input: string;
  kind: "cmd" | "keys";
  /** What it does, shown as a comment. */
  note?: string;
  /** What the terminal prints back, on the next lines. */
  output: Line[];
  /** Show the input as a failing command. */
  fails?: boolean;
}

export interface Trigger {
  text: string;
  /** "keys" renders as a key combination, "cmd" as something you type. */
  kind: "cmd" | "keys";
}

function cmd(text: string): Trigger {
  return { text, kind: "cmd" };
}

function keys(text: string): Trigger {
  return { text, kind: "keys" };
}

const exampleLine = (e: Example): PromptLine => ({
  input: e.type ?? e.keys ?? "",
  kind: e.type ? "cmd" : "keys",
  note: e.does,
  output: e.output,
  fails: e.fails,
});

/**
 * Lines for a terminal sample of the plugin: its showcase's examples, or
 * without one, its aliases or programs from the manifest.
 */
export function promptLines(plugin: Plugin, limit = 4): PromptLine[] {
  if (plugin.examples.length) {
    return plugin.examples.slice(0, limit).map(exampleLine);
  }
  if (plugin.aliases.length) {
    return plugin.aliases.slice(0, limit).map((a) => ({
      input: a.name,
      kind: "cmd",
      note: a.description,
      output: [],
    }));
  }
  return plugin.bins
    .slice(0, limit)
    .map((bin) => ({ input: bin, kind: "cmd", output: [] }));
}

/**
 * What a gallery row shows on the right: each example's first word or keys;
 * without a showcase, aliases, else programs, else the palette or snippet
 * shortcut.
 */
export function triggers(plugin: Plugin): Trigger[] {
  if (plugin.examples.length) {
    const seen = new Set<string>();
    const out: Trigger[] = [];
    for (const e of plugin.examples) {
      const t = e.type ? cmd(e.type.split(/\s+/)[0]) : keys(e.keys ?? "");
      if (t.text && !seen.has(t.text)) {
        seen.add(t.text);
        out.push(t);
      }
    }
    return out.slice(0, 3);
  }
  const names = plugin.aliases.length
    ? plugin.aliases.map((a) => a.name)
    : plugin.bins;
  if (names.length) return [...new Set(names)].slice(0, 3).map(cmd);
  if (plugin.paletteCommands.length) return [keys("Ctrl+Shift+P")];
  if (plugin.snippets.length) return [keys("Ctrl+Shift+S")];
  return [];
}

/** Every character the gallery draws in the terminal font. */
export function terminalText(plugins: Plugin[]): string {
  return plugins
    .flatMap((p) => [
      p.id,
      ...promptLines(p, 99).flatMap((l) => [
        l.input,
        l.note ?? "",
        plainText(l.output),
      ]),
      ...triggers(p).map((t) => t.text),
    ])
    .join("\n");
}
