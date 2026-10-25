import { cleanupE2eDatabase } from "./e2e-db.ts";

export default async function globalTeardown() {
	try {
		await cleanupE2eDatabase();
	} catch (error) {
		console.warn("Failed to clean up E2E database during teardown:", error);
	}
}
