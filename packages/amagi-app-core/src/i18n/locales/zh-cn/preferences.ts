import type { enPreferences } from "../en/preferences";

export const zhCnPreferences = {
	"preferences.appearance": "语言与外观",
	"preferences.appearanceHint": "立即生效，仅限此客户端。",
	"preferences.density": "列表密度",
	"preferences.densityComfortable": "宽松",
	"preferences.densityCompact": "紧凑",
	"preferences.spokeAlias": "接入端别名",
	"preferences.spokeAliasFieldHint": "留空时使用检测到的平台和浏览器。",
	"preferences.spokeAliasHint":
		"为当前安装的接入端设置别名。绑定的同步对端可以单独命名。",
	"preferences.spokeAliasSaved": "接入端别名已保存。",
	"preferences.language": "语言",
	"preferences.languageSystem": "跟随系统",
	"preferences.saveSpokeAlias": "保存接入端别名",
	"preferences.summary": "{language}，{theme}，{density}",
	"preferences.theme": "主题",
	"preferences.themeDark": "深色",
	"preferences.themeLight": "浅色",
	"preferences.themeSystem": "跟随系统",
	"preferences.title": "偏好设置",
} satisfies Record<keyof typeof enPreferences, string>;
