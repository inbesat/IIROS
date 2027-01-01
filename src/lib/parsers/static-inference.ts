import { pythonName } from "./collector.ts";
import type { Dependency } from "../schemas/ports.ts";

/** Redacts likely tokens, keys and inline secrets from evidence snippets. */
export function redactSecrets(input: string): string {
  return input
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g, "[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b((?:api[_-]?key|token|secret|password|passwd|auth)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&;]+)/gi, "$1[REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 260);
}

/** Python 3.12 standard library top-level module names. */
export const PYTHON_STDLIB = new Set([
  "__future__", "abc", "aifc", "argparse", "array", "ast", "asyncio", "atexit", "audioop",
  "base64", "bdb", "binascii", "bisect", "builtins", "bz2", "calendar", "cgi", "cgitb",
  "chunk", "cmath", "cmd", "code", "codecs", "codeop", "collections", "colorsys",
  "compileall", "concurrent", "configparser", "contextlib", "contextvars", "copy", "copyreg",
  "cprofile", "crypt", "csv", "ctypes", "curses", "dataclasses", "datetime", "dbm", "decimal",
  "difflib", "dis", "doctest", "email", "encodings", "ensurepip", "enum", "errno", "faulthandler",
  "fcntl", "filecmp", "fileinput", "fnmatch", "fractions", "ftplib", "functools", "gc", "getopt",
  "getpass", "gettext", "glob", "graphlib", "grp", "gzip", "hashlib", "heapq", "hmac", "html",
  "http", "imaplib", "imghdr", "imp", "importlib", "inspect", "io", "ipaddress", "itertools",
  "json", "keyword", "lib2to3", "linecache", "locale", "logging", "lzma", "mailbox", "mailcap",
  "marshal", "math", "mimetypes", "mmap", "modulefinder", "multiprocessing", "netrc", "nis",
  "nntplib", "numbers", "operator", "optparse", "os", "ossaudiodev", "pathlib", "pdb", "pickle",
  "pickletools", "pipes", "pkgutil", "platform", "plistlib", "poplib", "posix", "posixpath",
  "pprint", "profile", "pstats", "pty", "pwd", "py_compile", "pyclbr", "pydoc", "queue", "quopri",
  "random", "re", "readline", "reprlib", "resource", "rlcompleter", "runpy", "sched", "secrets",
  "select", "selectors", "shelve", "shlex", "shutil", "signal", "site", "smtpd", "smtplib",
  "sndhdr", "socket", "socketserver", "spwd", "sqlite3", "ssl", "stat", "statistics", "string",
  "stringprep", "struct", "subprocess", "sunau", "symtable", "sys", "sysconfig", "syslog",
  "tabnanny", "tarfile", "telnetlib", "tempfile", "termios", "test", "textwrap", "threading",
  "time", "timeit", "tkinter", "token", "tokenize", "tomllib", "trace", "traceback",
  "tracemalloc", "tty", "turtle", "turtledemo", "types", "typing", "unicodedata", "unittest",
  "urllib", "uu", "uuid", "venv", "warnings", "wave", "weakref", "webbrowser", "winreg",
  "winsound", "wsgiref", "xdrlib", "xml", "xmlrpc", "zipapp", "zipfile", "zipimport", "zlib",
  "zoneinfo", "_thread", "typing_extensions",
]);

