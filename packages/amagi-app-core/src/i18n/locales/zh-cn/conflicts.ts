import type { enConflicts } from "../en/conflicts";

export const zhCnConflicts = {
	"conflicts.all": "全部",
	"conflicts.changesSyncPreviewCouldNot":
		"同步预览无法自行处理的更改会列在这里。",
	"conflicts.choice": "选择",
	"conflicts.closesConflictRecordsChoiceCarries":
		"这会关闭冲突、记录你的选择并立即执行。下次预览会重新比较两侧。",
	"conflicts.closesConflictRecordsChoiceNo":
		"这会关闭冲突并记录你的选择，目前不会更改任何书签。下次预览会重新比较两侧。",
	"conflicts.conflictResolved": "冲突已解决。",
	"conflicts.conflictsCouldNotBeLoaded": "无法加载冲突",
	"conflicts.executeResolutionAction": "执行解决操作",
	"conflicts.keepBothVersions": "保留两个版本？",
	"conflicts.keepTheBrowsersVersion": "保留浏览器的版本？",
	"conflicts.keepTheServersVersion": "保留服务器的版本？",
	"conflicts.leaveOutSync": "不再同步此项？",
	"conflicts.loadingConflicts": "正在加载冲突…",
	"conflicts.markThisConflictResolved": "将此冲突标记为已解决？",
	"conflicts.noConflicts": "没有冲突",
	"conflicts.noOpenConflicts": "没有未解决的冲突",
	"conflicts.noResolvedConflicts": "没有已解决的冲突",
	"conflicts.note": "备注",
	"conflicts.noteOptional": "备注（选填）",
	"conflicts.open": "未解决",
	"conflicts.resolved": "已解决",
	"conflicts.showConflicts": "显示冲突",
	"conflicts.theConflictWasNotResolved": "冲突未能解决",
	"conflicts.timeNotRecorded": "未记录时间",
} satisfies Record<keyof typeof enConflicts, string>;
