import { execFileSync } from "node:child_process";
import {
	existsSync,
	lstatSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { marked } from "marked";
import { repositoryRoot } from "./repository.ts";

const conventions = ["README.md", "CONTRIBUTING.md", "CHANGELOG.md"];
const languages = ["en", "zh"];
export function checkDocs({
	worktreeOnly = false,
}: {
	worktreeOnly?: boolean;
} = {}) {
	const root = realpathSync(repositoryRoot);
	const errors: string[] = [];

	function git(...args: string[]) {
		return execFileSync("git", args, { cwd: root, encoding: "utf8" });
	}

	function checkAlias(name: string) {
		const path = `docs/en/${name}`;
		const alias = resolve(root, path);
		const target = `../../${name}`;
		if (
			!lstatSync(alias, { throwIfNoEntry: false })?.isSymbolicLink() ||
			readlinkSync(alias).replaceAll("\\", "/") !== target ||
			!lstatSync(resolve(root, name), { throwIfNoEntry: false })?.isFile() ||
			realpathSync(alias) !== resolve(root, name)
		) {
			errors.push(`${path}: expected a relative file symlink to ${target}`);
		}
		if (!worktreeOnly) {
			const entry = /^120000 ([0-9a-f]+) 0\t/.exec(
				git("ls-files", "--stage", "--", path),
			);
			if (!entry || git("cat-file", "blob", entry[1]) !== target)
				errors.push(
					`${path}: expected Git index mode 120000 and target ${target}`,
				);
		}
	}

	function collectPages(directory: string, prefix = ""): string[] {
		const pages: string[] = [];
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const name = prefix + entry.name;
			if (entry.isDirectory())
				pages.push(...collectPages(resolve(directory, entry.name), `${name}/`));
			else if (entry.name.endsWith(".md")) pages.push(name);
		}
		return pages;
	}

	function localTarget(file: string, href: string) {
		if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return;
		const targetPath = decodeURIComponent(href.split(/[?#]/, 1)[0]);
		const target = targetPath ? resolve(dirname(file), targetPath) : file;
		const rel = relative(
			root,
			existsSync(target) ? realpathSync(target) : target,
		);
		if (
			isAbsolute(targetPath) ||
			isAbsolute(rel) ||
			rel === ".." ||
			rel.startsWith(`..${sep}`) ||
			!existsSync(target)
		)
			errors.push(`${relative(root, file)}: invalid local target ${href}`);
	}

	for (const name of conventions) checkAlias(name);
	const pages = new Set(
		languages.flatMap((lang) => collectPages(resolve(root, "docs", lang))),
	);
	for (const name of pages) {
		const paths = languages.map((lang) =>
			resolve(
				root,
				lang === "en" && conventions.includes(name)
					? name
					: `docs/${lang}/${name}`,
			),
		);
		for (const file of paths) {
			if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
				errors.push(`${relative(root, file)}: expected a regular source file`);
				continue;
			}
			const source = readFileSync(file, "utf8");
			const [en, zh] = paths.map((p) =>
				relative(dirname(file), p).split(sep).join("/"),
			);
			const footer = source.trimEnd().split("\n").at(-1);
			if (footer !== `[English](${en}) | [中文](${zh})`)
				errors.push(`${relative(root, file)}: incorrect language footer`);
			marked.walkTokens(marked.lexer(source), (token) => {
				if (token.type === "link" || token.type === "image")
					localTarget(file, token.href);
				if (token.type === "html") {
					for (const match of token.text.matchAll(
						/\b(?:src|href)=["']([^"']+)["']/gi,
					))
						localTarget(file, match[1]);
				}
			});
		}
	}
	if (errors.length) throw new Error(errors.join("\n"));

	return { pages: pages.size, aliases: conventions.length };
}
