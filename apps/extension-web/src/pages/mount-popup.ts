import "../styles.css";

import { mountExtension } from "./mount";

export function mountPopup(element: HTMLElement) {
	return mountExtension(element, "popup");
}
