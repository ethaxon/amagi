import type { enPaletteKeywords } from "../en/palette-keywords";

export const zhCnPaletteKeywords = {
	"common.capture": "收集",
	"common.clientSettings": "客户端设置",
	"common.conflicts": "冲突",
	"common.spokes": "接入端",
	"common.libraries": "书签库",
	"common.search": "搜索",
	"common.sync": "同步",
	"common.vault": "保险库",
	"common.welcome": "欢迎",
	"palette.densityComfortable": "密度：宽松",
	"palette.densityCompact": "密度：紧凑",
	"palette.languageEn": "语言：English",
	"palette.languageSystem": "语言：跟随系统",
	"palette.languageZhCn": "语言：简体中文",
	"palette.lockVaults": "锁定已解锁的保险库",
	"palette.themeDark": "主题：深色",
	"palette.themeLight": "主题：浅色",
	"palette.themeSystem": "主题：跟随系统",
} as const satisfies Record<keyof typeof enPaletteKeywords, string>;
