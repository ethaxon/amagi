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
	const transfer = await openTransfer(page);
	await page.reload();
	await expect(transfer).toBeVisible();
	await transfer
		.getByRole("combobox", { name: "Format", exact: true })
		.selectOption({ label: "Raindrop CSV" });
	await expect(transfer.getByLabel("Target compatibility")).toHaveCount(0);
	await expect(transfer.getByText(/Raindrop\.io’s CSV export/u)).toBeVisible();
	const csv = [
		"id,title,note,excerpt,url,folder,tags,created,cover,highlights,favorite",
		`1,${importedRust},Ownership chapter,,https://e2e-${run}.example/rust-book,${importFolder}/Rust,"rust, docs",2026-11-30T00:00:00Z,,,true`,
		`2,${importedSolid},,Fine-grained reactivity,https://e2e-${run}.example/solid,${importFolder},solid,2026-11-30T00:00:00Z,,,false`,
	].join("\n");
	await transfer.getByLabel("Or paste the document").fill(csv);
	await transfer.getByRole("button", { name: "Merge preview" }).click();
	await transfer
		.getByRole("button", { name: "Apply merge", exact: true })
		.click();
	await expect(
		transfer.getByRole("button", { name: "Download merged bookmarks" }),
	).toBeVisible();
	await page.getByRole("link", { name: "Back to bookmarks" }).click();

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
	const exporting = await openTransfer(page);
	await exporting
		.getByRole("group", { name: "Direction" })
		.getByText("Export", { exact: true })
		.click();
	await exporting.getByRole("button", { name: "Merge preview" }).click();
	await exporting
		.getByRole("button", { name: "Apply merge", exact: true })
		.click();
	const downloadPromise = page.waitForEvent("download");
	await exporting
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
	await expect(page).toHaveURL(/\/libraries\/[^/]+\/[^/?]+$/u);
}

async function openTransfer(page: Page) {
	await page.getByRole("link", { name: "Import / Export" }).click();
	const transfer = page.getByRole("region", { name: "Import or export" });
	await expect(transfer).toBeVisible();
	return transfer;
}

test("resumes the selected target independently of the peer template and the file format", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(page, `Writeback ${run}`);
	const peerName = `Safari ${run}`;
	const transfer = await openTransfer(page);
	await transfer.getByLabel("Sync peer").selectOption("new");
	await transfer.getByLabel("Peer name").fill(peerName);
	await transfer.getByRole("button", { name: "Create peer" }).click();
	await transfer
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	const upload = (html: string) => ({
		name: "Bookmarks.html",
		mimeType: "text/html",
		buffer: Buffer.from(html),
	});
	await expect(transfer.getByLabel("Target compatibility")).toHaveValue(
		"safari",
	);
	await transfer.getByLabel("Target compatibility").selectOption("chrome");
	await transfer.getByLabel("Exclude separators from sync").uncheck();
	const entry = '<DT><A HREF="about:example">Reference</A>';
	await transfer
		.getByLabel("Choose the peer’s current bookmark file")
		.setInputFiles(upload(`<DL>${entry}</DL>`));
	await transfer.getByRole("button", { name: "Merge preview" }).click();
	await transfer.getByRole("button", { name: "Apply merge" }).click();
	const downloading = page.waitForEvent("download");
	await transfer
		.getByRole("button", { name: "Download merged bookmarks" })
		.click();
	const html = await readFile(await (await downloading).path(), "utf8");
	expect(html).toContain("about:example");
	await transfer.getByLabel("Output format").selectOption("tree_json");
	const jsonDownload = page.waitForEvent("download");
	await transfer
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
	await expect(transfer.getByLabel("Sync peer")).toContainText(peerName);
	await expect(
		transfer.getByRole("radio", { name: "Two-way sync" }),
	).toBeChecked();
	await expect(transfer.getByLabel("Output format")).toHaveValue("tree_json");
	await expect(transfer.getByLabel("Target compatibility")).toBeDisabled();
	await expect(transfer.getByLabel("Target compatibility")).toHaveValue(
		"chrome",
	);
	await expect(
		transfer.getByLabel("Exclude separators from sync"),
	).not.toBeChecked();
	await expect(
		transfer.getByLabel("Exclude separators from sync"),
	).toBeDisabled();
	const verify = transfer.getByRole("button", { name: "Verify exported tree" });
	const observation = transfer.getByLabel("Select a new export from the peer");
	await observation.setInputFiles(upload(`<DL>${entry}${entry}</DL>`));
	await verify.click();
	await expect(transfer.getByText(/The trees differ/)).toBeVisible();
	await observation.setInputFiles(
		upload(
			"<DL><DT><H3>Imported</H3></DT><DL>" +
				entry
					.replace("about:example", "chrome://example/")
					.replace("<A HREF=", '<A ID="new-id" HREF=') +
				"</DL></DL>",
		),
	);
	await transfer
		.getByLabel("Use the contents of the single outer folder")
		.check();
	await verify.click();
	await expect(
		transfer.getByText("Verified against the peer’s exported tree"),
	).toBeVisible();
	const nextPreview = page.waitForRequest(
		(request) =>
			request.method() === "POST" &&
			new URL(request.url()).pathname === "/api/v1/sync/preview",
	);
	await transfer.getByRole("button", { name: "Merge preview" }).click();
	expect((await nextPreview).postDataJSON().localNodes).toMatchObject([
		{ title: "Reference", url: "about:example" },
	]);
	await expect(
		transfer.getByRole("button", { name: "Apply merge" }),
	).toBeEnabled();
});

