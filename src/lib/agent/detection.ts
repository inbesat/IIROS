import "server-only";
import { parseInput } from "../parsers/index.ts";
import { loadPreset } from "./presets.ts";
import { checkAdvisories } from "../advisories/index.ts";
import { inspectRelease } from "../registry/index.ts";
import { isSuspicious, scoreRelease } from "./scoring.ts";
import { suggestFix } from "../parsers/diff-generator.ts";
import type { Detection } from "./pipeline.ts";

export const detection = {
  parseInput, loadPreset, checkAdvisories, inspectRelease, scoreRelease, isSuspicious, suggestFix,
} satisfies Detection;
