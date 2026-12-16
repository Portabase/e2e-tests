import {expect, Page, test} from "@playwright/test";
import {execFileSync} from "node:child_process";
import path from "node:path";
import {agentVersion as readAgentVersion, isOlderThan} from "./helpers/agent";
import {get as getProject} from "./helpers/project";
import {backupRows, selectTab, uuid} from "./helpers/project-backups";
import {get as getStorage} from "./helpers/storage";
import {navigateVia, openOverlay} from "./helpers/ui";
import {LOCAL_STORAGE_PATH} from "./helpers/session";

test.use({storageState: LOCAL_STORAGE_PATH});

const MIN_READABLE_PATHS_AGENT_VERSION = "1.29.0";
const localStorageName = "System";
const projectName = "Docker";
const databaseName = "Docker web server";
const databaseFolder = "docker-web-server-ab623145";
const serverCompose = path.resolve(__dirname, "../docker/server/docker-compose.yml");
const dateFolder = String.raw`\d{4}-\d{2}-\d{2}`;
const archiveName = String.raw`[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.tar\.gz(\.enc)?`;

let agentVersion = "";
let databaseUrl = "";
let backupFolder = "";

test.beforeEach(async ({page}) => {
    if (!agentVersion) agentVersion = await readAgentVersion(page, "Agent A");
    test.skip(
        isOlderThan(agentVersion, MIN_READABLE_PATHS_AGENT_VERSION),
        `Readable folder names need agent ${MIN_READABLE_PATHS_AGENT_VERSION} or later, Agent A runs ${agentVersion}`,
    );
});

function localBackupFiles() {
    return execFileSync("docker", [
        "compose", "-f", serverCompose,
        "exec", "-T", "app",
        "sh", "-c", 'cd "$PRIVATE_PATH/uploads" && find . -type f -name "*.tar.gz*" ! -name "*.meta"',
    ], {encoding: "utf8"}).split("\n").filter(Boolean).map(file => file.replace(/^\.\//, ""));
}

async function setReadablePaths(page: Page, enabled: boolean) {
    await page.goto("/dashboard/storages/channels");
    const storageCard = getStorage(page, localStorageName);
    await expect(async () => {
        if (!(await storageCard.isVisible())) await page.getByLabel("Go to next page").click();
        await expect(storageCard).toBeVisible({timeout: 2000});
    }).toPass({timeout: 30_000});
    const readablePaths = page.getByRole("switch", {name: "Readable folder names"});
    await openOverlay(storageCard.getByRole("button"), readablePaths);
    if ((await readablePaths.isChecked()) !== enabled) {
        await readablePaths.click();
        await expect(page.getByText(`Storage channel "${localStorageName}" has been successfully updated.`)).toBeVisible();
    }
    await expect(readablePaths).toBeChecked({checked: enabled});
    await page.keyboard.press("Escape");
    await expect(readablePaths).toBeHidden();
}

async function backupAndFindArchive(page: Page) {
    await page.goto(databaseUrl);
    await expect(backupRows(page).first()).toContainText(uuid);
    const referencesBefore = new Set((await backupRows(page).allInnerTexts()).map(row => row.match(uuid)?.[0]));
    const filesBefore = new Set(localBackupFiles());
    const confirm = page.getByRole("button", {name: "Yes, create backup", exact: true});
    await openOverlay(page.getByRole("button", {name: "Backup", exact: true}), confirm);
    await confirm.click();
    await expect(async () => {
        const newBackups = (await backupRows(page).allInnerTexts()).filter(row => !referencesBefore.has(row.match(uuid)?.[0]));
        expect(newBackups.some(row => /\bsuccess\b/.test(row))).toBe(true);
    }).toPass({timeout: 180_000, intervals: [2_000, 4_000]});
    const createdArchives = localBackupFiles().filter(file => !filesBefore.has(file));
    expect(createdArchives).toHaveLength(1);
    return createdArchives[0];
}

async function restoreLatestFromLocalStorage(page: Page) {
    await page.goto(databaseUrl);
    await selectTab(page, "Restoration");
    const restorationRows = page.getByRole("tabpanel", {name: "Restoration"}).locator("tbody tr");
    await expect(restorationRows.first()).toContainText(uuid);
    const referencesBefore = new Set((await restorationRows.allInnerTexts()).map(row => row.match(uuid)?.[0]));

    await selectTab(page, "Backup");
    const restoreItem = page.getByRole("menuitem", {name: "Restore", exact: true});
    await openOverlay(backupRows(page).first().getByRole("button", {name: "Open menu"}), restoreItem);
    const dialog = page.getByRole("dialog", {name: "Restore backup ?"});
    await openOverlay(restoreItem, dialog);
    await dialog.getByRole("button").filter({has: page.getByRole("heading", {name: localStorageName, exact: true})}).click();
    await dialog.getByRole("button", {name: "Confirm", exact: true}).click();
    await expect(page.getByText("Restoration has been successfully created.")).toBeVisible();

    await expect(async () => {
        await page.reload();
        await selectTab(page, "Restoration");
        await expect(restorationRows.first()).toContainText(uuid, {timeout: 5_000});
        const newRestorations = (await restorationRows.allInnerTexts()).filter(row => !referencesBefore.has(row.match(uuid)?.[0]));
        expect(newRestorations.some(row => /\bsuccess\b/.test(row))).toBe(true);
    }).toPass({timeout: 180_000, intervals: [5_000]});
}

test.describe.serial("Readable folder names", () => {
    test("Turn on readable folder names for the local storage", async ({page}) => {
        await setReadablePaths(page, true);
    });

    test("A backup lands in the project and database folder and restores", async ({page}) => {
        test.setTimeout(8 * 60_000);
        await page.goto("/dashboard/projects");
        await navigateVia(page, getProject(page, projectName), /\/dashboard\/projects\/[^/]+$/);
        await navigateVia(page, page.locator('a[href*="/database/"]').filter({hasText: databaseName}), /\/database\/[^/]+$/);
        databaseUrl = page.url();

        const archive = await backupAndFindArchive(page);
        expect(archive).toMatch(new RegExp(`/[a-z0-9-]+/${databaseFolder}/${dateFolder}/${archiveName}$`));
        backupFolder = archive.split("/").slice(0, -4).join("/");

        await restoreLatestFromLocalStorage(page);
    });

    test("Turning the option off brings back the opaque path", async ({page}) => {
        test.setTimeout(5 * 60_000);
        await setReadablePaths(page, false);
        const archive = await backupAndFindArchive(page);
        expect(archive.startsWith(`${backupFolder}/`)).toBe(true);
        expect(archive.slice(backupFolder.length + 1)).toMatch(new RegExp(`^${dateFolder}/${archiveName}$`));
    });
});
