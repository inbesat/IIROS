import "server-only";

const TOP = ["name", "version", "time", "dist-tags"];
const RELEASE = ["name", "version", "_npmUser", "dependencies", "optionalDependencies", "gitHead", "maintainers", "repository", "scripts"];

function pick(value: unknown, keys: string[]) {
  const source = value as Record<string, unknown>;
  return Object.fromEntries(keys.filter(k => Object.hasOwn(source, k)).map(k => [k, source[k]]));
}
function trim(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const { dist } = value as { dist?: unknown };
  return { ...pick(value, RELEASE), ...(typeof dist === "object" && dist && { dist: pick(dist, ["tarball", "attestations"]) }) };
}

/**
 * Reads an npm record in pieces and keeps only the fields the checks use.
 * Records of popular packages pass 30 MiB, and parsing one whole could use up a small server's memory.
 */
export function npmReader() {
  const top: [string, unknown][] = [];
  const versions: [string, unknown][] = [];
  let piece = "";
  let depth = 0;
  // 1 while reading fields of the record, 2 inside its list of versions.
  let level = 1;
  let quoted = false;
  let escaped = false;
  let done = false;

  function flush(text: string) {
    if (!text.trim()) return;
    for (const [key, value] of Object.entries(JSON.parse("{" + text + "}") as object)) {
      if (level === 2) versions.push([key, trim(value)]);
      else if (TOP.includes(key)) top.push([key, value]);
    }
  }
  return {
    push(text: string) {
      let from = 0;
      const take = (to: number) => { const all = piece + text.slice(from, to); piece = ""; from = to + 1; return all; };
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === 92) escaped = true;
          else if (c === 34) quoted = false;
        } else if (c === 34) quoted = true;
        else if (c === 44 && depth === level) flush(take(i));
        else if (c === 123 || c === 91) {
          if (depth === 0) {
            if (done || c === 91 || take(i).trim()) throw Error();
          } else if (depth === 1 && level === 1 && c === 123 && /^\s*"versions"\s*:\s*$/.test(piece + text.slice(from, Math.min(i, from + 64)))
            && i - from < 64) {
            take(i);
            level = 2;
          }
          depth++;
        } else if (c === 125 || c === 93) {
          if (depth === level) {
            if (c === 93) throw Error();
            flush(take(i));
            if (level === 2) { level = 1; top.push(["versions", null]); }
            else done = true;
          }
          if (--depth < 0) throw Error();
        }
      }
      piece += text.slice(from);
    },
    end(): Record<string, unknown> {
      if (!done || depth || quoted || piece.trim()) throw Error();
      return Object.fromEntries(top.map(([k, v]) => [k, k === "versions" ? Object.fromEntries(versions) : v]));
    },
  };
}
