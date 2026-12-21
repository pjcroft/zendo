import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);

const displayVersionPattern = /^v([1-9]\d*)$/;

export const cloudroomVersionPath = resolve(
  dirname(scriptPath),
  "..",
  ".cloudroom-version",
);

// The one place the Zendo build number lives (build 58, 2026-12-18).
// This script used to keep a per-machine counter in the gitignored
// .cloudroom-version and add one on every packaging run, so the corner
// of Paul's build 57 said "v4" -- it was counting how many times that
// Mac had packaged, not which build he was running. The number is
// committed now, in zendo-build.txt beside package.json, and a build
// bumps it in the same commit as the work. Packaging can still set it
// deterministically without editing the tree: ZENDO_BUILD=59 in the
// environment, or `node scripts/cloudroom-version.mjs 59`. Either way
// the result is the same on every machine, and running it twice gives
// the same answer twice.
export const zendoBuildPath = resolve(
  dirname(scriptPath),
  "..",
  "zendo-build.txt",
);

export function stampRequested(env) {
  return env.ROOM_CLOUDROOM_STAMP === "1" || env.BB_CLOUDROOM_STAMP === "1";
}

// "58", "v58" and "build 58" all mean the same build; anything else is
// a packaging mistake worth stopping for, because a wrong stamp is
// exactly the fault this file exists to prevent.
export function parseZendoBuild(value, source) {
  const match = /^(?:build\s+|v)?([1-9]\d*)$/iu.exec(
    String(value ?? "").trim(),
  );
  if (match === null) {
    throw new Error(
      `Invalid Zendo build number ${JSON.stringify(String(value ?? ""))} from ${source}. Expected a positive whole number, like 58.`,
    );
  }
  return Number(match[1]);
}

// An explicit packaging value wins over the committed one; the
// committed file is the default so an ordinary `pnpm run package`
// needs no environment at all.
export function resolveZendoVersion({ explicit, fileText } = {}) {
  const build =
    explicit !== undefined && String(explicit).trim().length > 0
      ? parseZendoBuild(explicit, "ZENDO_BUILD")
      : parseZendoBuild(fileText, "zendo-build.txt");
  return `v${build}`;
}

// The corner shows "build 58" from the internal "v58". macOS wants three
// integers, so the bundle is 58.0.0.
export function cloudroomBundleVersion(version) {
  const match = displayVersionPattern.exec(version);
  if (match === null) {
    throw new Error(`Invalid Cloudroom version "${version}".`);
  }

  return `${match[1]}.0.0`;
}

export async function readCloudroomVersion({ allowMissing = false } = {}) {
  let text;
  try {
    text = await readFile(cloudroomVersionPath, "utf8");
  } catch (error) {
    if (allowMissing && error.code === "ENOENT") {
      return "dev";
    }
    throw new Error(
      `Missing ${cloudroomVersionPath}. Run node scripts/cloudroom-version.mjs first.`,
    );
  }

  const version = text.trim();
  if (!displayVersionPattern.test(version)) {
    throw new Error(`Invalid Cloudroom version "${version}".`);
  }

  return version;
}

async function main() {
  const explicit = process.argv[2] ?? process.env.ZENDO_BUILD;
  const fileText =
    explicit !== undefined && String(explicit).trim().length > 0
      ? undefined
      : await readFile(zendoBuildPath, "utf8").catch(() => {
          throw new Error(
            `Missing ${zendoBuildPath}. It holds the Zendo build number; restore it, or set ZENDO_BUILD for this packaging run.`,
          );
        });
  const version = resolveZendoVersion({ explicit, fileText });
  await writeFile(cloudroomVersionPath, `${version}\n`);
  console.log(version);
}

if (resolve(process.argv[1] ?? "") === scriptPath) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
