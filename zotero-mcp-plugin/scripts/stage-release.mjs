import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Use the manifest generated for this XPI, including the build's Zotero
// compatibility bounds. The historical update files in git stay untouched.
const readJSON = (file) => JSON.parse(readFileSync(file, "utf8"));
const { config, version } = readJSON("package.json");
assert.match(version, /^\d+\.\d+\.\d+(-beta\.\d+)?$/);
const tag = `v${version}`;
if (process.env.GITHUB_REF_TYPE === "tag") {
  assert.equal(process.env.GITHUB_REF_NAME, tag, "Tag must match package.json");
}

const build = ".scaffold/build";
const output = ".scaffold/release";
const fileName = `${config.addonRef}-${version}.xpi`;
const xpi = readFileSync(join(build, `${config.addonRef}.xpi`));
const manifest = version.includes("-beta.") ? "update-beta.json" : "update.json";
const source = readJSON(join(build, manifest));
const entry = source.addons[config.addonID].updates.find(
  (update) => update.version === version,
);
assert.ok(entry, "No update entry for this plugin version");
const target = readJSON("addon/manifest.json").applications.zotero;
for (const bound of ["strict_min_version", "strict_max_version"]) {
  assert.equal(
    entry.applications.zotero[bound],
    target[bound],
    `Build manifest disagrees with addon/manifest.json on ${bound}`,
  );
}
assert.equal(
  entry.update_hash,
  "sha512:" + createHash("sha512").update(xpi).digest("hex"),
  "The build manifest and XPI do not match",
);
entry.update_link = `https://github.com/cookjohn/zotero-mcp/releases/download/${tag}/${fileName}`;
const feed = { addons: { [config.addonID]: { updates: [entry] } } };
mkdirSync(output, { recursive: true });
writeFileSync(join(output, fileName), xpi);
writeFileSync(join(output, manifest), JSON.stringify(feed, null, 2) + "\n");
console.log(`Prepared ${fileName} and ${manifest}`);
