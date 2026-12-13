import {Download, expect, Locator, Page, test} from "@playwright/test";
import {readFileSync, statSync} from "node:fs";
import {get} from "./helpers/project";
import {backupRows} from "./helpers/project-backups";
import {LOCAL_STORAGE_PATH} from "./helpers/session";
import {navigateVia, openOverlay} from "./helpers/ui";

test.use({storageState: LOCAL_STORAGE_PATH});
test.describe.configure({mode: "serial", retries: 0});

const source = {project: "PostgreSQL", database: "PostgreSQL 17"};
const PROJECT_DETAIL_URL = /\/dashboard\/projects\/[^/]+$/;
const DATABASE_DETAIL_URL = /\/dashboard\/projects\/[^/]+\/database\/[^/]+$/;
const uuid = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/i;

let databaseUrl = "";
let encryptedFile: {name: string; buffer: Buffer} | undefined;

async function openDatabase(page: Page) {
    if (databaseUrl) {
        await page.goto(databaseUrl);
        return;
    }
    await page.goto("/dashboard/projects");
    await navigateVia(page, get(page, source.project), PROJECT_DETAIL_URL);
    await navigateVia(page, page.locator('a[href*="/database/"]').filter({hasText: source.database}), DATABASE_DETAIL_URL);
    databaseUrl = page.url();
}

async function references(page: Page) {
    await expect(backupRows(page).filter({hasText: uuid}).first()).toBeVisible();
    const texts = await backupRows(page).allInnerTexts();
    return texts.map(text => text.match(uuid)?.[0]).filter((reference): reference is string => !!reference);
}

// A tab switch right after a download can be undone: the download's refresh may reload the page,
// which then opens the tab named in the URL. Click until the tab is really selected.
async function selectTab(page: Page, name: "Backup" | "Restoration") {
    const tab = page.getByRole("tab", {name, exact: true});
    await expect(async () => {
        if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click({timeout: 2000});
        await expect(tab).toHaveAttribute("aria-selected", "true", {timeout: 2000});
    }).toPass({timeout: 15_000});
}

async function openRowAction(page: Page, row: Locator, action: "Download" | "Restore") {
    const item = page.getByRole("menuitem", {name: action, exact: true});
    const dialog = page.getByRole("dialog", {name: `${action} backup ?`, exact: true});
    // The backups table re-renders after a tab switch or a refresh, which can swallow the menu click.
    await expect(async () => {
        if (!(await dialog.isVisible())) {
            await selectTab(page, "Backup");
            await openOverlay(row.getByRole("button", {name: "Open menu"}), item, 5000);
            await item.click({timeout: 2000});
        }
        await expect(dialog).toBeVisible({timeout: 2000});
    }).toPass({timeout: 30_000});
    const storage = dialog.locator("button:not([disabled])").filter({hasText: "SUCCESS"}).first();
    await expect(storage).toBeVisible();
    await storage.click();
    return dialog;
}

async function restore(page: Page, row: Locator) {
    await selectTab(page, "Restoration");
    const panel = page.getByRole("tabpanel", {name: "Restoration"});
    const successes = panel.getByRole("cell", {name: "success", exact: true});
    await expect(panel.getByRole("table")).toHaveAttribute("aria-busy", "false");
    const before = await successes.count();

    const dialog = await openRowAction(page, row, "Restore");
    await dialog.getByRole("button", {name: "Confirm", exact: true}).click();
    await expect(dialog).toBeHidden();

    await selectTab(page, "Restoration");
    await expect(successes).toHaveCount(before + 1, {timeout: 180_000});
    await selectTab(page, "Backup");
}

test.describe.serial("Encrypted backups", () => {
    test("Encrypt the backups of one database", async ({page}) => {
        await openDatabase(page);
        await page.getByRole("button", {name: "Backups not encrypted, click to encrypt", exact: true}).click();
        await expect(page.getByText("Encryption updated.", {exact: true})).toBeVisible();
        await expect(page.getByRole("button", {name: "Backups encrypted, click to disable", exact: true})).toBeVisible();
    });

    test("Back up, download and restore an encrypted backup", async ({page}) => {
        test.setTimeout(8 * 60_000);
        await openDatabase(page);
        const previous = await references(page);
        expect(previous.length, "the project spec left backups on this database").toBeGreaterThan(0);

        const confirm = page.getByRole("button", {name: "Yes, create backup", exact: true});
        await openOverlay(page.getByRole("button", {name: "Backup", exact: true}), confirm);
        await confirm.click();

        let reference = "";
        await expect(async () => {
            const fresh = (await references(page)).filter(candidate => !previous.includes(candidate));
            expect(fresh).toHaveLength(1);
            reference = fresh[0];
            await expect(backupRows(page).filter({hasText: reference}).getByText("success", {exact: true})).toBeVisible();
        }).toPass({timeout: 180_000, intervals: [2_000, 4_000]});
        const row = backupRows(page).filter({hasText: reference});

        const dialog = await openRowAction(page, row, "Download");
        const downloadPromise = page.waitForEvent("download");
        await dialog.getByRole("button", {name: "Confirm", exact: true}).click();
        const download = await downloadPromise;
        expect(download.suggestedFilename()).toMatch(/\.tar\.gz\.enc$/);
        const filePath = await download.path();
        encryptedFile = {name: download.suggestedFilename(), buffer: readFileSync(filePath!)};

        await restore(page, row);
    });

    test("Import the encrypted backup and restore it", async ({page}) => {
        test.setTimeout(6 * 60_000);
        expect(encryptedFile, "an encrypted backup was downloaded").toBeDefined();
        await openDatabase(page);

        const importDialog = page.getByRole("dialog", {name: "Import Backup", exact: true});
        await openOverlay(page.getByRole("button").filter({has: page.locator("svg.lucide-import")}), importDialog);
        await importDialog.locator('input[type="file"]').setInputFiles({
            name: encryptedFile!.name,
            mimeType: "application/octet-stream",
            buffer: encryptedFile!.buffer,
        });
        await importDialog.getByRole("button", {name: "Upload", exact: true}).click();
        await expect(page.getByText("Backup successfully imported", {exact: true})).toBeVisible();
        await expect(importDialog).toBeHidden();

        const imported = backupRows(page).filter({has: page.getByText("Imported", {exact: true})});
        await expect(imported).toHaveCount(1);
        await expect(imported.getByText("success", {exact: true})).toBeVisible();

        await restore(page, imported);
    });

    test("Download the database backup key", async ({page}) => {
        await openDatabase(page);
        // A click on a freshly loaded page can land before hydration and do nothing (see helpers/ui).
        let download: Download | undefined;
        await expect(async () => {
            const downloadPromise = page.waitForEvent("download", {timeout: 3000});
            await page.getByRole("button", {name: /^Download this database's backup key/}).click();
            download = await downloadPromise;
        }).toPass({timeout: 20_000});
        expect(download!.suggestedFilename()).toMatch(/-backup-key\.bin$/);
        expect(statSync((await download!.path())!).size).toBe(32);
    });

    test("Stop encrypting the database backups", async ({page}) => {
        await openDatabase(page);
        await openOverlay(
            page.getByRole("button", {name: "Backups encrypted, click to disable", exact: true}),
            page.getByRole("button", {name: "Backups not encrypted, click to encrypt", exact: true}),
        );
    });
});
