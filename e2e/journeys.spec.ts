// The main journeys (Phase 6.6), on a phone and a desktop viewport. Each test
// starts from the fixture library (e2e/fixtures.mjs) and checks the screen
// and, where it matters, the database.
import { readFileSync } from "node:fs";
import { expect, query, resetDatabase, test, toast } from "./helpers";

const count = (sql: string, ...params: unknown[]) => Number(query(`SELECT count(*) AS n FROM ${sql}`, ...params)[0].n);
const statusOf = (tmdbId: number) => query("SELECT status FROM Drama WHERE tmdbId = ?", tmdbId)[0]?.status;

/** A card's title (posters without artwork also show the title as text). */
const card = (page: import("@playwright/test").Page, title: string) => page.getByRole("main").getByRole("heading", { name: title, exact: true });

async function openLibraryTab(page: import("@playwright/test").Page, tab: string) {
  await page.goto("/library");
  await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
  await expect(page.getByRole("tab", { name: new RegExp(`^${tab}`) })).toHaveAttribute("aria-selected", "true");
}

test("1. Search → add as Watching (one season, and a season picked)", async ({ page }) => {
  await page.goto("/search?q=Moonlit");
  const moonlit = page.getByRole("group", { name: "Add Moonlit Harbor" });
  await moonlit.getByRole("button", { name: "Watching" }).click();
  await expect(moonlit.getByRole("button", { name: "Watching" })).toHaveAttribute("aria-pressed", "true");
  expect(statusOf(901)).toBe("WATCHING");
  expect(query("SELECT v.seasonNumber, v.status FROM Viewing v JOIN Drama d ON d.id = v.dramaId WHERE d.tmdbId = 901")).toEqual([{ seasonNumber: 1, status: "WATCHING" }]);

  // Two aired seasons: Watching asks which one.
  await page.goto("/search?q=Lantern");
  const lantern = page.getByRole("group", { name: "Add Lantern Street" });
  await lantern.getByRole("button", { name: "Watching" }).click();
  await page.getByRole("radiogroup", { name: "Season" }).getByRole("radio", { name: /Season 2/ }).click();
  await page.getByRole("button", { name: "Start Season 2" }).click();
  await expect(lantern.getByRole("button", { name: "Watching" })).toHaveAttribute("aria-pressed", "true");
  expect(query("SELECT v.seasonNumber, v.status FROM Viewing v JOIN Drama d ON d.id = v.dramaId WHERE d.tmdbId = 902")).toEqual([{ seasonNumber: 2, status: "WATCHING" }]);

  await openLibraryTab(page, "Watching");
  await expect(card(page, "Moonlit Harbor")).toBeVisible();
  await expect(card(page, "Lantern Street")).toBeVisible();
});

test("2. +1 episode three times, then Undo", async ({ page }) => {
  await openLibraryTab(page, "Watching");
  const plusOne = page.getByRole("button", { name: /^Mark Silver Atlas season 1 episode \d+ watched$/ });
  await expect(plusOne).toHaveAccessibleName("Mark Silver Atlas season 1 episode 3 watched");
  await plusOne.click();
  await plusOne.click();
  await plusOne.click();
  const marked = await toast(page, "Marked S1 E5 · Silver Atlas");
  await expect.poll(() => count("EpisodeWatch WHERE viewingId = 'e2e-906-s1'")).toBe(5);
  await marked.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => count("EpisodeWatch WHERE viewingId = 'e2e-906-s1'")).toBe(4);
  expect(query("SELECT max(episodeNumber) AS n FROM EpisodeWatch WHERE viewingId = 'e2e-906-s1'")[0].n).toBe(4);
  await expect(page.getByRole("progressbar", { name: "Silver Atlas: season 1 progress" })).toHaveAttribute("aria-valuenow", "4");
  await expect(plusOne).toHaveAccessibleName("Mark Silver Atlas season 1 episode 5 watched");
});

test("3. Finishing the last episode completes the show, and History shows the dates", async ({ page }) => {
  await openLibraryTab(page, "Watching");
  await page.getByRole("button", { name: "Mark Short Song season 1 episode 4 watched" }).click();
  await toast(page, "Season 1 complete · Short Song");
  await expect.poll(() => statusOf(908)).toBe("COMPLETED");
  await page.reload();
  await page.getByRole("tab", { name: /^Watching/ }).click();
  await expect(card(page, "Short Song")).toHaveCount(0);

  await page.goto("/title/908#history");
  const history = page.locator("#history");
  const viewing = history.getByRole("listitem").filter({ hasText: "Season 1" }).first();
  await expect(viewing).toContainText("Completed");
  await expect(viewing).toContainText("1 May 2025 –"); // started 1 May 2025, finished today
  await expect(viewing).toContainText("4 / 4 eps");
  await viewing.locator("summary").click();
  const episodes = viewing.getByRole("list", { name: "Season 1 episodes" });
  await expect(episodes.getByRole("listitem")).toHaveCount(4);
  await expect(episodes).not.toContainText("date unknown");
});

test("4. Starting a rewatch keeps the earlier viewing in History", async ({ page }) => {
  await openLibraryTab(page, "Completed");
  await page.getByRole("button", { name: "Actions for Old Garden" }).click();
  await page.getByRole("menuitem", { name: "Start rewatch" }).click();
  await expect.poll(() => statusOf(909)).toBe("WATCHING");

  await page.goto("/title/909#history");
  const viewings = page.locator("#history").getByRole("listitem").filter({ hasText: /^Season 1/ });
  await expect(viewings).toHaveCount(2);
  await expect(viewings.nth(0)).toContainText("Watching");
  await expect(viewings.nth(0)).toContainText("Rewatch");
  await expect(viewings.nth(1)).toContainText("Completed");
  await expect(viewings.nth(1)).toContainText("1 June 2025");
});

