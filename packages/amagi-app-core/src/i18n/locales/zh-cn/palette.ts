import type { enPalette } from "../en/palette";

export const zhCnPalette = {
	"palette.actions": "操作",
	"palette.bookmarks": "书签",
	"palette.current": "当前",
	"palette.empty": "没有匹配项",
	"palette.hintClose": "关闭",
	"palette.hintMove": "移动",
	"palette.hintRun": "执行",
	"palette.libraries": "书签库",
	"palette.navigation": "前往",
	"palette.open": "打开命令面板",
	"palette.placeholder": "前往、执行命令或查找书签",
	"palette.results": "命令与书签",
	"palette.searchFailed": "无法搜索书签",
	"palette.searchAll": "搜索“{query}”",
	"palette.searching": "正在搜索书签…",
	"palette.title": "命令面板",
	"palette.trigger": "命令",
	"palette.vaultsLocked": "已锁定 {count} 个保险库。",
	"palette.vaultsNotLocked": "部分保险库未锁定",
} satisfies Record<keyof typeof enPalette, string>;
