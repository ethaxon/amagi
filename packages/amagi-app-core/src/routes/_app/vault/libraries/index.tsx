import { createFileRoute } from "@tanstack/solid-router";
import { redirectToFirstVault } from "../-first-vault";

/** Only an address: the first vault, or the page above says there is none. */
export const Route = createFileRoute("/_app/vault/libraries/")({
	beforeLoad: redirectToFirstVault,
});
