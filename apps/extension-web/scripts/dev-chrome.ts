import { randomUUID } from "node:crypto";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import type { WxtDevServer } from "wxt";

// The runner opening a window doesn't mean Chrome started Amagi's MV3 worker.
// A persistent profile can wake the previous worker before loading this build.
export async function startChromeDevelopment(options: {
	create: (
		onReady: () => void,
	) => Promise<
		Pick<WxtDevServer, "start" | "stop"> & { readonly currentOutput: unknown }
	>;
	timeoutMs?: number;
}) {
	for (let attempt = 0; ; attempt++) {
		const ready = Promise.withResolvers<void>();
		const server = await options.create(ready.resolve);
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await server.start();
			// Don't charge the initial bundle or browser launch against the handshake timeout.
			await Promise.race([
				ready.promise,
				new Promise<never>((_, reject) => {
					timer = setTimeout(
						() =>
							reject(
								new Error("Amagi background worker did not connect to WXT"),
							),
						options.timeoutMs ?? 15000,
					);
				}),
			]);
			console.info("Amagi development extension is ready.");
			return server;
		} catch (error) {
			const built = !!server.currentOutput;
			await server.stop();
			if (!built || attempt === 1) throw error;
			console.warn(
				"Chrome did not load Amagi. Retrying with the same development profile.",
				error,
			);
		} finally {
			clearTimeout(timer);
		}
	}
}

if (import.meta.main) {
	const { createServer } = await import("wxt");
	const { values } = parseArgs({
		options: {
			port: { type: "string", short: "p" },
			host: { type: "string" },
			debug: { type: "boolean" },
			mode: { type: "string", short: "m" },
		},
	});
	await startChromeDevelopment({
		create: (onReady) => {
			const id = randomUUID();
			const readyPath = `/__amagi/worker-ready/${id}`;
			let readyUrl: string | undefined;
			return createServer({
				browser: "chrome",
				manifestVersion: 3,
				debug: values.debug,
				mode: values.mode,
				dev: {
					server: {
						host: values.host,
						port: values.port ? Number(values.port) : undefined,
					},
				},
				vite: () => ({
					define: { __AMAGI_DEV_READY_URL__: JSON.stringify(readyUrl ?? null) },
					plugins: [
						{
							name: "amagi:dev-worker-ready",
							configureServer(server) {
								server.middlewares.use(readyPath, (req, res) => {
									if (req.method === "POST") onReady();
									res.writeHead(req.method === "POST" ? 204 : 405).end();
								});
							},
						},
					],
				}),
				hooks: {
					"server:started": (_, server) => {
						readyUrl = new URL(readyPath, server.origin).href;
					},
					// Keep the extension path (and ID) stable, but change the worker URL on each launch.
					"build:manifestGenerated": async ({ config }, manifest) => {
						const background = manifest.background;
						if (!background?.service_worker)
							throw new Error("Chrome MV3 service worker is missing");
						const filename = `background-${id}.js`;
						await copyFile(
							path.resolve(config.outDir, background.service_worker),
							path.join(config.outDir, filename),
						);
						background.service_worker = filename;
					},
				},
			});
		},
	});
}
