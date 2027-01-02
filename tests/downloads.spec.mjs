// The store tells its service about a tap on Get, if this copy of the store counts downloads, and the
// privacy policy says what it does.
import { test, expect } from "@playwright/test";

const API = "https://api.store.example";
const open = async (page, hash = "") => {
  await page.goto(`/${hash}`);
  await expect(page.locator("#new-row .tile").first()).toBeAttached();
};
/** Collects the requests to the service. The .xdc itself isn't loaded: a 204 leaves the page as it is. */
async function calls(page, operator) {
  const seen = [];
  await page.route("**/operator.json", (r) => r.fulfill({ json: operator }));
  await page.route(`${API}/**`, (r) => { seen.push(r.request()); return r.fulfill({ status: 204 }); });
  await page.route("**/*.xdc", (r) => r.fulfill({ status: 204 }));
  return seen;
}
const paths = (seen) => seen.map((r) => new URL(r.url()).pathname);

test("Get is counted once per tap, with the app's id and nothing else", async ({ page, context }) => {
  await context.addCookies([{ name: "xs_session", value: "secret", url: API, sameSite: "None", secure: true }]);
  const seen = await calls(page, { downloads_url: `${API}/` });
  await open(page, "#app/md-docs");
  await expect(page.locator('#privacy section[data-downloads="counted"]')).not.toHaveAttribute("hidden");
  await page.locator("#detail .d-actions a.get").click();
  await expect.poll(() => paths(seen)).toEqual(["/api/downloads/md-docs/count"]);
  const req = seen[0];
  expect([...new URL(req.url()).searchParams.keys()]).toEqual(["t"]);
  expect(req.method()).toBe("GET");
  const headers = await req.allHeaders();
  expect(headers.cookie).toBeUndefined();
  expect(headers.referer).toBeUndefined();
});

test("the small Get button counts too, and an edition counts as itself", async ({ page }) => {
  const seen = await calls(page, { downloads_url: API });
  await open(page, "#app/data-dealer-hq");
  await expect(page.locator('#privacy section[data-downloads="counted"]')).not.toHaveAttribute("hidden");
  await page.locator("#detail .d-actions a.get").click();
  await page.locator("#d-get-mini").evaluate((e) => e.click());
  await expect.poll(() => paths(seen)).toEqual(Array(2).fill("/api/downloads/data-dealer-hq/count"));
});

test("without the address, or with one that isn't https, nothing is sent", async ({ page }) => {
  const other = [];
  page.on("request", (r) => { if (r.url().includes("/api/downloads/")) other.push(r.url()); });
  for (const operator of [{ name: "Jane Example" }, { name: "Jane Example", downloads_url: "http://api.store.example" }]) {
    await page.unroute("**/operator.json");
    await calls(page, operator);
    await open(page, "#app/md-docs");
    await expect(page.locator("#footer-imprint")).not.toHaveAttribute("hidden");
    await page.locator("#detail .d-actions a.get").click();
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    await page.reload();
  }
  expect(other).toEqual([]);
});

test("the privacy policy says whether downloads are counted", async ({ page }) => {
  const policy = page.locator("#privacy");
  await open(page, "#privacy");
  await expect(policy).toContainText("Downloads are not counted.", { useInnerText: true });
  await expect(policy).toContainText("no analytics", { useInnerText: true });
  await expect(policy).not.toContainText("Counting downloads", { useInnerText: true });
  await calls(page, { downloads_url: API, service_host: "Example Hosting GmbH (Germany)" });
  await page.reload();
  await expect(policy).toContainText("Counting downloads", { useInnerText: true });
  await expect(policy).toContainText("The server runs at Example Hosting GmbH (Germany), which processes data on our behalf.", { useInnerText: true });
  await expect(policy).not.toContainText("Downloads are not counted.", { useInnerText: true });
  await expect(policy).toContainText("When you choose one there, Delta Chat asks our server for it", { useInnerText: true });
  await expect(policy).not.toContainText("no analytics", { useInnerText: true });
});
