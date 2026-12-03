import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// This hook only has work to do for Linux AppImage bundles.
if (process.platform !== "linux") {
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "src-tauri", "appimage-libs");
const bundle = path.join(root, "src-tauri", "target", "release", "bundle", "appimage");
const requireAppImageLibs = process.env.GUITARIST_LINUX_APPIMAGE_BUILD === "1";

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

// Tauri removes this directory itself, but an AppDir assembled from Nix store
// files is read-only and cannot be removed without fixing its modes first.
if (fs.existsSync(bundle)) {
  try {
    execFileSync("chmod", ["-R", "u+w", bundle]);
  } catch {
    // best effort; removeSync below reports the real failure if it persists
  }
  fs.rmSync(bundle, { recursive: true, force: true });
}

function ldconfigLookup(name) {
  for (const command of ["ldconfig", "/sbin/ldconfig", "/usr/sbin/ldconfig"]) {
    let outputText;
    try {
      outputText = execFileSync(command, ["-p"], { encoding: "utf8" });
    } catch {
      continue;
    }

    for (const line of outputText.split("\n")) {
      const match = line.trim().match(/^(\S+)\s+.*=>\s+(\S+)$/);
      if (match?.[1] === name && fs.existsSync(match[2])) {
        return match[2];
      }
    }
  }
  return null;
}

function findLibrary(name, envDirectory) {
  const candidates = [];
  if (envDirectory) {
    candidates.push(path.join(envDirectory, name));
  }
  for (const directory of [
    "/usr/lib/x86_64-linux-gnu",
    "/usr/lib/aarch64-linux-gnu",
    "/usr/lib64",
    "/usr/lib",
  ]) {
    candidates.push(path.join(directory, name));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return ldconfigLookup(name);
}

const libraries = [
  ["libzstd.so.1", process.env.ZSTD_LIB_DIR],
  ["libgstcodecparsers-1.0.so.0", process.env.GST_CODECPARSERS_LIB],
];

const missing = [];
for (const [name, envDirectory] of libraries) {
  const source = findLibrary(name, envDirectory);
  if (!source) {
    missing.push(name);
    continue;
  }

  const destination = path.join(output, name);
  fs.copyFileSync(source, destination);
  fs.chmodSync(destination, 0o755);
}

if (missing.length > 0) {
  const message =
    `Missing Linux AppImage runtime libraries: ${missing.join(", ")}. ` +
    "Install them or point ZSTD_LIB_DIR and GST_CODECPARSERS_LIB at their directories before building the AppImage.";

  if (requireAppImageLibs) {
    throw new Error(message);
  }
  console.warn(`warning: ${message}`);
}
