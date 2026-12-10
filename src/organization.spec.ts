import {expect, Page, test} from "@playwright/test";
import {getOrganizationRow, switchToDefault} from "./helpers/access-management";
import {LOCAL_STORAGE_PATH} from "./helpers/session";
import {openOverlay} from "./helpers/ui";

test.use({storageState: LOCAL_STORAGE_PATH});
test.describe.configure({mode: "serial", retries: 0});

const defaultName = "Default Organization";
const renamed = "Default Organization E2E";

async function renameDefault(page: Page, from: string, to: string) {
    await page.goto("/dashboard/settings");
    const dialog = page.getByRole("dialog", {name: `Edit ${from}`, exact: true});
    const header = page.getByText("Organization settings", {exact: true}).locator("..");
    await openOverlay(header.locator('[aria-haspopup="dialog"]').first(), dialog);

    const slug = dialog.getByLabel("Slug", {exact: true});
    await expect(slug).toBeDisabled();
    await expect(slug).toHaveValue("default");
    await expect(dialog.getByText('The default organization keeps the slug "default".', {exact: true})).toBeVisible();

    await dialog.getByLabel("Name", {exact: true}).fill(to);
    await dialog.getByRole("button", {name: "Update", exact: true}).click();
    await expect(page.getByText("Organization has been successfully updated.", {exact: true})).toBeVisible();
}

test.describe.serial("Default organization", () => {
    test("Edit the default organization, keeping its slug", async ({page}) => {
        await page.goto("/dashboard/home");
        await switchToDefault(page);

        await renameDefault(page, defaultName, renamed);
        await page.goto("/dashboard/admin/organizations");
        await expect(getOrganizationRow(page, `${renamed} (default)`)).toBeVisible();

        await renameDefault(page, `${renamed} (default)`, defaultName);
        await page.goto("/dashboard/admin/organizations");
        await expect(getOrganizationRow(page, defaultName)).toBeVisible();
        await expect(page.getByText(`${renamed} (default)`)).toHaveCount(0);
    });

    test("The default organization cannot be deleted", async ({page}) => {
        await page.goto("/dashboard/settings");
        await expect(page.getByText("Organization settings", {exact: true})).toBeVisible();
        await expect(page.getByRole("button", {name: "Delete Organization"})).toHaveCount(0);

        await page.goto("/dashboard/admin/organizations");
        await expect(page.getByRole("heading", {name: "Active organizations"})).toBeVisible();
        await expect(getOrganizationRow(page, defaultName).locator("svg.lucide-trash-2")).toHaveCount(0);
        await expect(getOrganizationRow(page, "Organization A").locator("svg.lucide-trash-2")).toHaveCount(1);
    });
});
