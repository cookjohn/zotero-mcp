// Test-only ESM resolve hook: lets mocha (Node --experimental-strip-types)
// import src modules that use extension-less relative imports, which is how
// the plugin sources are written for the esbuild bundle (e.g. "./types").
// Registered via .mocharc.json -> node-option --import.
import { register } from "node:module";

const loaderSource = `
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs"];
export async function resolve(specifier, context, nextResolve) {
  const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
  const hasExtension = /\\.[A-Za-z0-9]+$/.test(specifier);
  if (isRelative && !hasExtension && context.parentURL) {
    if (existsSync(fileURLToPath(new URL(specifier, context.parentURL)) + "/index.ts")) {
      return nextResolve(specifier + "/index.ts", context);
    }
    try {
      return await nextResolve(specifier, context);
    } catch (error) {
      const retryable =
        error &&
        (error.code === "ERR_MODULE_NOT_FOUND" ||
          error.code === "ERR_UNSUPPORTED_DIR_IMPORT");
      if (!retryable) throw error;
      const parentDir = fileURLToPath(new URL(".", context.parentURL));
      for (const ext of EXTENSIONS) {
        if (existsSync(parentDir + specifier + ext)) {
          return nextResolve(specifier + ext, context);
        }
      }
      if (existsSync(parentDir + specifier + "/index.ts")) {
        return nextResolve(specifier + "/index.ts", context);
      }
    }
  }
  return nextResolve(specifier, context);
}
`;

register(
  "data:text/javascript," + encodeURIComponent(loaderSource),
  import.meta.url,
);