test("protects only marked folders and invalidates a preview when preferences change", async ({
	page,
}) => {
	await signIn(page, dashboardBaseUrl);
	await createLibrary(page, `Toolbar ${run}`);
	const transfer = await openTransfer(page);
	await transfer
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	await transfer.getByLabel("Target compatibility").selectOption("chrome");
	const paste = transfer.getByLabel("Or paste the document");
	await paste.fill(
		"<DL><DT><H3>Same</H3></DT><DL></DL><DT><H3>Same</H3></DT><DL></DL></DL>",
	);
	await transfer
		.getByRole("button", { name: "Choose a toolbar folder from the file" })
		.click();
	const toolbar = transfer.getByLabel(
		"Top-level folder to use as the bookmarks toolbar",
	);
	await toolbar.selectOption({ label: "2 · Same" });
	await expect(toolbar).toHaveValue("1");
	await paste.fill("<DL></DL>");
	await expect(toolbar).toHaveCount(0);
	await transfer
		.getByLabel("Or paste the document")
		.fill(
			'<DL><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Toolbar</H3></DT><DL></DL><DT><H3>Other</H3></DT><DL></DL></DL>',
		);
	await transfer.getByRole("button", { name: "Merge preview" }).click();
	await expect(
		transfer.getByText(/Folders protected in this preview/),
	).toHaveText("Folders protected in this preview — Toolbar");
	const protect = transfer.getByLabel(
		"Protect folders marked as special in the file",
	);
	await protect.uncheck();
	await expect(
		transfer.getByRole("button", { name: "Apply merge" }),
	).toHaveCount(0);
	await expect(transfer.getByText(/The input or target changed/)).toBeVisible();
	await protect.check();
	await transfer.getByRole("button", { name: "Apply merge" }).click();
	const download = page.waitForEvent("download");
	await transfer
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
	const transfer = await openTransfer(page);
	await transfer
		.getByRole("group", { name: "Direction" })
		.getByText("Two-way sync")
		.click();
	await transfer.getByLabel("Target compatibility").selectOption("safari");
	const start = "<H1>Bookmarks</H1><DT><H3>Favorites</H3><DL><p></DL><p>";
	const first = '<DT><A HREF="https://one.example">Same</A>';
	const last = '<DT><A HREF="https://two.example">Same</A>';
	await transfer.getByLabel("Or paste the document").fill(start + first + last);
	await transfer.getByRole("button", { name: "Merge preview" }).click();
	await expect(transfer.getByRole("alert")).toContainText("Safari may combine");
	await transfer.getByRole("button", { name: "Apply merge" }).click();
	const download = transfer.getByRole("button", {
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
	await transfer.getByLabel("Select a new export from the peer").setInputFiles({
		name: "Bookmarks.html",
		mimeType: "text/html",
		buffer: Buffer.from(start + last),
	});
	await transfer.getByRole("button", { name: "Verify exported tree" }).click();
	await expect(transfer.getByRole("alert")).toContainText("The trees differ");
	await transfer.getByLabel("Output format").selectOption("tree_json");
	const backup = page.waitForEvent("download");
	await download.click();
	expect((await backup).suggestedFilename()).toMatch(/\.json$/u);
});
