import assert from "node:assert/strict";
import test from "node:test";
import { readManifest } from "../../src/components/scan/upload.ts";

const read = (name: string, content: BlobPart = "x") => readManifest(new File([content], name));

test("the file name decides the type, including names a browser or a team has changed", async () => {
  for (const [name, filename] of [["package-lock.json", "package-lock.json"], ["package-lock (1).json", "package-lock.json"],
    ["package.json", "package.json"], ["Package (2).JSON", "package.json"], ["requirements.txt", "requirements.txt"],
    ["requirements-dev.txt", "requirements.txt"], ["yarn.lock", "yarn.lock"], ["yarn (1).lock", "yarn.lock"],
    ["pnpm-lock.yaml", "pnpm-lock.yaml"], ["pnpm-lock (2).yaml", "pnpm-lock.yaml"], ["poetry.lock", "poetry.lock"],
    ["uv.lock", "uv.lock"], ["Pipfile.lock", "Pipfile.lock"], ["pipfile (1).lock", "Pipfile.lock"]])
    assert.deepEqual(await read(name), { filename, content: "x" }, name);
});
test("other files are refused with the names that work", async () => {
  for (const name of ["Cargo.lock", "Pipfile", "pyproject.toml", "pnpm-workspace.yaml", "uvicorn.lock", "notes.txt", "data.json", "package.json.exe", "my-package.json", "packages.json", "requirements.json"])
    assert.deepEqual(await read(name), { error: "Choose a package.json, package-lock.json, requirements.txt, yarn.lock, pnpm-lock.yaml, poetry.lock, uv.lock or Pipfile.lock file." }, name);
});
test("empty, oversized and binary files are explained", async () => {
  assert.deepEqual(await read("package.json", " \n"), { error: "This file is empty." });
  assert.match((await read("package.json", new Uint8Array(1048577)) as { error: string }).error, /^This file is too large\./);
  assert.deepEqual(await read("package.json", new Uint8Array([0x7b, 0xc3, 0x28])), { error: "This file is not readable text." });
});
test("a file saved by Windows PowerShell as UTF-16 is read correctly", async () => {
  const text = "flask==3.0.0\r\n";
  assert.deepEqual(await read("requirements.txt", Buffer.from("\ufeff" + text, "utf16le")), { filename: "requirements.txt", content: text });
  assert.deepEqual(await read("requirements.txt", "\ufeff" + text), { filename: "requirements.txt", content: text });
});
test("a file that cannot be opened is explained", async () => {
  const file = new File(["x"], "package.json");
  file.arrayBuffer = () => Promise.reject(new Error("PRIVATE PATH"));
  assert.deepEqual(await readManifest(file), { error: "This file could not be opened. Choose it again." });
});
