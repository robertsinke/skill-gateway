import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { preview, saveTargets } from "../src/check.ts";
import { gatherPlace, libraryDir, listPlaces, removeCopies } from "../src/scan.ts";

const skillFile = `---
name: calendar
description: schedule a meeting
targets:
  - please schedule the quarterly offsite
  - book a meeting tomorrow
  - put time on the calendar
---
`;

describe("local library audit", () => {
  it("router preview and save stop when their library directory is gone", () => {
    const library = mkdtempSync(join(tmpdir(), "router-library-"));
    const folder = join(library, "calendar");
    mkdirSync(folder);
    writeFileSync(join(folder, "SKILL.md"), skillFile, "utf8");
    const report = preview(library, "calendar", "schedule a meeting");
    assert.equal(report.name, "calendar");
    assert.equal(saveTargets(library, "calendar", ["one target", "two target", "three target"]).length, 3);
    assert.match(readFileSync(join(folder, "SKILL.md"), "utf8"), /one target/);
    rmSync(library, { recursive: true, force: true });
    assert.throws(() => preview(library, "calendar", "schedule a meeting"), /library root is missing/);
    assert.throws(() => saveTargets(library, "calendar", ["one target", "two target", "three target"]), /library root is missing/);
    assert.throws(() => preview(library, "calendar", "schedule a meeting", null, []), /skill not found/);
  });

  it("scan lists other skill folders and gather creates the gateway library again", () => {
    const home = mkdtempSync(join(tmpdir(), "scan-audit-"));
    const notes = join(home, ".claude", "skills", "notes");
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, "SKILL.md"), "---\nname: notes\ndescription: take notes\n---\n", "utf8");
    const library = libraryDir(home);
    assert.equal(existsSync(library), false);
    assert.deepEqual(listPlaces(home), [{ place: "Claude", relative: ".claude/skills" }]);
    const previous = process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER;
    delete process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER;
    assert.throws(() => gatherPlace(".claude/skills", home), /Refusing to recreate the legacy skill library/);
    assert.equal(existsSync(library), false);
    process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER = "1";
    try {
    const report = gatherPlace(".claude/skills", home);
    assert.equal(report.source.added, 1);
    assert.equal(existsSync(join(library, "notes", "SKILL.md")), true);
    rmSync(library, { recursive: true, force: true });
    assert.deepEqual(removeCopies([notes], home), { removed: [], refused: [notes] });
    assert.equal(existsSync(notes), true);
    } finally {
      if (previous === undefined) delete process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER;
      else process.env.SKILL_GATEWAY_ALLOW_LIBRARY_GATHER = previous;
    }
  });
});
