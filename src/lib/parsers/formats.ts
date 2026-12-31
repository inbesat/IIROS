import type { Json } from "./collector.ts";

/*
 * Small readers for the subset of YAML and TOML that package managers write. They are not general parsers.
 * Anything they do not recognise throws, so a damaged file is reported instead of half read. Callers replace
 * the error, because its message must not quote the file.
 */
const table = (): Json => Object.create(null);

function unquote(value: string): string {
  if (value.startsWith('"')) return String(JSON.parse(value));
  if (!value.startsWith("'")) return value;
  if (value.length < 2 || !value.endsWith("'")) throw new Error();
  return value.slice(1, -1).replaceAll("''", "'");
}

const quoted = /^(?:"[^"\\]*(?:\\.[^"\\]*)*"|'[^']*(?:''[^']*)*')/;
/** Splits "key: value", or "key value" in Yarn 1. */
function pair(line: string, separator: ": " | " "): [key: string, value: string] {
  const at = quoted.exec(line)?.[0].length ?? line.indexOf(separator);
  if (at < 1 || !line.startsWith(separator, at)) throw new Error();
  return [unquote(line.slice(0, at)), line.slice(at + separator.length).trim()];
}

/**
 * Reads nested maps by indentation. Lists and block text are skipped, and inline maps stay as text.
 * Yarn 1 headings hold several keys, so they are returned as written.
 */
export function readIndented(content: string, format: "yaml" | "yarn 1"): Json {
  const yaml = format === "yaml";
  const root = table();
  const open = [{ indent: -1, node: root }];
  let ignoreBelow = Infinity;
  // YAML writes a very long key as "? key" followed by ":" on the next line.
  const lines = yaml ? content.replace(/^( *)\? (.+?)\r?\n\1:[ ]?/gm, "$1$2:\n$1  ") : content;
  for (const raw of lines.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const indent = raw.search(/\S/);
    if (indent > ignoreBelow) continue;
    ignoreBelow = Infinity;
    while (open[open.length - 1].indent >= indent) open.pop();
    const { node } = open[open.length - 1];
    if (yaml && (line === "-" || line.startsWith("- "))) { ignoreBelow = indent; continue; }
    if (line.endsWith(":")) {
      const child = table();
      node[yaml ? unquote(line.slice(0, -1)) : line.slice(0, -1)] = child;
      open.push({ indent, node: child });
      continue;
    }
    const [key, value] = pair(line, yaml ? ": " : " ");
    if (!yaml || !/^[|>]/.test(value)) node[key] = unquote(value);
    ignoreBelow = indent;
  }
  return root;
}

const blank = /(?:\s+|#.*)*/y;
const lineEnd = /[ \t]*(?:#.*)?(?:\r?\n|$)/y;
const bareKey = /[\w-]+/y;
const strings = /"""[^]*?"""|'''[^]*?'''|"[^"\\\n]*(?:\\.[^"\\\n]*)*"|'[^'\n]*'/y;
const literal = /[^\s,\]}#"'[{]+/y;

/** Numbers, dates and booleans stay as text, because no caller needs them. */
export function readToml(content: string): Json {
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(content)?.[0] ?? null;
    if (found !== null) at += found.length;
    return found;
  };
  const has = (token: string) => {
    if (!content.startsWith(token, at)) return false;
    at += token.length;
    return true;
  };
  const expect = (token: string) => { if (!has(token)) throw new Error(); };
  const plain = (token: string) => {
    const size = /^("""|''')/.test(token) ? 3 : 1;
    if (size === 1 && token.startsWith('"')) try { return String(JSON.parse(token)); } catch { /* TOML allows more escapes. */ }
    return token.slice(size, -size);
  };
  const path = () => {
    const parts: string[] = [];
    do {
      take(/[ \t]*/y);
      const text = take(strings);
      const part = text === null ? take(bareKey) : plain(text);
      if (part === null) throw new Error();
      parts.push(part);
      take(/[ \t]*/y);
    } while (has("."));
    return parts;
  };
  const descend = (from: Json, parts: string[]) => parts.reduce((node, part) => {
    const next = node[part] ??= table();
    const inner: unknown = Array.isArray(next) ? next.at(-1) : next;
    if (typeof inner !== "object" || inner === null) throw new Error();
    return inner as Json;
  }, from);
  const assign = (to: Json, depth: number) => {
    const parts = path();
    expect("=");
    take(/[ \t]*/y);
    const parent = descend(to, parts.slice(0, -1));
    parent[parts[parts.length - 1]] = value(depth);
  };
  const value = (depth: number): unknown => {
    if (depth > 20) throw new Error();
    const text = take(strings);
    if (text !== null) return plain(text);
    const array = has("[");
    if (!array && !has("{")) {
      const word = take(literal);
      if (word === null) throw new Error();
      return word;
    }
    const list: unknown[] = [];
    const map = table();
    const close = array ? "]" : "}";
    for (take(blank); !has(close); take(blank)) {
      if (array) list.push(value(depth + 1));
      else assign(map, depth + 1);
      take(blank);
      if (!has(",")) { expect(close); break; }
    }
    return array ? list : map;
  };

  const root = table();
  let current = root;
  for (take(blank); at < content.length; take(blank)) {
    if (has("[[")) {
      const parts = path();
      expect("]]");
      const parent = descend(root, parts.slice(0, -1));
      const list = parent[parts[parts.length - 1]] ??= [];
      if (!Array.isArray(list)) throw new Error();
      list.push(current = table());
    } else if (has("[")) {
      current = descend(root, path());
      expect("]");
    } else assign(current, 0);
    if (take(lineEnd) === null) throw new Error();
  }
  return root;
}
