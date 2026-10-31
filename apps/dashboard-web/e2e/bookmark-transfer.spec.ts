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
	await expect(dialog.getByLabel("Target compatibility")).toHaveCount(0);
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

test("resumes the selected target independently of the peer template and the file format", async ({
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
	await expect(dialog.getByLabel("Target compatibility")).toHaveValue("safari");
	await dialog.getByLabel("Target compatibility").selectOption("chrome");
	await dialog.getByLabel("Exclude separators from sync").uncheck();
	const entry = '<DT><A HREF="about:example">Reference</A>';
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
	expect(html).toContain("about:example");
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
			url: "about:example",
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
	await expect(dialog.getByLabel("Target compatibility")).toBeDisabled();
	await expect(dialog.getByLabel("Target compatibility")).toHaveValue("chrome");
	await expect(
		dialog.getByLabel("Exclude separators from sync"),
	).not.toBeChecked();
	await expect(
		dialog.getByLabel("Exclude separators from sync"),
	).toBeDisabled();
	const verify = dialog.getByRole("button", { name: "Verify exported tree" });
	const observation = dialog.getByLabel("Select a new export from the peer");
	await observation.setInputFiles(upload(`<DL>${entry}${entry}</DL>`));
	await verify.click();
	await expect(dialog.getByText(/The trees differ/)).toBeVisible();
	await observation.setInputFiles(
		upload(
			"<DL><DT><H3>Imported</H3></DT><DL>" +
				entry
					.replace("about:example", "chrome://example/")
					.replace("<A HREF=", '<A ID="new-id" HREF=') +
				"</DL></DL>",
		),
	);
	await dialog
		.getByLabel("Use the contents of the single outer folder")
		.check();
	await verify.click();
	await expect(
		dialog.getByText("Verified against the peer’s exported tree"),
	).toBeVisible();
	const nextPreview = page.waitForRequest(
		(request) =>
			request.method() === "POST" &&
			new URL(request.url()).pathname === "/api/v1/sync/preview",
	);
	await dialog.getByRole("button", { name: "Merge preview" }).click();
	expect((await nextPreview).postDataJSON().localNodes).toMatchObject([
		{ title: "Reference", url: "about:example" },
	]);
	await expect(
		dialog.getByRole("button", { name: "Apply merge" }),
	).toBeEnabled();
});

test("protects only marked folders and invalidates a preview when preferences change", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(page, `Toolbar ${run}`);
	const dialog = await openTransferDialog(page);
	await dialog
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	await dialog.getByLabel("Target compatibility").selectOption("chrome");
	const paste = dialog.getByLabel("Or paste the document");
	await paste.fill(
		"<DL><DT><H3>Same</H3></DT><DL></DL><DT><H3>Same</H3></DT><DL></DL></DL>",
	);
	await dialog
		.getByRole("button", { name: "Choose a toolbar folder from the file" })
		.click();
	const toolbar = dialog.getByLabel(
		"Top-level folder to use as the bookmarks toolbar",
	);
	await toolbar.selectOption({ label: "2 · Same" });
	await expect(toolbar).toHaveValue("1");
	await paste.fill("<DL></DL>");
	await expect(toolbar).toHaveCount(0);
	await dialog
		.getByLabel("Or paste the document")
		.fill(
			'<DL><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Toolbar</H3></DT><DL></DL><DT><H3>Other</H3></DT><DL></DL></DL>',
		);
	await dialog.getByRole("button", { name: "Merge preview" }).click();
	await expect(
		dialog.getByText(/Folders protected in this preview/),
	).toHaveText("Folders protected in this preview — Toolbar");
	const protect = dialog.getByLabel(
		"Protect folders marked as special in the file",
	);
	await protect.uncheck();
	await expect(dialog.getByRole("button", { name: "Apply merge" })).toHaveCount(
		0,
	);
	await expect(dialog.getByText(/The input or target changed/)).toBeVisible();
	await protect.check();
	await dialog.getByRole("button", { name: "Apply merge" }).click();
	const download = page.waitForEvent("download");
	await dialog
		.getByRole("button", { name: "Download merged bookmarks" })
		.click();
	const content = await readFile(await (await download).path(), "utf8");
	expect(content).toContain('<H3 PERSONAL_TOOLBAR_FOLDER="true">Toolbar</H3>');
	expect(content).toContain("<H3>Other</H3>");
});

test("warns before Safari HTML writeback and rejects an export with collapsed bookmarks", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(page, `Safari ${run}`);
	const dialog = await openTransferDialog(page);
	await dialog
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	await dialog.getByLabel("Target compatibility").selectOption("safari");
	const start = "<H1>Bookmarks</H1><DT><H3>Favorites</H3><DL><p></DL><p>";
	const first = '<DT><A HREF="https://one.example">Same</A>';
	const last = '<DT><A HREF="https://two.example">Same</A>';
	await dialog.getByLabel("Or paste the document").fill(start + first + last);
	await dialog.getByRole("button", { name: "Merge preview" }).click();
	await expect(dialog.getByRole("alert")).toContainText("Safari may combine");
	await dialog.getByRole("button", { name: "Apply merge" }).click();
	const download = dialog.getByRole("button", {
		name: "Download merged bookmarks",
	});
	await download.click();
	const warning = page.getByRole("dialog", {
		name: "The target may change these bookmarks",
	});
	await expect(warning).toContainText("Same");
	const downloading = page.waitForEvent("download");
	await warning.getByRole("button", { name: "Download HTML anyway" }).click();
	const html = await readFile(await (await downloading).path(), "utf8");
	expect(html).toContain("https://one.example");
	expect(html).toContain("https://two.example");
	await dialog.getByLabel("Select a new export from the peer").setInputFiles({
		name: "Bookmarks.html",
		mimeType: "text/html",
		buffer: Buffer.from(start + last),
	});
	await dialog.getByRole("button", { name: "Verify exported tree" }).click();
	await expect(dialog.getByRole("alert")).toContainText("The trees differ");
	await dialog.getByLabel("Output format").selectOption("tree_json");
	const backup = page.waitForEvent("download");
	await download.click();
	expect((await backup).suggestedFilename()).toMatch(/\.json$/u);
});
