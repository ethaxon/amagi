import type { enTransfer } from "../en/transfer";

export const zhCnTransfer = {
	"transfer.folderMissing": "文件夹不可用，请重新选择。",
	"transfer.peerMissing": "同步对端不可用，请重新选择。",
	"transfer.incompleteReplace":
		"部分输入条目未能读取。请处理解析警告后再替换目标内容。",
	"transfer.replaceDestination": "替换所选范围内的目标内容",
	"transfer.replaceOneWay": "单向同步时替换目标范围",
	"transfer.paste": "或粘贴文档内容",
	"transfer.treeJson": "书签树 JSON",
	"transfer.treeJsonHint": "保留文件夹、书签、分隔符及其顺序。",
	"transfer.outputFormat": "输出格式",
	"transfer.bindLocal": "将本浏览器书签绑定到此对端",
	"transfer.roundTrip": "双向同步",
	"transfer.syncFolder": "同步文件夹",
	"transfer.currentExport": "选择对端当前书签文件",
	"transfer.previewMerge": "预览合并",
	"transfer.applyMerge": "应用合并并生成文件",
	"transfer.downloadMerged": "下载合并后的书签",
	"transfer.inspectFolders": "从文件中指定书签栏",
	"transfer.toolbarDetected": "文件已标记书签栏。",
	"transfer.toolbarFolder": "用作书签栏的顶层文件夹",
	"transfer.unspecifiedToolbar": "不指定书签栏",
	"transfer.target": "目标兼容性",
	"transfer.generic": "通用书签树",
	"transfer.protectedNames": "本次预览中受保护的目录为 {names}",
	"transfer.protectFolders": "保护文件中明确标记的特殊文件夹",
	"transfer.lockRoot": "禁止在根目录新增条目",
	"transfer.omitSeparators": "排除分隔符",
	"transfer.projectUrls": "预览与验证时识别浏览器的网址转换",
	"transfer.appendWarning":
		"导入 HTML 时，浏览器可能将书签追加到其他文件夹，原有条目也可能保留。请检查导入结果后再验证。",
	"transfer.outputReady":
		"输出已就绪。下载文件后，仍需重新导出目标书签树才能验证写入结果。",
	"transfer.nativeProtection":
		"浏览器限制自动生效。内置文件夹受保护，受管理的书签只读。",
	"transfer.duplicateTitle":
		"Safari 可能合并同一目录下名为“{title}”的同名文件夹或同名书签。书签可能只保留最后一个地址，建议在导入前分别改名。",
	"transfer.favoritesRedirect":
		"Safari 可能将“Bookmarks Bar”文件夹中的内容移入个人收藏。",
	"transfer.separatorLoss": "目标端可能丢弃文件中的分隔符。",
	"transfer.preserveTree":
		"可下载书签树 JSON 保留完整输出。目标端改变书签树后将无法通过核对。",
	"transfer.writeRiskTitle": "目标端可能改变这些书签",
	"transfer.downloadAnyway": "仍然下载 HTML",
	"transfer.skipSeparators": "此目标不参与分隔符同步，已有分隔符保留在原侧。",
	"transfer.unwrapRoot": "只使用唯一外层文件夹中的内容",
	"transfer.invalidWrapper":
		"文件顶层必须恰好有一个文件夹，请检查文件或取消外层文件夹选项。",
	"transfer.ambiguous":
		"不同地址转换后无法区分。请为这些书签设置不同的标题并重新预览。",
	"transfer.previewAgain": "输入或目标已更改，请重新生成预览后再应用。",
	"transfer.newObservation": "选择对端重新导出的文件",
	"transfer.verify": "核对导出的树",
	"transfer.mismatch":
		"两棵树仍有差异。请检查文件夹、顺序及重复导入的条目，然后重新导出。",
	"transfer.verified": "已通过对端重新导出的树核对",
	"transfer.editPeer": "编辑对端",
	"transfer.declaredBrowser": "声明的浏览器",
	"transfer.profileLabel": "Profile 标签",
	"transfer.deviceLabel": "设备标签",
	"transfer.notes": "备注",
	"transfer.oneTimeFile": "一次性文件",
	"transfer.createPeer": "创建对端",
	"transfer.peerTemplate": "对端模板",
	"transfer.customTemplate": "自定义",
	"transfer.peerName": "对端名称",
	"transfer.folderNames": "文件夹名称",
	"transfer.folderPaths": "文件夹路径",
	"transfer.leaveFoldersOut": "排除文件夹",
	"transfer.onePerLineOrSeparated": "每行一个，或用逗号分隔。",
	"transfer.private": "私密",
} satisfies Record<keyof typeof enTransfer, string>;
