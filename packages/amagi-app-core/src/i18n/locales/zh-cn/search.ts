import type { enSearch } from "../en/search";

export const zhCnSearch = {
	"search.countMatch": "{count} 个匹配结果",
	"search.hintWithUnlockedVaults":
		"输入的每个词都必须匹配，标签和星标可进一步缩小范围。不包含已删除条目和锁定的保险库。",
	"search.hintWithoutVaults":
		"输入的每个词都必须匹配，标签和星标可进一步缩小范围。不包含已删除条目和保险库。",
	"search.filterByTag": "按标签筛选",
	"search.findABookmark": "查找书签",
	"search.firstCountShown": "，显示前 {count} 个",
	"search.inAVault": "位于保险库中",
	"search.includeUnlockedVault": "包含已解锁的保险库",
	"search.loadMore": "加载更多",
	"search.moreResultsCouldNotLoaded": "无法加载更多结果",
	"search.noMatches": "没有匹配结果",
	"search.searchBookmarksAndFolders": "搜索书签和文件夹",
	"search.searchCouldNotRun": "无法执行搜索",
	"search.searchResults": "搜索结果",
	"search.searchThenComeBack": "后再回来搜索。",
	"search.searchWithoutIt": "不含保险库搜索",
	"search.searching": "正在搜索…",
	"search.titleAddressFolderTagOr": "标题、地址、文件夹、标签或备注",
	"search.tryFewerWordsOrTags": "试试减少关键词或标签，或搜索所有库。",
	"search.unlockItInVault": "前往保险库解锁",
	"search.yourVaultIsLocked": "你的保险库已锁定",
} satisfies Record<keyof typeof enSearch, string>;
