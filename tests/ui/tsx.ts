import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Node strips types from .ts but cannot load .tsx. The test script also sets the
// react-server condition, which has no client hooks or HTML renderer.
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    return next(specifier, { ...context, conditions: context.conditions.filter(c => c !== "react-server") });
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