/** Conservative mapping from Python import roots to PyPI package names. ambiguous=true lowers confidence to unresolved. */
const PYTHON_IMPORT_MAP: Record<string, { pkg: string; ambiguous?: boolean }> = {
  PIL: { pkg: "Pillow" },
  yaml: { pkg: "PyYAML", ambiguous: true },
  bs4: { pkg: "beautifulsoup4" },
  sklearn: { pkg: "scikit-learn" },
  cv2: { pkg: "opencv-python", ambiguous: true },
  dotenv: { pkg: "python-dotenv" },
  jwt: { pkg: "PyJWT", ambiguous: true },
  dateutil: { pkg: "python-dateutil" },
  serial: { pkg: "pyserial" },
  usb: { pkg: "pyusb" },
  wx: { pkg: "wxPython" },
  gi: { pkg: "PyGObject" },
  Crypto: { pkg: "pycryptodome", ambiguous: true },
  Cryptodome: { pkg: "pycryptodomex" },
  OpenSSL: { pkg: "pyOpenSSL" },
  magic: { pkg: "python-magic", ambiguous: true },
  dns: { pkg: "dnspython" },
  attr: { pkg: "attrs" },
  attrs: { pkg: "attrs" },
  nacl: { pkg: "PyNaCl" },
  fitz: { pkg: "PyMuPDF" },
  pptx: { pkg: "python-pptx" },
  docx: { pkg: "python-docx" },
  telegram: { pkg: "python-telegram-bot" },
  discord: { pkg: "discord.py" },
  flask_cors: { pkg: "Flask-Cors" },
  flask_sqlalchemy: { pkg: "Flask-SQLAlchemy" },
  pydantic_settings: { pkg: "pydantic-settings" },
  rest_framework: { pkg: "djangorestframework" },
  zmq: { pkg: "pyzmq" },
  psycopg2: { pkg: "psycopg2-binary", ambiguous: true },
  MySQLdb: { pkg: "mysqlclient" },
  bson: { pkg: "pymongo", ambiguous: true },
  googleapiclient: { pkg: "google-api-python-client" },
  multipart: { pkg: "python-multipart" },
  jose: { pkg: "python-jose" },
  slugify: { pkg: "python-slugify", ambiguous: true },
  ruamel: { pkg: "ruamel.yaml" },
  socks: { pkg: "PySocks" },
  toml: { pkg: "toml" },
  tomli: { pkg: "tomli" },
  httpx: { pkg: "httpx" },
  requests: { pkg: "requests" },
  flask: { pkg: "Flask" },
  fastapi: { pkg: "fastapi" },
  django: { pkg: "Django" },
  numpy: { pkg: "numpy" },
  pandas: { pkg: "pandas" },
  scipy: { pkg: "scipy" },
  matplotlib: { pkg: "matplotlib" },
  torch: { pkg: "torch" },
  tensorflow: { pkg: "tensorflow" },
  click: { pkg: "click" },
  typer: { pkg: "typer" },
  pydantic: { pkg: "pydantic" },
  sqlalchemy: { pkg: "SQLAlchemy" },
  celery: { pkg: "celery" },
  redis: { pkg: "redis" },
  boto3: { pkg: "boto3" },
  openai: { pkg: "openai" },
  anthropic: { pkg: "anthropic" },
  aiohttp: { pkg: "aiohttp" },
  uvicorn: { pkg: "uvicorn" },
  starlette: { pkg: "starlette" },
  jinja2: { pkg: "Jinja2" },
  lxml: { pkg: "lxml" },
  rich: { pkg: "rich" },
  tqdm: { pkg: "tqdm" },
  pytest: { pkg: "pytest" },
  scipy_signal: { pkg: "scipy" },
};

const NODE_BUILTINS = new Set([
  "assert", "async_hooks", "buffer", "child_process", "cluster", "console", "constants",
  "crypto", "dgram", "diagnostics_channel", "dns", "domain", "events", "fs", "http",
  "http2", "https", "inspector", "module", "net", "os", "path", "perf_hooks", "process",
  "punycode", "querystring", "readline", "repl", "stream", "string_decoder", "sys",
  "test", "timers", "tls", "trace_events", "tty", "url", "util", "v8", "vm", "wasi",
  "worker_threads", "zlib",
]);

