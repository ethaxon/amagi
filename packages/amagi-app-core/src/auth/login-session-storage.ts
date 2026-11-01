import type { CryptoService } from "../crypto";
import { createScopedStorageArea, type StorageArea } from "../storage/service";
import type { AuthenticatedIdentity } from "./service";

const generationKey = "amagi.auth.loginGeneration";
const prefix = "amagi.login.";
const generationPrefix = (generation: string) => `${prefix}${generation}.`;

/** Each open area stays bound to one login, including after other pages sign out. */
export class LoginSessionStorage {
	private pending: Promise<boolean> = Promise.resolve(true);

	constructor(
		private readonly options: {
			area: StorageArea;
			crypto: Pick<CryptoService, "randomUuid">;
		},
	) {}

	private async currentGeneration() {
		if (!(await this.pending)) return null;
		return (await this.options.area.getRaw(generationKey)) ?? "initial";
	}

	async open({
		identity,
		namespace,
	}: {
		identity: AuthenticatedIdentity;
		namespace: string;
	}) {
		const generation = await this.currentGeneration();
		if (!generation) return null;
		const scopeKey = JSON.stringify([
			identity.apiBaseUrl,
			identity.oidcSource,
			identity.subject,
			namespace,
		]);
		return {
			area: createScopedStorageArea({
				area: this.options.area,
				prefix: `${generationPrefix(generation)}${scopeKey}.`,
			}),
			isCurrent: async () => (await this.currentGeneration()) === generation,
		};
	}

	invalidate() {
		const { area, crypto } = this.options;
		this.pending = this.pending
			.then(async () => {
				await area.setRaw(generationKey, crypto.randomUuid());
				return true;
			})
			.catch(() => false);
		// List before checking the active generation. A concurrent login may already own new keys.
		void this.discardExpiredLogins().catch(() => undefined);
	}

	private async discardExpiredLogins() {
		const { area } = this.options;
		const keys = await area.keys();
		const current = await this.currentGeneration();
		const obsolete = keys.filter(
			(key) =>
				key.startsWith(prefix) &&
				(!current || !key.startsWith(generationPrefix(current))),
		);
		if (!obsolete.length) return;
		if (area.removeMany) return area.removeMany(obsolete);
		await Promise.all(obsolete.map((key) => area.remove(key)));
	}
}
