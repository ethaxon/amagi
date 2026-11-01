import { createContext } from "solid-js";
import type { VaultTreeAccess } from "../libraries/-library-queries";
export const VaultAccessContext = createContext<VaultTreeAccess>();
