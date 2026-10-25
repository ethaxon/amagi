const browserNames: Record<string, string> = {
	chrome: "Chrome",
	chromium: "Chromium",
	opera: "Opera",
	vivaldi: "Vivaldi",
	brave: "Brave",
	edge: "Edge",
	firefox: "Firefox",
	safari: "Safari",
};

const platformNames: Record<string, string> = {
	android: "Android",
	chromeos: "ChromeOS",
	ios: "iOS",
	linux: "Linux",
	macos: "macOS",
	windows: "Windows",
};

export function browserName(family: string): string {
	return browserNames[family.toLowerCase()] ?? family;
}

/** Clients may report anything here, so unknown values are shown as sent. */
export function platformName(platform: string): string {
	return platformNames[platform.toLowerCase()] ?? platform;
}
