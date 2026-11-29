import { useSyncExternalStore } from "react";

// スマホの幅か（この幅より狭ければボトムシート・全画面検索の形にする）
export const NARROW_QUERY = "(max-width: 767px)";

export function useMedia(query: string): boolean {
	return useSyncExternalStore(
		(onChange) => {
			const m = window.matchMedia(query);
			m.addEventListener("change", onChange);
			return () => m.removeEventListener("change", onChange);
		},
		() => window.matchMedia(query).matches,
	);
}

export const useIsNarrow = () => useMedia(NARROW_QUERY);
