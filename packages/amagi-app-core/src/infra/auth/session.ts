export const AuthSourceSessionStatus = {
	Unknown: "unknown",
	Unauthenticated: "unauthenticated",
	Authenticating: "authenticating",
	Authenticated: "authenticated",
	Error: "error",
} as const;
export type AuthSourceSessionStatus =
	(typeof AuthSourceSessionStatus)[keyof typeof AuthSourceSessionStatus];

export interface AuthSourceSessionView {
	source: string;
	displayName: string;
	status: AuthSourceSessionStatus;
	subject: string | null;
	message: string | null;
	authorizationHeader: string | null;
}
