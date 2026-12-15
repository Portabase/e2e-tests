import {expect, Page, test} from "@playwright/test";
import {execFileSync} from "node:child_process";
import path from "node:path";
import {configureBackupPolicies, createBackupProject, waitForSuccessfulBackup, waitForSuccessfulRestore} from "./helpers/project-backups";
import {get as getAgent} from "./helpers/agent";
import {navigateVia, openOverlay} from "./helpers/ui";
import {LOCAL_STORAGE_PATH} from "./helpers/session";

test.use({storageState: LOCAL_STORAGE_PATH});

const pitrGroup = {
    name: "PITR",
    types: ["postgresql-cluster"],
    storage: "garage",
    databases: ["PostgreSQL PITR cluster"],
};

const dashboardGroup = {
    name: "PITR from the dashboard",
    types: ["postgresql-cluster"],
    storage: undefined,
    databases: ["PostgreSQL PITR dashboard cluster"],
};

const dashboardSource = {
    name: dashboardGroup.databases[0],
    type: "postgresql-cluster",
    host: "postgresql-pitr",
    port: 5432,
    username: "portabase_backup",
    password: "backup",
    database: "postgres",
    options: {method: "physical", pitr: false, log_ship_seconds: 10},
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

async function openAgentA(page: Page) {
    await page.goto("/dashboard/agents");
    await navigateVia(page, getAgent(page, "Agent A"), /\/dashboard\/agents\/.+/);
}

// The dashboard only turns PITR on for agents at MIN_LOG_STREAM_AGENT_VERSION or later.
const MIN_PITR_AGENT_VERSION = "1.29.0";
let agentVersion = "";

test.beforeEach(async ({page}) => {
    if (!agentVersion) {
        await page.goto("/dashboard/agents");
        agentVersion = (await getAgent(page, "Agent A").getByText(/^v\d+\.\d+\.\d+/).innerText()).slice(1);
    }
    test.skip(
        agentVersion.localeCompare(MIN_PITR_AGENT_VERSION, undefined, {numeric: true}) < 0,
        `PITR needs agent ${MIN_PITR_AGENT_VERSION} or later, Agent A runs ${agentVersion}`,
    );
});

async function waitForStreaming(page: Page, url: string) {
    await page.goto(url);
    await expect(async () => {
        await page.reload();
        await expect(pitrCard(page).getByText("streaming", {exact: true})).toBeVisible({timeout: 5000});
    }).toPass({timeout: 3 * 60_000, intervals: [5_000]});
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
        await waitForStreaming(page, sourceUrl);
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

    test("The card reports archived WAL and a physical restoration explains how to start", async ({page}) => {
        await page.goto(sourceUrl);
        await expect(pitrCard(page).getByText("WAL archived", {exact: true})).toBeVisible();
        await expect(pitrCard(page).getByText(/^\d+(\.\d+)? (Bytes|KB|MB|GB)$/).first()).toBeVisible();
        await page.goto(`${sourceUrl}?tab=restore`);
        const restoration = page.getByRole("row").filter({has: page.getByRole("cell", {name: "success", exact: true})}).first();
        await expect(restoration.getByText("Data directory ready: Postgres replays the WAL at first start.")).toBeVisible();
        await restoration.getByRole("button", {name: "How to start", exact: true}).click();
        await expect(page.getByRole("dialog").getByText("PostgreSQL replays WAL to").first()).toBeVisible();
    });

    test("A backup's Restore opens the point-in-time form at its base", async ({page}) => {
        await page.goto(sourceUrl);
        const backup = page.getByRole("row").filter({has: page.getByRole("cell", {name: "success", exact: true})}).first();
        const restoreItem = page.getByRole("menuitem", {name: "Restore", exact: true});
        const dialog = page.getByRole("dialog", {name: "Restore to a point in time", exact: true});
        await expect(async () => {
            if (!(await dialog.isVisible())) {
                await openOverlay(backup.getByRole("button", {name: "Open menu"}), restoreItem, 5000);
                await restoreItem.click({timeout: 2000});
            }
            await expect(dialog).toBeVisible({timeout: 2000});
        }).toPass({timeout: 30_000});
        await expect(dialog.getByRole("radio", {name: "Point in time"})).toBeChecked();
        await expect(dialog.getByLabel("Date and time (your local time)")).not.toHaveValue("");
        await expect(dialog.getByText(/^Uses the base of .+, replays .+ of WAL$/)).toBeVisible();
        await expect(dialog.getByRole("radio", {name: "This backup only (no WAL replay)"})).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
    });
});

test("Turn PITR on from the dashboard for a source the agent has no file for", async ({page}) => {
    test.setTimeout(6 * 60_000);
    await openAgentA(page);
    const addDialog = page.getByRole("dialog", {name: "Add database", exact: true});
    await openOverlay(page.getByRole("button", {name: "Add database", exact: true}), addDialog);
    await addDialog.getByRole("tab", {name: "JSON", exact: true}).click();
    await addDialog.getByRole("textbox").fill(JSON.stringify(dashboardSource));
    await addDialog.getByRole("button", {name: "Create", exact: true}).click();
    await expect(page.getByText("Database created")).toBeVisible();
    const project = await createBackupProject(page, dashboardGroup);

    await openAgentA(page);
    await page.getByPlaceholder("Search by name").fill(dashboardSource.name);
    const card = page.locator('[data-slot="card"]').filter({hasText: dashboardSource.name});
    const configDialog = page.getByRole("dialog", {name: "Configure database", exact: true});
    await openOverlay(card.locator("button:has(svg.lucide-settings)"), configDialog);
    const pitrSwitch = configDialog.getByRole("switch", {name: "Point-in-time recovery", exact: true});
    await expect(pitrSwitch).toBeEnabled();
    await pitrSwitch.check();
    await configDialog.getByRole("button", {name: "Save", exact: true}).click();
    await expect(page.getByText("Database updated")).toBeVisible();

    await waitForStreaming(page, project.databaseUrls[0]);
});
