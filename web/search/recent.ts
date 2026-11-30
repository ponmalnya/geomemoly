import { loadJson, saveJson } from "../storage";

/**
 * 最近の地名検索（スマホの全画面検索の、地名の欄に出す）。端末（localStorage）にだけ保存する。新しい順に 8 件まで。
 * 登録した場所の検索は覚えない。キーは統合検索のころのまま（前に残った分は、地名の履歴として出す）
 */
const KEY = "recentSearches";
const MAX = 8;

export function loadRecent(): string[] {
	const v = loadJson<unknown>(KEY, []);
	return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, MAX) : [];
}

export function pushRecent(q: string): string[] {
	const text = q.trim();
	if (!text) return loadRecent();
	const next = [text, ...loadRecent().filter((x) => x !== text)].slice(0, MAX);
	saveJson(KEY, next);
	return next;
}

export function clearRecent(): string[] {
	saveJson(KEY, []);
	return [];
}
