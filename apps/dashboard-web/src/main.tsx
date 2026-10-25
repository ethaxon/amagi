import "./styles.css";

import { ensurePolyfills } from "@ethaxon/amagi-app-core/polyfills";

await ensurePolyfills();
const { mountDashboard } = await import("./app/mount");
const mounted = mountDashboard();
import.meta.hot?.dispose(() => mounted[Symbol.dispose]());
