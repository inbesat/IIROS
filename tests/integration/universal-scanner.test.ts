import assert from "node:assert/strict";
import test from "node:test";
import { detection } from "../../src/lib/agent/detection.ts";
import { scan } from "../../src/lib/agent/pipeline.ts";
import { createContext } from "../../src/lib/mcp/context.ts";
import { metadataURL, NOT_FOUND, repoPath } from "../../src/lib/mcp/io.ts";
import { planRepositoryTree } from "../../src/lib/parsers/discovery.ts";
import {
  parseCargoLock, parseCargoToml, parseComposerJson, parseComposerLock, parseCsproj,
  parseGemfile, parseGemfileLock, parseGoMod, parseGoSum, parseGradle,
  parsePackagesConfig, parsePackagesLockJson, parsePipfile, parsePomXml,
  parsePyprojectToml, parseSetupCfg,
} from "../../src/lib/parsers/ecosystems.ts";
import { parseInput, UnreadableRepository } from "../../src/lib/parsers/index.ts";
import { inferConfigReferences, inferJsImports, inferPythonImports, redactSecrets } from "../../src/lib/parsers/static-inference.ts";
import type { RepositoryTree, ScanContext } from "../../src/lib/schemas/ports.ts";

function fakeRepoCtx(
  tree: RepositoryTree | { error: string; detail?: string },
  files: Record<string, string>,
): ScanContext {
  return {
    signal: new AbortController().signal,
    emit() {},
    async callDiscovered() { return { ok: false, reason: "denied", message: "unused" }; },
    async listRepositoryTree() {
      if ("error" in tree) return { ok: false, reason: "unavailable", message: tree.error, detail: tree.detail };
      return { ok: true, data: tree };
    },
    async readMetadata(req) {
      if (req.source !== "raw.githubusercontent.com") return { ok: false, reason: "unavailable", message: "unused" };
      const key = req.path ?? req.filename ?? "";
      if (Object.hasOwn(files, key)) return { ok: true, data: files[key] };
      return { ok: false, reason: "unavailable", message: NOT_FOUND };
    },
  };
}

test("repoPath blocks path traversal, backslashes, leading slash and control chars", () => {
  for (const bad of ["../etc/passwd", "a/../b", "/etc/passwd", "a\\b", "a\0b", "a?x=1", "a#frag", ""]) {
    assert.equal(repoPath.safeParse(bad).success, false, bad);
  }
  assert.equal(repoPath.safeParse("apps/web/package.json").success, true);
  assert.match(
    metadataURL({ source: "raw.githubusercontent.com", owner: "acme", repo: "mono", ref: "main", path: "apps/web/package.json" }),
    /^https:\/\/raw\.githubusercontent\.com\/acme\/mono\/main\/apps\/web\/package\.json$/,
  );
});

test("planRepositoryTree excludes vendored/generated directories and detects languages", () => {
  const plan = planRepositoryTree([
    { path: "node_modules/foo/package.json", type: "blob" },
    { path: "vendor/bar/go.mod", type: "blob" },
    { path: "target/release/Cargo.toml", type: "blob" },
    { path: "dist/bundle.js", type: "blob" },
    { path: "apps/web/package.json", type: "blob" },
    { path: "services/api/pyproject.toml", type: "blob" },
    { path: "crates/core/Cargo.toml", type: "blob" },
    { path: "apps/web/src/index.tsx", type: "blob" },
    { path: "services/api/main.py", type: "blob" },
    { path: "mobile/pubspec.yaml", type: "blob" },
  ]);
  assert.deepEqual(plan.manifests.map(m => m.path).sort(), [
    "apps/web/package.json", "crates/core/Cargo.toml", "services/api/pyproject.toml",
  ]);
  assert.deepEqual(plan.languages, ["Python", "TypeScript"]);
  assert.deepEqual(plan.unsupportedManifests, ["mobile/pubspec.yaml"]);
});

