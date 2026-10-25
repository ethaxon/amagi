import { expect, test } from "@playwright/test";
import { dashboardLocalhostUrl } from "./support/constants";
import { signIn } from "./support/dashboard";

test.use({ baseURL: dashboardLocalhostUrl });

const run = Temporal.Now.instant().epochMilliseconds.toString(36);
const vaultName = `E2E Vault ${run}`;
const passkeyNickname = `E2E key ${run}`;

test("creates a vault, unlocks it with a browser passkey, and hides its contents after locking", async ({
	browserName,
	page,
	context,
}) => {
	test.skip(
		browserName !== "chromium",
		"The virtual authenticator needs the Chrome DevTools Protocol.",
	);
	const cdp = await context.newCDPSession(page);
	await cdp.send("WebAuthn.enable");
	await cdp.send("WebAuthn.addVirtualAuthenticator", {
		options: {
			protocol: "ctap2",
			transport: "internal",
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true,
		},
	});
	await signIn(page, dashboardLocalhostUrl);

	await page.goto("/vault");
	await page.getByRole("button", { name: "New vault" }).first().click();
	await page.getByRole("textbox", { name: "Vault name" }).fill(vaultName);
	await page.getByRole("button", { name: "Create vault" }).click();
	await expect(page.getByText(`Created vault ${vaultName}.`)).toBeVisible();

	const passkeys = page.getByRole("region", { name: "Passkeys" });
	await passkeys.getByRole("button", { name: "Register passkey" }).click();
	await page
		.getByRole("button", { name: "Skip and register Passkey only" })
		.click();
	const register = page.getByRole("dialog", { name: "Register a passkey" });
	await register
		.getByRole("textbox", { name: "Nickname" })
		.fill(passkeyNickname);
	await register
		.getByRole("button", { name: /^(Verify and continue|Continue)$/u })
		.click();
	await expect(page.getByText("Passkey registered.")).toBeVisible();

	await page.getByRole("button", { name: "Dismiss for this session" }).click();
	const unlocked = page.getByRole("region", { name: "Unlocked vault" });
	const unlock = page.getByRole("button", { name: "Unlock with passkey" });
	await expect(unlocked.or(unlock)).toBeVisible();
	if (await unlock.isVisible()) {
		await unlock.click();
	}
	await expect(unlocked).toBeVisible();

	await page.getByRole("button", { name: "Add a bookmark" }).click();
	const composer = page.getByRole("form", { name: /^Add to/u });
	await composer
		.getByRole("textbox", { name: "Address" })
		.fill(`e2e-${run}.example/private`);
	await composer
		.getByRole("textbox", { name: "Title (optional)" })
		.fill(`Private ${run}`);
	await composer.getByRole("button", { name: "Add bookmark" }).click();
	await expect(
		page
			.getByRole("list", { name: "Folder contents" })
			.getByRole("listitem")
			.filter({ hasText: `Private ${run}` }),
	).toBeVisible();

	await unlocked.getByRole("button", { name: "Lock now" }).click();
	await expect(
		page.getByRole("heading", { name: `“${vaultName}” is locked` }),
	).toBeVisible();
	await expect(page.getByText(`Private ${run}`)).toHaveCount(0);

	await passkeys
		.getByRole("button", { name: `Delete passkey ${passkeyNickname}` })
		.click();
	await page.getByRole("button", { name: "Verify and delete" }).click();
	await expect(page.getByText("Passkey deleted.")).toBeVisible();
});
