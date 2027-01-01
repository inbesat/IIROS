import { axiosReplay } from "../../../fixtures/axios-replay.ts";
import type { Preset } from "../schemas/ports.ts";
import type { PresetId } from "../schemas/scan.ts";

export const LIVE_REPO_URL = "https://github.com/surikov/webaudiofont";

// Real versions with published advisories. For reading only, never for installing.
const OLD_STACK = {
  name: "phantomsbom-old-stack",
  private: true,
  dependencies: { lodash: "4.17.20", minimist: "1.2.5", "node-fetch": "2.6.0", qs: "6.5.2" },
};

export function loadPreset(id: PresetId): Preset {
  switch (id) {
    case "preset-axios-replay":
      return {
        inputType: "replay",
        cases: axiosReplay.map(({ cutoff, evidence, sources }) => structuredClone({ cutoff, evidence, sources })),
      };
    case "preset-vulnerable-stack":
      return { inputType: "manifest_text", manifestFilename: "package.json",
        manifestContent: JSON.stringify(OLD_STACK, null, 2) };
    case "preset-live-repo":
      return { inputType: "github_url", githubUrl: LIVE_REPO_URL };
  }
}