test("expanded manifest parsers handle Python, Rust, Go, Java, .NET, PHP and Ruby", () => {
  const pyproject = parsePyprojectToml(`
[project]
dependencies = ["requests==2.32.3", "pydantic>=2.0"]
[tool.poetry.dependencies]
python = "^3.12"
flask = "^3.0.0"
local = { path = "../local" }
`);
  assert.ok(pyproject.dependencies.some(d => d.name === "requests" && d.version === "2.32.3" && d.confidence === "declared"));
  assert.ok(pyproject.dependencies.some(d => d.name === "pydantic" && d.version === null && d.versionSource === "range"));
  assert.ok(pyproject.dependencies.some(d => d.name === "flask" && d.version === null));
  assert.ok(!pyproject.dependencies.some(d => d.name === "python" || d.name === "local"));

  const pipfile = parsePipfile(`[packages]\nrequests = "==2.32.3"\ndjango = "*"\n`);
  assert.equal(pipfile.dependencies.length, 2);

  const setupCfg = parseSetupCfg(`[options]\ninstall_requires =\n    click==8.1.7\n    rich>=13\n`);
  assert.deepEqual(setupCfg.dependencies.map(d => [d.name, d.version]), [["click", "8.1.7"], ["rich", null]]);

  const cargoToml = parseCargoToml(`[dependencies]\nserde = "1.0.210"\ntokio = { version = "^1.40" }\nlocal = { path = "../local" }\n`);
  assert.deepEqual(cargoToml.dependencies.map(d => [d.ecosystem, d.name, d.version]), [
    ["crates.io", "serde", "1.0.210"], ["crates.io", "tokio", null],
  ]);

  const cargoLock = parseCargoLock(`
[[package]]
name = "serde"
version = "1.0.210"
source = "registry+https://github.com/rust-lang/crates.io-index"
[[package]]
name = "my-workspace-crate"
version = "0.1.0"
`);
  assert.deepEqual(cargoLock.dependencies.map(d => [d.name, d.version, d.confidence]), [["serde", "1.0.210", "verified"]]);

  const goMod = parseGoMod(`
module example.com/app
require (
  github.com/gin-gonic/gin v1.10.0
  golang.org/x/sys v0.25.0 // indirect
)
`);
  assert.deepEqual(goMod.dependencies.map(d => [d.ecosystem, d.name, d.version, d.isDirect]), [
    ["Go", "github.com/gin-gonic/gin", "1.10.0", true],
    ["Go", "golang.org/x/sys", "0.25.0", false],
  ]);

  const goSum = parseGoSum(`
github.com/gin-gonic/gin v1.10.0 h1:abc=
github.com/gin-gonic/gin v1.10.0/go.mod h1:def=
`);
  assert.equal(goSum.dependencies.length, 1);
  assert.equal(goSum.dependencies[0].confidence, "verified");

  const pom = parsePomXml(`
<project><properties><spring.ver>6.1.13</spring.ver></properties>
<dependencies>
  <dependency><groupId>org.springframework</groupId><artifactId>spring-core</artifactId><version>\${spring.ver}</version></dependency>
  <dependency><groupId>com.example</groupId><artifactId>unknown</artifactId><version>\${missing.ver}</version></dependency>
</dependencies></project>`);
  assert.deepEqual(pom.dependencies.map(d => [d.name, d.version]), [
    ["org.springframework:spring-core", "6.1.13"], ["com.example:unknown", null],
  ]);
  assert.throws(() => parsePomXml(`<!DOCTYPE foo [<!ENTITY xxe "boom">]><project/>`));

  const gradle = parseGradle(`
dependencies {
  implementation("com.google.guava:guava:33.3.1-jre")
  testImplementation 'junit:junit:4.13.2'
  implementation(project(":core"))
}
`);
  assert.deepEqual(gradle.dependencies.map(d => [d.name, d.version]), [
    ["com.google.guava:guava", "33.3.1-jre"], ["junit:junit", "4.13.2"],
  ]);

  const csproj = parseCsproj(`<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /><ProjectReference Include="..\\Core.csproj" /></ItemGroup></Project>`);
  assert.deepEqual(csproj.dependencies.map(d => [d.ecosystem, d.name, d.version]), [["NuGet", "Newtonsoft.Json", "13.0.3"]]);

  const pkgCfg = parsePackagesConfig(`<packages><package id="Serilog" version="4.0.0" /></packages>`);
  assert.deepEqual(pkgCfg.dependencies.map(d => [d.name, d.version]), [["Serilog", "4.0.0"]]);

  const pkgLock = parsePackagesLockJson(JSON.stringify({ dependencies: { net8: { Serilog: { type: "Direct", resolved: "4.0.0" } } } }));
  assert.equal(pkgLock.dependencies[0].confidence, "verified");

  const composer = parseComposerJson(JSON.stringify({ require: { php: ">=8.2", "ext-json": "*", "laravel/framework": "11.20.0", "monolog/monolog": "^3.0" } }));
  assert.deepEqual(composer.dependencies.map(d => [d.name, d.version]), [["laravel/framework", "11.20.0"], ["monolog/monolog", null]]);

  const composerLock = parseComposerLock(JSON.stringify({ packages: [{ name: "laravel/framework", version: "v11.20.0" }] }));
  assert.deepEqual(composerLock.dependencies.map(d => [d.name, d.version, d.confidence]), [["laravel/framework", "11.20.0", "verified"]]);

  const gemfile = parseGemfile(`gem "rails", "7.2.1"\ngem "puma", "~> 6.4"\ngem "local", path: "../local"\n`);
  assert.deepEqual(gemfile.dependencies.map(d => [d.name, d.version]), [["rails", "7.2.1"], ["puma", null]]);

  const gemLock = parseGemfileLock(`GEM\n  specs:\n    rails (7.2.1)\n    rack (3.1.7)\n\nDEPENDENCIES\n  rails\n`);
  assert.deepEqual(gemLock.dependencies.map(d => [d.name, d.version, d.isDirect, d.confidence]), [
    ["rails", "7.2.1", true, "verified"], ["rack", "3.1.7", false, "verified"],
  ]);
});

