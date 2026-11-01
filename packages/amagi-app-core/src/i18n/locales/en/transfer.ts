export const enTransfer = {
	"transfer.folderMissing":
		"This folder is unavailable. Choose another folder.",
	"transfer.peerMissing": "This peer is unavailable. Choose another peer.",
	"transfer.incompleteReplace":
		"Some input rows could not be read. Resolve the warnings before replacing destination contents.",
	"transfer.replaceDestination":
		"Replace destination contents within this scope",
	"transfer.replaceOneWay": "Replace destination for one-way sync",
	"transfer.paste": "Or paste the document",
	"transfer.treeJson": "Bookmark tree JSON",
	"transfer.treeJsonHint": "Ordered folders, bookmarks and separators.",
	"transfer.outputFormat": "Output format",
	"transfer.bindLocal": "Bind this browser’s bookmarks to this peer",
	"transfer.roundTrip": "Two-way sync",
	"transfer.syncFolder": "Folder to sync",
	"transfer.currentExport": "Choose the peer’s current bookmark file",
	"transfer.previewMerge": "Merge preview",
	"transfer.applyMerge": "Apply merge",
	"transfer.downloadMerged": "Download merged bookmarks",
	"transfer.inspectFolders": "Choose a toolbar folder from the file",
	"transfer.toolbarDetected": "The file already identifies the toolbar folder.",
	"transfer.toolbarFolder": "Top-level folder to use as the bookmarks toolbar",
	"transfer.unspecifiedToolbar": "Leave folders unassigned",
	"transfer.target": "Target compatibility",
	"transfer.generic": "Generic bookmark tree",
	"transfer.protectedNames": "Folders protected in this preview — {names}",
	"transfer.protectFolders": "Protect folders marked as special in the file",
	"transfer.lockRoot": "Prevent new entries at the root",
	"transfer.omitSeparators": "Exclude separators from sync",
	"transfer.projectUrls":
		"Recognize browser URL conversions during preview and verification",
	"transfer.appendWarning":
		"Importing HTML may append bookmarks in another folder instead of updating existing entries. Check the imported tree before verifying.",
	"transfer.outputReady":
		"The output is ready. Downloading a file does not verify the target tree.",
	"transfer.nativeProtection":
		"Browser restrictions apply automatically. Built-in folders are fixed and managed bookmarks are read-only.",
	"transfer.duplicateTitle":
		"Safari may combine sibling folders or bookmarks named “{title}”. For bookmarks, only the last address may survive. Rename the duplicates before importing.",
	"transfer.favoritesRedirect":
		"Safari may move the contents of “Bookmarks Bar” into Favorites.",
	"transfer.separatorLoss": "The target may discard separators in this file.",
	"transfer.preserveTree":
		"Download bookmark tree JSON to preserve the full output. A changed tree cannot be verified.",
	"transfer.writeRiskTitle": "The target may change these bookmarks",
	"transfer.downloadAnyway": "Download HTML anyway",
	"transfer.skipSeparators":
		"This target excludes separators from sync. Existing separators stay on their original side.",
	"transfer.unwrapRoot": "Use the contents of the single outer folder",
	"transfer.invalidWrapper":
		"Select a file with exactly one outer folder or clear the folder option.",
	"transfer.ambiguous":
		"Different addresses became indistinguishable. Give the bookmarks distinct titles and preview again.",
	"transfer.previewAgain":
		"The input or target changed. Create a new preview before applying.",
	"transfer.newObservation": "Select a new export from the peer",
	"transfer.verify": "Verify exported tree",
	"transfer.mismatch":
		"The trees differ. Check folders, order and duplicate imports, then export again.",
	"transfer.verified": "Verified against the peer’s exported tree",
	"transfer.editPeer": "Edit peer",
	"transfer.declaredBrowser": "Declared browser",
	"transfer.profileLabel": "Profile label",
	"transfer.deviceLabel": "Device label",
	"transfer.notes": "Notes",
	"transfer.oneTimeFile": "One-time file",
	"transfer.createPeer": "Create peer",
	"transfer.peerTemplate": "Peer template",
	"transfer.customTemplate": "Custom",
	"transfer.peerName": "Peer name",
	"transfer.folderNames": "Folder names",
	"transfer.folderPaths": "Folder paths",
	"transfer.leaveFoldersOut": "Leave folders out",
	"transfer.onePerLineOrSeparated": "One per line, or separated by commas.",
	"transfer.private": "Private",
} as const;