/** Strips Python comments and string literal bodies while preserving line numbers. */
function stripPythonNonCode(source: string): string {
  let out = "";
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    if (ch === "#") {
      while (i < len && source[i] !== "\n") i++;
      continue;
    }
    if ((ch === '"' || ch === "'") && source[i + 1] === ch && source[i + 2] === ch) {
      const quote = ch.repeat(3);
      i += 3;
      while (i < len && !source.startsWith(quote, i)) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 3;
      out += " ";
      continue;
    }
    if (ch === '"' || ch === "'") {
      i++;
      while (i < len && source[i] !== ch) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i] === "\n") { out += "\n"; break; }
        i++;
      }
      i++;
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Static Python import inference. Never executes code or fabricates versions. */
export function inferPythonImports(
  content: string,
  sourcePath: string,
  localModules: Set<string>,
): Dependency[] {
  const cleaned = stripPythonNonCode(content);
  const lines = cleaned.split(/\r?\n/);
  const origLines = content.split(/\r?\n/);
  const found = new Map<string, Dependency>();

  const record = (moduleName: string, lineNumber: number, rawLine: string) => {
    const root = moduleName.split(".")[0];
    if (!root || root.startsWith("_")) return;
    if (PYTHON_STDLIB.has(root) || PYTHON_STDLIB.has(root.toLowerCase())) return;
    if (localModules.has(root)) return;
    const mapped = PYTHON_IMPORT_MAP[moduleName] ?? PYTHON_IMPORT_MAP[root];
    const pkgName = pythonName(mapped?.pkg ?? root);
    const ambiguous = mapped ? !!mapped.ambiguous : true;
    const key = pkgName;
    if (found.has(key)) return;
    const evidenceText = redactSecrets(rawLine);
    const note = mapped
      ? ambiguous
        ? `Ambiguous Python import "${root}" (line ${lineNumber}); could map to multiple packages (candidate: ${mapped.pkg}).`
        : `Static Python import "${root}" (line ${lineNumber}) mapped to ${mapped.pkg}; version unknown.`
      : `Unmapped Python import "${root}" (line ${lineNumber}); exact PyPI package name and version could not be verified.`;
    found.set(key, {
      ecosystem: "PyPI",
      name: pkgName,
      version: null,
      declaredRange: null,
      sourceFile: sourcePath,
      sourcePath,
      sourceLine: lineNumber,
      isDirect: true,
      versionSource: ambiguous ? "unresolved" : "inferred",
      confidence: ambiguous ? "unresolved" : "inferred",
      discoveryMethod: "python_static_import",
      evidence: `${note} (${evidenceText})`.slice(0, 300),
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // Skip relative imports: from . import foo, from ..pkg import bar
    if (/^from\s+\./.test(line)) continue;
    const fromMatch = /^from\s+([A-Za-z_][\w.]*)\s+import\b/.exec(line);
    if (fromMatch) {
      record(fromMatch[1], i + 1, origLines[i] ?? line);
      continue;
    }
    const impMatch = /^import\s+(.+)$/.exec(line);
    if (impMatch) {
      for (const part of impMatch[1].split(",")) {
        const mod = /^\s*([A-Za-z_][\w.]*)/.exec(part)?.[1];
        if (mod) record(mod, i + 1, origLines[i] ?? line);
      }
    }
  }
  return [...found.values()];
}

/** Strips JS/TS comments while preserving line numbers. */
function stripJsComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, m => "\n".repeat((m.match(/\n/g) ?? []).length))
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function normalizeJsPackage(specifier: string): string | null {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("#") ||
      specifier.startsWith("~/") || specifier.startsWith("@/") || specifier.startsWith("node:") ||
      /^(?:https?|file|data|bun|deno):/.test(specifier)) return null;
  const base = specifier.split("/")[0];
  if (NODE_BUILTINS.has(base)) return null;
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  return base || null;
}