test("Python static import inference separates stdlib, local modules, ambiguous and unmapped imports", () => {
  const deps = inferPythonImports(`
# import fake_comment_pkg
"""
import fake_docstring_pkg
"""
import os, json
from pathlib import Path
from . import local_rel
import my_utils
import requests
from PIL import Image
import cv2
import mystery_internal_lib
`, "app/main.py", new Set(["my_utils"]));
  const byName = Object.fromEntries(deps.map(d => [d.name, d]));
  assert.ok(!byName["os"] && !byName["json"] && !byName["pathlib"]);
  assert.ok(!byName["my-utils"] && !byName["local-rel"]);
  assert.ok(!byName["fake-comment-pkg"] && !byName["fake-docstring-pkg"]);
  assert.equal(byName["requests"].confidence, "inferred");
  assert.equal(byName["requests"].version, null);
  assert.equal(byName["pillow"].confidence, "inferred");
  assert.equal(byName["opencv-python"].confidence, "unresolved");
  assert.equal(byName["mystery-internal-lib"].confidence, "unresolved");
  assert.equal(byName["requests"].sourceLine, 10);
});

test("JS/TS static inference handles ESM, CJS, scoped packages and excludes built-ins and relative imports", () => {
  const deps = inferJsImports(`
// import "ignored-comment"
import fs from "node:fs";
import path from "path";
import helper from "./helper";
import React from "react";
import { debounce } from "lodash/debounce";
const client = require("@acme/sdk/http");
const dyn = import("zod");
`, "src/index.ts");
  assert.deepEqual(deps.map(d => d.name).sort(), ["@acme/sdk", "lodash", "react", "zod"]);
  assert.ok(deps.every(d => d.version === null && d.confidence === "inferred" && d.discoveryMethod === "js_static_import"));
});

test("config/shell reference inference extracts installs and redacts secrets", () => {
  assert.doesNotMatch(redactSecrets("token=ghp_12345678901234567890 Authorization: Bearer secret123"), /ghp_|secret123/);
  const deps = inferConfigReferences(
    `RUN pip install --no-cache-dir requests==2.32.3 flask\nRUN npm install lodash@4.17.21 --save-dev # token=ghp_12345678901234567890`,
    "Dockerfile",
    "config",
  );
  assert.deepEqual(deps.map(d => [d.ecosystem, d.name, d.version, d.confidence]), [
    ["PyPI", "requests", "2.32.3", "declared"],
    ["PyPI", "flask", null, "inferred"],
    ["npm", "lodash", "4.17.21", "declared"],
  ]);
  assert.ok(deps.every(d => !d.evidence?.includes("ghp_")));
});

test("recursive monorepo scan discovers nested manifests and deduplicates with source paths", async () => {
  const ctx = fakeRepoCtx(
    { defaultBranch: "main", truncated: false, entries: [
      { path: "apps/web/package.json", type: "blob" },
      { path: "apps/admin/package.json", type: "blob" },
      { path: "backend/requirements.txt", type: "blob" },
      { path: "crates/engine/Cargo.toml", type: "blob" },
    ] },
    {
      "apps/web/package.json": JSON.stringify({ dependencies: { lodash: "4.17.21" } }),
      "apps/admin/package.json": JSON.stringify({ dependencies: { lodash: "4.17.21" } }),
      "backend/requirements.txt": "requests==2.32.3\n",
      "crates/engine/Cargo.toml": `[dependencies]\nserde = "1.0.210"\n`,
    },
  );
  const parsed = await parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/mono" }, ctx);
  assert.equal(parsed.discovery?.mode, "manifest");
  assert.equal(parsed.discovery?.defaultBranch, "main");
  assert.equal(parsed.discovery?.manifestPaths.length, 4);
  const lodash = parsed.dependencies.find(d => d.name === "lodash")!;
  assert.ok(lodash.evidence?.includes("apps/admin/package.json") || lodash.evidence?.includes("apps/web/package.json"));
});

