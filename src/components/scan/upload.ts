import { filenames, tooLarge, type Fields } from "./request.ts";

// Browsers rename repeated downloads, as in "package-lock (1).json", so only the start and the ending have to match.
const types: [RegExp, Fields["filename"]][] = [
  [/^package-lock(?![a-z]).*\.json$/i, "package-lock.json"],
  [/^package(?![a-z]).*\.json$/i, "package.json"],
  [/^requirements(?![a-z]).*\.txt$/i, "requirements.txt"],
  [/^yarn(?![a-z]).*\.lock$/i, "yarn.lock"],
  [/^pnpm-lock(?![a-z]).*\.ya?ml$/i, "pnpm-lock.yaml"],
  [/^poetry(?![a-z]).*\.lock$/i, "poetry.lock"],
  [/^uv(?![a-z]).*\.lock$/i, "uv.lock"],
  [/^pipfile(?![a-z]).*\.lock$/i, "Pipfile.lock"],
];
export const names = filenames.slice(0, -1).join(", ") + " or " + filenames.at(-1);

/** Reads a chosen file in the browser. Nothing is sent until the scan starts. */
export async function readManifest(file: File): Promise<Pick<Fields, "filename" | "content"> | { error: string }> {
  const filename = types.find(([pattern]) => pattern.test(file.name))?.[1];
  if (!filename) return { error: `Choose a ${names} file.` };
  if (file.size > 1048576) return { error: tooLarge };
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch { return { error: "This file could not be opened. Choose it again." }; }
  // Windows PowerShell 5 writes UTF-16 when "pip freeze" is redirected to a file.
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
  try {
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return content.trim() ? { filename, content } : { error: "This file is empty." };
  } catch { return { error: "This file is not readable text." }; }
}