test("5. Browse with a service and Korean selected keeps them after a reload", async ({ page }) => {
  await page.goto("/browse");
  await page.getByRole("group", { name: "Filter by service" }).getByRole("button", { name: /^Netflix/ }).click();
  await page.getByRole("button", { name: "Korean", exact: true }).click();
  await expect(page).toHaveURL(/origin=KR/);
  await expect(page).toHaveURL(/services=8/);
  const titles = page.getByRole("main").getByRole("heading", { level: 3 });
  await expect(card(page, "Moonlit Harbor")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("Jade Courtyard");
  await expect(page.getByRole("main")).not.toContainText("River of Stars");
  const before = await titles.allInnerTexts();

  await page.reload();
  await expect(page.getByRole("group", { name: "Filter by service" }).getByRole("button", { name: /^Netflix/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Korean", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(titles.first()).toBeVisible();
  expect(await titles.allInnerTexts()).toEqual(before);
});

test("6. Library: Watching tab with a service filter", async ({ page }) => {
  await openLibraryTab(page, "Watching");
  await expect(card(page, "Copper Bridge")).toBeVisible();
  await page.getByRole("group", { name: "Filter by service" }).getByRole("button", { name: /^Netflix/ }).click();
  await expect(card(page, "Silver Atlas")).toBeVisible();
  await expect(card(page, "Short Song")).toBeVisible();
  await expect(card(page, "Copper Bridge")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("tab", { name: /^Watching/ })).toHaveAttribute("aria-selected", "true");
  await expect(card(page, "Copper Bridge")).toHaveCount(0);
});

test("7. Reorder the Plan to Watch queue with the keyboard", async ({ page }) => {
  const queue = () => query("SELECT title FROM Drama WHERE status = 'PLAN_TO_WATCH' AND removedAt IS NULL ORDER BY sortOrder").map(r => r.title);
  expect(queue()).toEqual(["Paper Cranes", "Winter Ledger", "Jade Courtyard"]);
  await openLibraryTab(page, "Plan to Watch");
  await page.getByRole("button", { name: "Reorder", exact: true }).click();
  const handle = page.getByRole("button", { name: "Reorder Paper Cranes" });
  // dnd-kit marks the handle pressed while dragging and announces moves in a live region.
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  // dnd-kit ignores arrows until it has measured the grid (a few frames after pick-up, which
  // no person would notice), so press again only while the item hasn't moved yet.
  const overNext = page.getByRole("status").filter({ hasText: "e2e-904 was moved over droppable area e2e-905" });
  await expect(async () => {
    if (!(await overNext.count())) await page.keyboard.press("ArrowRight");
    await expect(overNext).toBeAttached({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press("Space");
  await expect(handle).not.toHaveAttribute("aria-pressed", "true");
  await expect.poll(queue).toEqual(["Winter Ledger", "Paper Cranes", "Jade Courtyard"]);
  await page.getByRole("button", { name: "Done" }).click();

  await page.reload();
  await page.getByRole("tab", { name: /^Plan to Watch/ }).click();
  const cards = page.getByRole("main").getByRole("heading", { level: 3 });
  await expect(cards).toHaveText(["Winter Ledger", "Paper Cranes", "Jade Courtyard"]);
});

test("8. Export, then import into an empty database", async ({ page }) => {
  const snapshot = () => ({
    dramas: query("SELECT tmdbId, title, status, lastWatched, sortOrder FROM Drama ORDER BY tmdbId"),
    viewings: query("SELECT d.tmdbId, v.seasonNumber, v.status, v.isRewatch, v.startedAt, v.finishedAt FROM Viewing v JOIN Drama d ON d.id = v.dramaId ORDER BY d.tmdbId, v.seasonNumber"),
    episodes: query("SELECT d.tmdbId, e.episodeNumber, e.watchedAt FROM EpisodeWatch e JOIN Viewing v ON v.id = e.viewingId JOIN Drama d ON d.id = v.dramaId ORDER BY d.tmdbId, e.episodeNumber"),
    settings: query("SELECT key, value FROM Setting ORDER BY key"),
  });
  const before = snapshot();

  const openBackup = async () => {
    // A full load: going to the same URL again would only change the hash and keep the dialog open.
    if (page.url().includes("/settings")) await page.reload(); else await page.goto("/settings#advanced");
    await page.getByText("Watch region, backups and refresh").click();
    await page.getByRole("button", { name: "Backup & recovery" }).click();
  };
  await test.step("open Backup & recovery", openBackup);
  const file = await test.step("export", async () => {
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export library" }).click();
    return (await downloading).path();
  });
  const backup = JSON.parse(readFileSync(file, "utf8"));
  expect(backup.version).toBe(2);
  expect(backup.dramas).toHaveLength(before.dramas.length);

  resetDatabase({ empty: true });
  expect(count("Drama")).toBe(0);
  await openBackup();
  await page.getByLabel("Choose backup").setInputFiles(file);
  await page.getByRole("button", { name: "Import backup" }).click();
  await expect(page.getByText(`Imported ${before.dramas.length}; skipped 0.`)).toBeVisible();
  expect(snapshot()).toEqual(before);
});
