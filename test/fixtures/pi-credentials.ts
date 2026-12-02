import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

export function useFixtureCredentials(): void {
  const previous = process.env.HOME;
  const home = mkdtempSync(join(tmpdir(), "pi-credentials-"));
  const dir = join(home, ".config", "skills-mcp");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "api_key"), "fixture-bearer");
  writeFileSync(join(dir, "cf_access"), "CF-Access-Client-Id: fixture-id\nCF-Access-Client-Secret: fixture-secret\n");
  process.env.HOME = home;
  after(() => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
}
