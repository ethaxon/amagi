import Bookmark from "@lucide/solid/icons/bookmark";
import Folder from "@lucide/solid/icons/folder";
import FolderOpen from "@lucide/solid/icons/folder-open";
import {
	createEffect,
	createMemo,
	createSignal,
	Match,
	Show,
	Switch,
} from "solid-js";
import type { AppCoreBookmarkNodeType } from "../../../api-client";
import { urlHost } from "../../../bookmarks/url";
import { IconTile, IconTileTone } from "../../../components/ui/icon-tile";
import { useOptionalNativeResources } from "../../../resource-grants";

/** Bare folder outline for the tree, where a tile per row would be too heavy. */
export function FolderGlyph(props: { open: boolean }) {
	return (
		<Show
			fallback={<Folder aria-hidden="true" class="folder-glyph" />}
			when={props.open}
		>
			<FolderOpen aria-hidden="true" class="folder-glyph" />
		</Show>
	);
}

/**
 * Leads a row. A web bookmark renders the icon held by the Amagi server via a
 * locally attenuated native-resource URL (`<img>` directly, no JS blob fetch),
 * falling back to the first character of its host. Neither asks another server.
 */
export function NodeTile(props: {
	type: AppCoreBookmarkNodeType;
	url?: string | null;
	faviconAssetId?: string | null;
	size?: "sm" | "md";
}) {
	const initial = createMemo(() => {
		const url = props.url ?? null;
		if (!url || !/^https?:\/\//i.test(url)) {
			return null;
		}
		return (
			urlHost(url)
				.match(/[\p{L}\p{N}]/u)?.[0]
				.toLocaleUpperCase() ?? null
		);
	});

	const nativeResources = useOptionalNativeResources();
	const assetId = createMemo(() =>
		props.type === "bookmark" ? (props.faviconAssetId ?? null) : null,
	);
	const wanted = createMemo(
		() => nativeResources !== null && assetId() !== null,
	);
	const [nearViewport, setNearViewport] = createSignal(false);
	const [retryGeneration, setRetryGeneration] = createSignal(0);
	const [failedKey, setFailedKey] = createSignal<string | null>(null);
	const [rendered, setRendered] = createSignal<{
		key: string;
		url: string;
		generation: number;
		loaded: boolean;
	} | null>(null);
	let tile: HTMLSpanElement | undefined;

	const currentKey = createMemo(() => {
		const id = assetId();
		if (!nativeResources || !id) {
			return null;
		}
		return `${id}`;
	});

	const activeImage = createMemo(() => {
		const key = currentKey();
		const entry = rendered();
		if (!key || !entry || entry.key !== key || failedKey() === key) {
			return null;
		}
		return entry;
	});

	// A library can hold thousands of rows, so only derive signed URLs near the viewport.
	createEffect(
		() => wanted() && !nearViewport(),
		(shouldObserve) => {
			if (!shouldObserve || !tile) {
				return;
			}
			return nativeResources?.observeNearViewport(tile, () =>
				setNearViewport(true),
			);
		},
	);

	// Reset retry/error state when the asset or underlying service identity changes.
	createEffect(
		() => ({
			service: nativeResources ? nativeResources.service() : null,
			id: assetId(),
		}),
		() => {
			setRetryGeneration(0);
			setFailedKey(null);
			setRendered(null);
		},
	);

	// Derive a locally attenuated native resource URL once visible, and re-derive
	// once with forced grant renewal if the browser reports an initial load error.
	createEffect(
		() => {
			const id = assetId();
			const service = nativeResources ? nativeResources.service() : null;
			const generation = retryGeneration();
			if (!service || !id || !nearViewport() || failedKey() === id) {
				return null;
			}
			return { service, id, generation };
		},
		(source) => {
			if (!source) {
				return;
			}
			const lease = source.service.acquireAssetUrl(source.id, {
				renew: source.generation > 0,
			});
			let active = true;
			setRendered((current) =>
				current && current.key === source.id && current.loaded ? current : null,
			);
			void lease.result.then(
				(resource) => {
					if (!active) {
						return;
					}
					setRendered({
						key: source.id,
						url: resource.url,
						generation: source.generation,
						loaded: false,
					});
				},
				() => {
					if (!active) {
						return;
					}
					setRendered(null);
					setFailedKey(source.id);
				},
			);
			return () => {
				active = false;
				lease[Symbol.dispose]();
			};
		},
	);

	return (
		<IconTile
			ref={(element) => {
				tile = element;
			}}
			size={props.size ?? "sm"}
			tone={props.type === "folder" ? IconTileTone.Brass : IconTileTone.Neutral}
		>
			<Switch fallback={<Bookmark />}>
				<Match when={props.type === "folder"}>
					<Folder />
				</Match>
				<Match when={activeImage()} keyed>
					{(entry) => (
						<img
							alt=""
							crossorigin="anonymous"
							decoding="async"
							draggable="false"
							height="16"
							loading="lazy"
							onError={() => {
								if (!entry.loaded && entry.generation === 0) {
									setRendered(null);
									setRetryGeneration(1);
									return;
								}
								setRendered(null);
								setFailedKey(entry.key);
							}}
							onLoad={() => {
								setRendered((current) =>
									current &&
									current.key === entry.key &&
									current.generation === entry.generation
										? { ...current, loaded: true }
										: current,
								);
							}}
							referrerpolicy="no-referrer"
							src={entry.url}
							width="16"
						/>
					)}
				</Match>
				<Match when={initial()}>{initial()}</Match>
			</Switch>
		</IconTile>
	);
}
