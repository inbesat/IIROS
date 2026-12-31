import { ManifestFilename, ScanRequest, type PresetId } from "../../lib/schemas/scan.ts";

export type InputMode = ScanRequest["inputType"];
export type Fields = { url: string; filename: (typeof ManifestFilename.options)[number]; content: string; preset: PresetId };

export const presets: { id: PresetId; label: string; description: string }[] = [
  { id: "preset-axios-replay", label: "Axios replay, 31 March 2026",
    description: "Reconstructed metadata, read offline. The advisory check is off, to show what a scan could have seen that night. The bad versions were removed from npm, so this cannot be live." },
  { id: "preset-vulnerable-stack", label: "Old npm stack",
    description: "Old versions with published advisories, checked live. For reading only. Never install them." },
  { id: "preset-live-repo", label: "Public repository",
    description: "A real project on GitHub, checked live. Results change as its packages publish new releases." },
];

export const filenames = ManifestFilename.options;
const maxBytes = 1048576;

export function buildRequest(mode: InputMode, f: Fields): { input: ScanRequest } | { error: string } {
  const candidate = mode === "github_url" ? { inputType: mode, githubUrl: f.url.trim() }
    : mode === "manifest_text" ? { inputType: mode, manifestFilename: f.filename, manifestContent: f.content }
    : { inputType: mode, presetId: f.preset };
  // The shared URL check throws on text that is not a URL.
  const parsed = mode === "github_url" && !URL.canParse(f.url.trim()) ? null : ScanRequest.safeParse(candidate);
  if (!parsed?.success) return { error: mode === "github_url"
    ? "Enter a repository address like https://github.com/owner/repo, with nothing after the name."
    : mode === "manifest_text" ? "Paste the contents of the file." : "Choose a preset." };
  if (new TextEncoder().encode(JSON.stringify(parsed.data)).length > maxBytes)
    return { error: "This file is too large. The limit is 1 MiB." };
  return { input: parsed.data };
}

export function isReplay(input: ScanRequest | null): boolean {
  return input?.inputType === "preset" && input.presetId === "preset-axios-replay";
}

export function inputLabel(input: ScanRequest): string {
  switch (input.inputType) {
    case "github_url": return new URL(input.githubUrl).pathname.split("/").slice(1, 3).join("/");
    case "manifest_text": return input.manifestFilename;
    case "preset": return presets.find(p => p.id === input.presetId)!.label;
  }
}
