import {expect, Page, test} from "@playwright/test";
import {execFileSync} from "node:child_process";
import path from "node:path";
import {configureBackupPolicies, createBackupProject, waitForSuccessfulBackup, waitForSuccessfulRestore} from "./helpers/project-backups";
import {openOverlay} from "./helpers/ui";
import {LOCAL_STORAGE_PATH} from "./helpers/session";

test.use({storageState: LOCAL_STORAGE_PATH});

const pitrGroup = {
    name: "PITR",
    types: ["postgresql-cluster"],
    storage: "garage",
    databases: ["PostgreSQL PITR cluster"],
};

const dataSourcesCompose = path.resolve(__dirname, "../docker/data-sources/docker-compose.yml");

function pitrCard(page: Page) {
    return page.locator('[data-slot="card"]').filter({
        has: page.locator('[data-slot="card-title"]').getByText("Point-in-time recovery", {exact: true}),
    });
}

function runSql(statement: string) {
    return execFileSync("docker", [
        "compose", "-f", dataSourcesCompose,
        "exec", "-T", "postgresql-pitr",
        "psql", "-U", "backup", "-d", "backup_e2e", "-v", "ON_ERROR_STOP=1", "-At", "-c", statement,
    ], {encoding: "utf8"}).trim();
}

function databaseNow() {
    return Number(runSql("SELECT (extract(epoch FROM now()) * 1000)::bigint"));
}

async function restorableUntil(page: Page) {
    const restorableTime = pitrCard(page).getByText("Restorable until").first().locator("time");
    await expect(restorableTime).toBeVisible();
    return new Date((await restorableTime.getAttribute("datetime"))!).getTime();
}

let sourceUrl = "";
let firstRestorableUntil = 0;

test.describe.serial("Point-in-time recovery", () => {
    test("Create the PITR project and let WAL stream", async ({page}) => {
        test.setTimeout(5 * 60_000);
        const project = await createBackupProject(page, pitrGroup);
        await configureBackupPolicies(page, pitrGroup.storage);
        sourceUrl = project.databaseUrls[0];
        await page.goto(sourceUrl);
        await expect(async () => {
            await page.reload();
            await expect(pitrCard(page).getByText("streaming", {exact: true})).toBeVisible({timeout: 5000});
        }).toPass({timeout: 3 * 60_000, intervals: [5_000]});
    });

    test("Take a base backup and see WAL become restorable", async ({page}) => {
        test.setTimeout(8 * 60_000);
        await page.goto(sourceUrl);
        const backupButton = page.getByRole("button", {name: "Backup", exact: true});
        const confirm = page.getByRole("button", {name: "Yes, create backup", exact: true});
        await openOverlay(backupButton, confirm);
        await confirm.click();
        await waitForSuccessfulBackup(page, sourceUrl);
        const backupFinishedAt = databaseNow();
        runSql("INSERT INTO pitr_marker (label) VALUES ('first'); SELECT pg_switch_wal();");

        await expect(async () => {
            await page.reload();
            await expect(pitrCard(page).getByText("Restorable until")).toBeVisible({timeout: 5000});
            firstRestorableUntil = await restorableUntil(page);
            expect(firstRestorableUntil).toBeGreaterThan(backupFinishedAt);
        }).toPass({timeout: 3 * 60_000, intervals: [5_000]});
    });

    test("Restorable until moves forward after more writes", async ({page}) => {
        test.setTimeout(5 * 60_000);
        runSql("INSERT INTO pitr_marker (label) VALUES ('second'); SELECT pg_switch_wal();");
        await page.goto(sourceUrl);
        await expect(async () => {
            await page.reload();
            await expect(pitrCard(page).getByText("Restorable until")).toBeVisible({timeout: 5000});
            expect(await restorableUntil(page)).toBeGreaterThan(firstRestorableUntil);
        }).toPass({timeout: 3 * 60_000, intervals: [5_000]});
        await expect(pitrCard(page).getByText("streaming", {exact: true})).toBeVisible();
    });

    test("Restore to the latest moment", async ({page}) => {
        test.setTimeout(10 * 60_000);
        await page.goto(sourceUrl);
        const trigger = page.getByRole("button", {name: "Restore to a point in time", exact: true});
        const dialog = page.getByRole("dialog", {name: "Restore to a point in time", exact: true});
        await openOverlay(trigger, dialog);
        await dialog.getByRole("radio", {name: "Latest moment"}).check();
        await expect(dialog.getByRole("combobox")).toContainText("garage");
        await dialog.getByRole("button", {name: "Confirm", exact: true}).click();
        await expect(dialog).toBeHidden();
        await waitForSuccessfulRestore(page, sourceUrl);
        const restoration = page.getByRole("row").filter({has: page.getByRole("cell", {name: "success", exact: true})}).first();
        await restoration.getByRole("button").filter({has: page.locator("svg.lucide-file-text")}).click();
        await expect(page.getByRole("dialog").getByText("PostgreSQL replays WAL to").first()).toBeVisible();
    });
});
