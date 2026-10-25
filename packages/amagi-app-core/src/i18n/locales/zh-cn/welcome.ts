import type { enWelcome } from "../en/welcome";

export const zhCnWelcome = {
	"welcome.availableOnceTheServerAnswers": "服务器响应后可用。",
	"welcome.bookmarksLiveOnOwnServer":
		"书签保存在你自己的服务器上，每个浏览器只得到你选择的部分。",
	"welcome.chooseSignInSources": "选择登录源",
	"welcome.completingSignIn": "正在完成登录",
	"welcome.connectAmagiToYourServer": "将 Amagi 连接到你的服务器",
	"welcome.continueWithSource": "使用 {source} 继续",
	"welcome.enterAddressAmagiServerCheck":
		"输入 Amagi 服务器的地址，并检查它是否响应。",
	"welcome.needMoreSettings": "需要更多设置？",
	"welcome.noEnabledAuthSourceMatches":
		"没有启用的登录源与服务器提供的相符。请启用服务器提供的登录源。",
	"welcome.openClientSettings": "打开客户端设置",
	"welcome.signInToYourBookmarks": "登录以访问你的书签",
} satisfies Record<keyof typeof enWelcome, string>;
