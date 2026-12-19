import {expect, test} from "@playwright/test";
import * as fs from "fs";
import {logout} from "./helpers/auth";
import {remove} from "./helpers/agent";
import {switchToDefault} from "./helpers/access-management";
import {agentB, projectGroups} from "./helpers/project-backups";
import {API_KEY_PATH, LOCAL_STORAGE_PATH} from "./helpers/session";


test.use({storageState: LOCAL_STORAGE_PATH});

test.describe.serial( () => {
    test.afterAll(async () => {
        if (fs.existsSync(LOCAL_STORAGE_PATH)) {
            fs.unlinkSync(LOCAL_STORAGE_PATH);
        }
        if (fs.existsSync(API_KEY_PATH)) {
            fs.unlinkSync(API_KEY_PATH);
        }
    });

    test("Deleting agent B detaches its databases", async ({page}) => {
        const databasesCard = page.locator('[data-slot="card"]').filter({
            has: page.locator('[data-slot="card-title"]').getByText("Databases", {exact: true}),
        });
        const databaseTotal = async () => {
            await page.goto("/dashboard/home");
            await expect(databasesCard).toContainText(/\d+\/\d+ online/);
            return Number((await databasesCard.innerText()).match(/\d+\/(\d+) online/)![1]);
        };
        const databasesInProjects = async () => {
            await page.goto("/dashboard/projects");
            await expect(page.getByText(/^\d+ Databases?$/).first()).toBeVisible();
            const counts = await page.getByText(/^\d+ Databases?$/).allInnerTexts();
            return counts.reduce((sum, text) => sum + Number.parseInt(text, 10), 0);
        };
        const agentBInProjects = agentB.filter((database) => projectGroups.some((group) => group.types.includes(database.type))).length;

        await page.goto("/dashboard/home");
        await switchToDefault(page);
        const totalBefore = await databaseTotal();
        const inProjectsBefore = await databasesInProjects();

        await page.goto("/dashboard/agents");
        await remove(page, "Agent B");
        await expect(page.getByText("Agent has been successfully deleted.")).toBeVisible();

        await expect.poll(databaseTotal).toBe(totalBefore - agentB.length);
        await expect.poll(databasesInProjects).toBe(inProjectsBefore - agentBInProjects);
    });

    test("Remove shared storage state", async ({page}) => {
        await test.step("Logout shared authenticated session", async () => {
            if (!fs.existsSync(LOCAL_STORAGE_PATH)) {
                return;
            }

            const content = fs.readFileSync(LOCAL_STORAGE_PATH, "utf-8").trim();
            if (!content || content === "{}") {
                return;
            }

            await page.goto('/dashboard/home');
            await logout(page);
            await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
        });
    });
});
