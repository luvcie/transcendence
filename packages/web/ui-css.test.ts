import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the web build extracts utilities for Kobalte control states", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "42tris-ui-css-"));
  try {
    const build = Bun.spawn([process.execPath, "run", "build", "--outDir", outDir], {
      cwd: import.meta.dir,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [exitCode, errors] = await Promise.all([build.exited, build.stderr.text()]);
    if (exitCode !== 0) throw new Error(errors);

    const stylesheets = Array.from(new Bun.Glob("assets/*.css").scanSync(outDir));
    const css = (await Promise.all(stylesheets.map(path => Bun.file(join(outDir, path)).text()))).join("\n");

    expect(css).toMatch(/\.u-control-disabled\[data-disabled\]\s*\{[^}]*opacity:\s*0?\.5\b/);
    expect(css).toMatch(/\.data-\\\[checked\\\]\\:u-justify-end\[data-checked\]\s*\{[^}]*justify-content:\s*flex-end\b/);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}, 30_000);
