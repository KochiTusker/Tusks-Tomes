// The recordings, transcripts, documents and lore a user keeps on the same
// computer never enter git or the container image, wherever they land in the
// checkout. The list below is in .gitignore word for word, and its file types
// are in the image's ignore file for any depth and in capitals too (Docker
// tells them apart; git on Windows and Mac does not). Tusk's Tomes and Tusk's Vault
// carry the same list and this same file, so change both together.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const FILE_TYPES = [
  // recordings
  "aac", "aif", "aiff", "amr", "flac", "m4a", "mka", "mkv", "mov", "mp3", "mp4",
  "oga", "ogg", "opus", "wav", "webm", "wma",
  // documents
  "doc", "docm", "docx", "odt", "pdf", "rtf",
  // transcripts
  "sbv", "srt", "vtt",
  // archives (Craig recordings, exports)
  "7z", "rar", "zip",
];
const FOLDER_RULES = ["/Chronicles/", "/Recordings/", "/Sessions/", "/Transcripts/", "/Tusks-Lore/", "/Lore/*"];
const RULES = [...FILE_TYPES.map((t) => `*.${t}`), ...FOLDER_RULES];

// CRLF normalised: a Windows checkout may hold either line ending.
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf-8").replace(/\r\n/g, "\n");
const dockerignorePath = ["docker/image/Dockerfile.dockerignore", ".dockerignore"].find((p) =>
  fs.existsSync(path.join(ROOT, p)),
);

describe(".gitignore", () => {
  it("holds the whole list, in order, as one block", () => {
    expect(read(".gitignore")).toContain(`\n${RULES.join("\n")}\n`);
  });

  describe("in a checkout", () => {
    // A scratch repository with this .gitignore: the answer then depends on
    // these rules alone, not on the computer's own git settings.
    let dir;
    const git = (args, input) =>
      spawnSync("git", ["-c", "core.excludesFile=", ...args], { cwd: dir, input, encoding: "utf-8" });
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "personal-files-"));
      git(["init", "-q"]);
      fs.writeFileSync(path.join(dir, ".gitignore"), read(".gitignore"));
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    const ignored = (files) => {
      const r = git(["check-ignore", "--no-index", "--stdin", "-z"], files.join("\0"));
      return r.stdout.split("\0").filter(Boolean);
    };

    it("skips a personal file at the root, in a source folder and in a lore folder", () => {
      const files = [
        ...FILE_TYPES.flatMap((t) => [`one.${t}`, `docs/notes/two.${t}`, `server/features/lore/three.${t}`]),
        "Chronicles/one.md",
        "Lore/places/Plovergate.md",
        "Recordings/one.txt",
        "Sessions/one/transcript.txt",
        "Transcripts/one.txt",
        "Tusks-Lore/Plovergate.md",
      ];
      expect(ignored(files)).toEqual(files);
    });

    it("leaves source folders with similar names alone", () => {
      expect(
        ignored([
          "docs/lore/obsidian-vault.md",
          "docs/assets/screenshot.png",
          "server/features/lore/index.ts",
          "server/features/sessions/index.ts",
          "src/features/lore/index.ts",
          "src/features/transcripts/index.ts",
          "scripts/lore/tool.ts",
        ]),
      ).toEqual([]);
    });
  });

  it.skipIf(!fs.existsSync(path.join(ROOT, ".git")))("hides no file this repository tracks", () => {
    const hidden = execFileSync("git", ["ls-files", "-ci", "--exclude-standard"], { cwd: ROOT, encoding: "utf-8" });
    expect(hidden).toBe("");
  });
});

describe("the image's ignore file", () => {
  const rules = read(dockerignorePath)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  it("is an allowlist: everything stays out unless it is named", () => {
    expect(rules[0]).toBe("*");
  });

  it("keeps every personal file type out of the allowed folders, last word", () => {
    const lastAllowed = rules.findLastIndex((r) => r.startsWith("!"));
    for (const t of FILE_TYPES) {
      const anyCase = t.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
      expect(rules.indexOf(`**/*.${anyCase}`), t).toBeGreaterThan(lastAllowed);
    }
  });

  it("allows no folder a user keeps campaign files in", () => {
    const names = [...FOLDER_RULES.map((r) => r.split("/")[1].toLowerCase()), "knowledge", "models"];
    const allowed = rules.filter((r) => r.startsWith("!")).map((r) => r.slice(1).replace(/^\//, ""));
    const personal = allowed.filter((r) => names.includes(r.split("/")[0].toLowerCase()));
    // Tusk's Vault ships one placeholder note there; nothing beside it.
    expect(personal.filter((r) => r !== "Lore/README.md")).toEqual([]);
    expect(allowed.filter((r) => /[*?[]/.test(r) || r === "")).toEqual([]);
  });
});