/** Static JS/TS import/require inference. Never executes code or fabricates versions. */
export function inferJsImports(content: string, sourcePath: string): Dependency[] {
  const cleaned = stripJsComments(content);
  const lines = cleaned.split(/\r?\n/);
  const found = new Map<string, Dependency>();
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]{0,120}?\s+from\s+)?["']([^"'\n]+)["']/g,
    /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
    /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
  ];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      for (const m of line.matchAll(pattern)) {
        const pkg = normalizeJsPackage(m[1].trim());
        if (!pkg || found.has(pkg)) continue;
        if (!/^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(pkg)) continue;
        found.set(pkg, {
          ecosystem: "npm",
          name: pkg,
          version: null,
          declaredRange: null,
          sourceFile: sourcePath,
          sourcePath,
          sourceLine: i + 1,
          isDirect: true,
          versionSource: "inferred",
          confidence: "inferred",
          discoveryMethod: "js_static_import",
          evidence: `Static import "${pkg}" (line ${i + 1}); version unknown. (${redactSecrets(line)})`.slice(0, 300),
        });
      }
    }
  }
  return [...found.values()];
}

/** Static inspection of Dockerfile, shell scripts and workflow YAML for package install commands. */
export function inferConfigReferences(
  content: string,
  sourcePath: string,
  kind: "config" | "shell",
): Dependency[] {
  const found = new Map<string, Dependency>();
  const lines = content.split(/\r?\n/);
  const method = kind === "shell" ? "shell_reference" : "config_reference";

  const add = (eco: Dependency["ecosystem"], name: string, version: string | null, line: number, raw: string) => {
    const cleanName = eco === "PyPI" ? pythonName(name) : name;
    const key = `${eco}:${cleanName}:${version ?? ""}`;
    if (found.has(key)) return;
    const isValid = eco === "PyPI" || eco === "npm" ? /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(cleanName) : /^[A-Za-z0-9._/-]+$/.test(cleanName);
    if (!isValid || cleanName.startsWith("-") || cleanName.startsWith("$") || cleanName.includes("/")) {
      if (!(eco === "npm" && cleanName.startsWith("@")) && eco !== "Go") return;
    }
    found.set(key, {
      ecosystem: eco,
      name: cleanName,
      version,
      declaredRange: version,
      sourceFile: sourcePath,
      sourcePath,
      sourceLine: line,
      isDirect: true,
      versionSource: version ? "exact" : "inferred",
      confidence: version ? "declared" : "inferred",
      discoveryMethod: method,
      evidence: `Referenced in ${sourcePath}:${line} (${redactSecrets(raw)})`.slice(0, 300),
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;

    // pip / pip3 install ...
    const pipMatch = /\bpip3?\s+install\s+([^;&|\n]+)/i.exec(raw);
    if (pipMatch) {
      const tokens = pipMatch[1].split(/\s+/);
      for (let t = 0; t < tokens.length; t++) {
        const tok = tokens[t];
        if (!tok || tok.startsWith("-")) {
          if (tok === "-r" || tok === "-c" || tok === "-e" || tok === "--requirement" || tok === "--constraint" || tok === "-i" || tok === "--index-url") t++;
          continue;
        }
        if (tok === "." || tok.startsWith("./") || tok.startsWith("$") || /:\/\//.test(tok)) continue;
        const m = /^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?(?:==([0-9][\w.+!-]*))?$/.exec(tok);
        if (m) add("PyPI", m[1], m[2] ?? null, i + 1, raw);
      }
    }

    // npm install / npm i ...
    const npmMatch = /\bnpm\s+(?:install|i)\s+([^;&|\n]+)/i.exec(raw);
    if (npmMatch) {
      for (const tok of npmMatch[1].split(/\s+/)) {
        if (!tok || tok.startsWith("-") || tok === "." || tok.startsWith("$") || /:\/\//.test(tok)) continue;
        const m = /^((?:@[\w-][\w.-]*\/)?[\w-][\w.-]*)(?:@(\d+\.\d+\.\d+(?:[-+][\w.-]+)?))?$/.exec(tok);
        if (m) add("npm", m[1], m[2] ?? null, i + 1, raw);
      }
    }
  }
  return [...found.values()];
}
