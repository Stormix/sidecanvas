import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
const stage = process.argv.includes("--package");
const output = stage ? join(dist, "npm") : dist;
const copy = (source, target) =>
  cpSync(join(root, source), join(output, target), {
    recursive: true,
    filter: (file) => !stage || !file.endsWith(".map"),
  });
// Only clear the destination owned by this build, so stale hashed web assets never ship.
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
if (stage) {
  for (const name of ["cli", "web"]) copy("dist/" + name, "dist/" + name);
  for (const name of [
    "plugin",
    "licenses",
    "NOTICE",
    "LICENSE",
    "THIRD-PARTY-NOTICES.md",
  ])
    copy(name, name);
  const metadata = JSON.parse(
    readFileSync(join(root, "apps/cli/package.json"), "utf8"),
  );
  // npm renders the README outside the repository. Pin its artwork to this release.
  const artwork = `https://raw.githubusercontent.com/Stormix/sidecanvas/v${metadata.version}/apps/web/src/brand/`;
  const readme = readFileSync(join(root, "README.md"), "utf8");
  writeFileSync(
    join(output, "README.md"),
    readme.replaceAll("apps/web/src/brand/", artwork),
  );
  for (const key of ["private", "devDependencies", "scripts"])
    delete metadata[key];
  writeFileSync(
    join(output, "package.json"),
    JSON.stringify(metadata, null, 2) + "\n",
  );
} else {
  copy("apps/cli/dist", "cli");
  copy("apps/web/dist", "web");
}
