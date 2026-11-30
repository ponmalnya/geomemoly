import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, groupPath } from "../api/client";
import type { PinSummary, Place, Tag } from "../api/types";

const norm = (s: string) => s.normalize("NFKC").toLowerCase();

/**
 * 「登録した場所」の検索。入力が 300ms 止まったら API を呼ぶ（入力のたびには呼ばない）。
 *   - 名前・メモ：GET /pins?q=（タイトルか説明の部分一致。サーバーの仕様）
 *   - タグ：タグ名に q を含むタグがあれば GET /pins?tag=...（OR）
 *   2 つを合わせて、重なりは 1 つにする。タグの絞り込み（チップ）とは関係なく、グループの全部のピンから探す
 */
export function usePinSearch(groupId: string, tags: Tag[], q: string) {
	// 最後に届いた結果と、何を探した結果か
	const [last, setLast] = useState<{ groupId: string; tags: Tag[]; q: string; results: PinSummary[]; error: string | null } | null>(null);
	const text = q.trim();
	// 入力が空になったら、前の結果を捨てる（次に打ち始めたとき、古い結果ではなく「探しています…」を出す）
	if (!text && last !== null) setLast(null);

	useEffect(() => {
		const text = q.trim();
		if (!text) return;
		let alive = true;
		const timer = window.setTimeout(async () => {
			try {
				const base = groupPath(groupId, "pins");
				const matchedTags = tags.filter((t) => norm(t.tag_name).includes(norm(text)));
				const calls = [api<{ pins: PinSummary[] }>("GET", `${base}?${new URLSearchParams({ q: text.slice(0, 100) })}`)];
				if (matchedTags.length > 0) {
					const params = new URLSearchParams();
					for (const t of matchedTags) params.append("tag", t.tag_id);
					calls.push(api<{ pins: PinSummary[] }>("GET", `${base}?${params}`));
				}
				const lists = await Promise.all(calls);
				if (!alive) return;
				const seen = new Set<string>();
				const merged: PinSummary[] = [];
				for (const list of lists)
					for (const p of list.pins)
						if (!seen.has(p.pin_id)) {
							seen.add(p.pin_id);
							merged.push(p);
						}
				setLast({ groupId, tags, q, results: merged, error: null });
			} catch (err) {
				// 失敗しても、前の結果は出したまま
				if (alive) setLast((l) => ({ groupId, tags, q, results: l?.results ?? [], error: errorMessage(err) }));
			}
		}, 300);
		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [groupId, tags, q]);

	if (!text) return { results: [], loading: false, error: null };
	// 今の入力（とグループ・タグ）の結果がまだ届いていなければ、探している途中。
	// そのあいだは前の結果を出したまま
	const loading = !(last && last.groupId === groupId && last.tags === tags && last.q === q);
	return { results: last?.results ?? [], loading, error: last?.error ?? null };
}

/**
 * 「地名」の検索（GET /api/geocode。中身は Nominatim）。
 * search() を呼んだときだけ API を呼ぶ（Enter・検索ボタン。打つたびに呼ぶのは Nominatim の規約で禁止）
 */
export function usePlaceSearch() {
	const [state, setState] = useState<{ q: string; results: Place[] | null; loading: boolean; error: string | null }>({
		q: "",
		results: null,
		loading: false,
		error: null,
	});
	const seq = useRef(0);
	const search = useCallback(async (q: string) => {
		const text = q.trim();
		if (!text) return;
		const n = ++seq.current;
		setState({ q: text, results: null, loading: true, error: null });
		try {
			const res = await api<{ results: Place[] }>("GET", `/api/geocode?q=${encodeURIComponent(text)}`);
			if (n === seq.current) setState({ q: text, results: res.results, loading: false, error: null });
		} catch (err) {
			if (n === seq.current) setState({ q: text, results: null, loading: false, error: errorMessage(err) });
		}
	}, []);
	const clear = useCallback(() => {
		seq.current++;
		setState({ q: "", results: null, loading: false, error: null });
	}, []);
	return { ...state, search, clear };
}
