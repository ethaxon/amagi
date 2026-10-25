import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { dashboardBaseUrl } from "./support/constants";
import { createLibrary, signIn } from "./support/dashboard";

const run = Temporal.Now.instant().epochMilliseconds.toString(36);
const importFolder = `Raindrop ${run}`;
const importedRust = `Rust Book ${run}`;
const importedSolid = `Solid Guide ${run}`;

test("imports a Raindrop CSV through preview and apply, then exports HTML", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(page, `Import ${run}`);
	const dialog = await openTransferDialog(page);
	await dialog
		.getByRole("combobox", { name: "Format", exact: true })
		.selectOption({ label: "Raindrop CSV" });
	await expect(dialog.getByText(/Raindrop\.io’s CSV export/u)).toBeVisible();
	const csv = [
		"id,title,note,excerpt,url,folder,tags,created,cover,highlights,favorite",
		`1,${importedRust},Ownership chapter,,https://e2e-${run}.example/rust-book,${importFolder}/Rust,"rust, docs",2026-11-30T00:00:00Z,,,true`,
		`2,${importedSolid},,Fine-grained reactivity,https://e2e-${run}.example/solid,${importFolder},solid,2026-11-30T00:00:00Z,,,false`,
	].join("\n");
	await dialog.getByLabel("Or paste the document").fill(csv);
	await dialog.getByRole("button", { name: "Merge preview" }).click();
	await dialog
		.getByRole("button", { name: "Apply merge", exact: true })
		.click();
	await expect(
		dialog.getByRole("button", { name: "Download merged bookmarks" }),
	).toBeVisible();
	await page.keyboard.press("Escape");

	await openFolder(page, importFolder);
	const contents = page.getByRole("list", { name: "Folder contents" });
	const solidRow = contents
		.getByRole("listitem")
		.filter({ hasText: importedSolid });
	await expect(solidRow).toContainText("solid");
	await contents
		.getByRole("listitem")
		.filter({
			has: page.getByRole("button", { exact: true, name: "Edit folder Rust" }),
		})
		.locator("button[data-node]")
		.click();
	const rustRow = contents
		.getByRole("listitem")
		.filter({ hasText: importedRust });
	await expect(rustRow).toContainText("rust");
	await expect(rustRow).toContainText("docs");

	await openFolder(page, importFolder);
	const exportDialog = await openTransferDialog(page);
	await exportDialog
		.getByRole("group", { name: "Direction" })
		.getByText("Export", { exact: true })
		.click();
	await exportDialog.getByRole("button", { name: "Merge preview" }).click();
	await exportDialog
		.getByRole("button", { name: "Apply merge", exact: true })
		.click();
	const downloadPromise = page.waitForEvent("download");
	await exportDialog
		.getByRole("button", { name: "Download merged bookmarks" })
		.click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toMatch(/\.html$/u);
	const exported = await readFile(await download.path(), "utf8");
	expect(exported).toContain(`https://e2e-${run}.example/rust-book`);
	expect(exported).toContain(importedSolid);
});

async function openFolder(page: Page, title: string) {
	await page
		.getByRole("tree", { name: "Folders" })
		.getByRole("treeitem")
		.filter({ hasText: title })
		.first()
		.click();
	await expect(page).toHaveURL(/folderId=/u);
}

async function openTransferDialog(page: Page) {
	await page.getByRole("button", { name: "Import / Export" }).click();
	const dialog = page.getByRole("dialog", { name: "Import or export" });
	await expect(dialog).toBeVisible();
	return dialog;
}

test("resumes a Safari HTML writeback and confirms only the complete re-export", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(page, `Writeback ${run}`);
	const peerName = `Safari ${run}`;
	let dialog = await openTransferDialog(page);
	await dialog.getByLabel("Sync peer").selectOption("new");
	await dialog.getByLabel("Peer name").fill(peerName);
	await dialog.getByRole("button", { name: "Create peer" }).click();
	await dialog
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	const upload = (html: string) => ({
		name: "Bookmarks.html",
		mimeType: "text/html",
		buffer: Buffer.from(html),
	});
	const entry = '<DT><A HREF="https://example.org/">Reference</A>';
	await dialog
		.getByLabel("Choose the peer’s current bookmark file")
		.setInputFiles(upload(`<DL>${entry}</DL>`));
	await dialog.getByRole("button", { name: "Merge preview" }).click();
	await dialog.getByRole("button", { name: "Apply merge" }).click();
	const downloading = page.waitForEvent("download");
	await dialog
		.getByRole("button", { name: "Download merged bookmarks" })
		.click();
	const html = await readFile(await (await downloading).path(), "utf8");
	expect(html).toContain("https://example.org/");
	await dialog.getByLabel("Output format").selectOption("tree_json");
	const jsonDownload = page.waitForEvent("download");
	await dialog
		.getByRole("button", { name: "Download merged bookmarks" })
		.click();
	const document = await jsonDownload;
	expect(document.suggestedFilename()).toMatch(/\.json$/u);
	expect(JSON.parse(await readFile(await document.path(), "utf8"))).toEqual([
		{
			nodeType: "bookmark",
			title: "Reference",
			url: "https://example.org/",
			children: [],
		},
	]);
	await page.reload();
	dialog = await openTransferDialog(page);
	await dialog.getByLabel("Sync peer").selectOption({ label: peerName });
	await dialog
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	const verify = dialog.getByRole("button", { name: "Verify exported tree" });
	const observation = dialog.getByLabel("Select a new export from the peer");
	await observation.setInputFiles(upload(`<DL>${entry}${entry}</DL>`));
	await verify.click();
	await expect(dialog.getByText(/The trees differ/)).toBeVisible();
	await observation.setInputFiles(
		upload(html.replace("<A HREF=", '<A ID="new-id" HREF=')),
	);
	await verify.click();
	await expect(
		dialog.getByText("Verified against the peer’s exported tree"),
	).toBeVisible();
});