test("manifest-free Python repo falls back to static inference cleanly", async () => {
  const ctx = fakeRepoCtx(
    { defaultBranch: "main", truncated: false, entries: [
      { path: "main.py", type: "blob" },
      { path: "helpers.py", type: "blob" },
    ] },
    {
      "main.py": "import os\nimport helpers\nimport requests\nfrom bs4 import BeautifulSoup\n",
      "helpers.py": "def ok(): return True\n",
    },
  );
  const parsed = await parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/scripts" }, ctx);
  assert.equal(parsed.discovery?.mode, "static_inference");
  assert.deepEqual(parsed.dependencies.map(d => [d.name, d.version, d.confidence]).sort(), [
    ["beautifulsoup4", null, "inferred"], ["requests", null, "inferred"],
  ]);
  assert.ok(parsed.discovery!.counts.inferred === 2);
});

test("empty, unsupported, no-dependency and rate-limited repos return honest problems", async () => {
  const empty = fakeRepoCtx({ defaultBranch: "main", truncated: false, entries: [] }, {});
  await assert.rejects(() => parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/empty" }, empty),
    (e: unknown) => e instanceof UnreadableRepository && e.problem === "empty");

  const unsupported = fakeRepoCtx({ defaultBranch: "main", truncated: false, entries: [{ path: "pubspec.yaml", type: "blob" }] }, {});
  await assert.rejects(() => parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/flutter" }, unsupported),
    (e: unknown) => e instanceof UnreadableRepository && e.problem === "unsupported_ecosystem");

  const noDeps = fakeRepoCtx({ defaultBranch: "main", truncated: false, entries: [{ path: "README.md", type: "blob" }] }, { "README.md": "hello" });
  await assert.rejects(() => parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/docs" }, noDeps),
    (e: unknown) => e instanceof UnreadableRepository && e.problem === "no_dependencies");

  const rateLimited = fakeRepoCtx({ error: "rate limited", detail: "rate limited, HTTP 429" }, {});
  await assert.rejects(() => parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/rl" }, rateLimited),
    (e: unknown) => e instanceof UnreadableRepository && e.problem === "rate_limited");
});

test("end-to-end scan handles Cargo crates honestly with OSV advisories and no fake release scores", async () => {
  const scope = createContext(new AbortController().signal, () => {}, false, {
    open: () => ({
      async call(tool, code) {
        if (tool === "search" && code.includes("osv:post")) {
          return { count: 1, provider: "osv", method: "POST", path: "/v1/query", auth: "public",
            route: "osv:post:/v1/query", body: ["package", "version"], params: [] };
        }
        if (tool === "execute" && code.includes("osv:post")) {
          return { status: 200, truncated: false, body: { vulns: [] } };
        }
        return { count: 0 };
      },
      async close() {},
    }),
  });
  try {
    const report = await scan(
      { inputType: "github_url", githubUrl: "https://github.com/acme/rust-app" },
      scope,
      {
        ...detection,
        async parseInput() {
          return parseInput(
            { inputType: "github_url", githubUrl: "https://github.com/acme/rust-app" },
            fakeRepoCtx(
              { defaultBranch: "main", truncated: false, entries: [{ path: "Cargo.toml", type: "blob" }] },
              { "Cargo.toml": `[dependencies]\nserde = "1.0.210"\n` },
            ),
          );
        },
      },
    );
    assert.equal(report.packages.length, 1);
    const p = report.packages[0];
    assert.equal(p.ecosystem, "crates.io");
    assert.equal(p.advisoryCoverage, "full");
    assert.equal(p.comparisonCoverage, "failed");
    assert.equal(p.takeoverRiskScore, 0);
    assert.ok(p.couldNotCheck.some(g => g.includes("crates.io")));
    assert.equal(report.target.discovery?.mode, "manifest");
  } finally {
    await scope.close();
  }
});
