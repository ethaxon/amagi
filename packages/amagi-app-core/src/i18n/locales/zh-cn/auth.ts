import type { enAuth } from "../en/auth";

export const zhCnAuth = {
	"auth.sessionExpiredTitle": "登录状态已失效",
	"auth.sessionExpiredDescription": "请重新登录以继续使用。",
} satisfies Record<keyof typeof enAuth, string>;
