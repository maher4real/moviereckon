import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = resolve("src");

function violations(layer: string, forbidden: string[]) {
  const folder = resolve(root, layer);
  const errors: string[] = [];
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file) || /\.(test|spec)\.tsx?$/.test(file)) continue;
    // These Next server modules prepare data before the browser takes over.
    const modulePath = file.split(sep).join("/");
    if (layer === "frontend" && (modulePath === "app/SpaPage.tsx" || modulePath.startsWith("app/prefetch/"))) {
      continue;
    }
    const path = resolve(folder, file);
    const { importedFiles } = ts.preProcessFile(readFileSync(path, "utf8"));
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith("@/") && !fileName.startsWith(".")) continue;
      const destination = fileName.startsWith("@/")
        ? resolve(root, fileName.slice(2))
        : resolve(dirname(path), fileName);
      const target = relative(root, destination).split(sep)[0];
      if (forbidden.includes(target)) errors.push(`${layer}/${file} imports ${fileName}`);
    }
  }
  return errors;
}

describe("source boundaries", () => {
  it("keeps shared modules independent of the application layers", () => {
    expect(violations("shared", ["frontend", "backend", "pages", "app"])).toEqual([]);
  });
  it("keeps frontend code out of the backend", () => {
    expect(violations("backend", ["frontend"])).toEqual([]);
  });
  it("keeps backend imports out of browser modules", () => {
    expect(violations("frontend", ["backend", "app", "pages"])).toEqual([]);
  });
});
