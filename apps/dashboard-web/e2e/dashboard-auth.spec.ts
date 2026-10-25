import { expect, test } from "@playwright/test";
import { dashboardBaseUrl } from "./support/constants";
import { createLibrary, signIn } from "./support/dashboard";

test("a user can sign in with Dex and restore a deleted bookmark", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(
		page,
		`Playwright ${Temporal.Now.instant().epochMilliseconds}`,
	);

	await page.keyboard.press("n");
	await page.getByRole("textbox", { name: "Address" }).fill("example.org/e2e");
	await page.getByRole("button", { name: "Add bookmark" }).click();
	const contents = page.getByRole("list", { name: "Folder contents" });
	await contents.getByRole("button", { name: /example\.org/u }).click();
	await page.getByRole("button", { name: "Delete bookmark" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Delete bookmark" })
		.click();
	await expect(contents).toHaveCount(0);
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(
		contents.getByRole("button", { name: /example\.org/u }),
	).toBeVisible();
});
