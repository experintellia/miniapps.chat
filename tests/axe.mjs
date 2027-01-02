// axe-core on whatever `page` shows, in light and dark. Its context needs bypassCSP, the pages' policies block the script.
import { createRequire } from "node:module";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");

/** What axe finds on the page: one line per broken rule, [] when all is well. */
export async function axe(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: AXE });
  const found = [];
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    found.push(...await page.evaluate(async (scheme) => {
      await Promise.allSettled(document.getAnimations().map((a) => a.finished)); // colours that are still fading
      const { violations } = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
        rules: { "label-content-name-mismatch": { enabled: true } } });
      return violations.map((v) => `${scheme} ${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any[0]?.data?.contrastRatio || ""}`).join(", ")}`);
    }, colorScheme));
  }
  return found;
}
