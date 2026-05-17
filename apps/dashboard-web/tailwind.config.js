/** @type {import('tailwindcss').Config} */
export default {
	content: [
		"./index.html",
		"./src/**/*.{ts,tsx}",
		"../../apps/extension-web/src/**/*.{ts,tsx}",
		"../../apps/extension-web/entrypoints/**/*.{ts,tsx,html}",
	],
	theme: {
		extend: {},
	},
};
