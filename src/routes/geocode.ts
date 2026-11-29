import { Hono } from "hono";
import { requireUser } from "../guards";
import type { AppEnv } from "../types";
import { parseText } from "../validate";

/**
 * /api/geocode — 地名検索（ユーザが地名を探す）
 *   GET /api/geocode?q=鎌倉大仏 → { results: [{ name, display_name, latitude, longitude }] }
 *
 * 中身は OpenStreetMap の Nominatim。フロントから直接ではなく Worker 経由で呼ぶ
 * （HANDOFF §5：公開時に提供元を差し替えやすいように。差し替えるときは searchNominatim を取り替える）。
 *
 * Nominatim の利用規約（https://operations.osmfoundation.org/policies/nominatim/）に合わせていること：
 *   - アプリ全体で 1 秒に 1 回まで → isolate ごとに 1 秒あけないと 429（isolate が複数あると守り切れない。PR に記載）
 *   - アプリが分かる User-Agent を付ける（ライブラリの既定の UA はダメ）
 *   - 結果をキャッシュする → isolate のメモリに最近の 200 件
 *   - オートコンプリート（打つたびに検索）はしない → フロントは検索ボタンを押したときだけ呼ぶ
 *   - 帰属表記 → フロントの結果一覧に「© OpenStreetMap contributors」を出す
 */
export const geocode = new Hono<AppEnv>();

const QUERY_MAX = 100;
const RESULT_LIMIT = 5;
const CACHE_MAX = 200;
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
// 連絡先（メールや URL）を入れるのが望ましい。公開する前に本人が決めて足す
export const GEOCODE_USER_AGENT = "geomemoly/0.1";

export type Place = { name: string; display_name: string; latitude: number; longitude: number };

type NominatimItem = { name?: string; display_name?: string; lat?: string; lon?: string };

// Nominatim を 1 回呼ぶ。fetchFn はテストで差し替える用
export async function searchNominatim(q: string, fetchFn: typeof fetch = fetch): Promise<Place[]> {
	const url = new URL(NOMINATIM_URL);
	url.search = new URLSearchParams({
		q,
		format: "jsonv2",
		limit: String(RESULT_LIMIT),
		countrycodes: "jp", // 比較したとき（geocode-test.mjs）と同じ条件。海外の地名は出ない（仮決め）
		"accept-language": "ja",
	}).toString();
	const res = await fetchFn(url, { headers: { "User-Agent": GEOCODE_USER_AGENT }, signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`Nominatim ${res.status}`);
	const items = (await res.json()) as NominatimItem[];
	return items
		.map((r) => ({
			name: r.name || r.display_name?.split(",")[0] || "(名前なし)",
			display_name: r.display_name ?? "",
			latitude: Number(r.lat),
			longitude: Number(r.lon),
		}))
		.filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
}

// 「前回から intervalMs たっていれば true を返して時刻を進める」。isolate（Worker の実行単位）ごとに 1 つ
export function createThrottle(intervalMs: number) {
	let last = -Infinity;
	return (now: number) => {
		if (now - last < intervalMs) return false;
		last = now;
		return true;
	};
}

const throttle = createThrottle(1000);
const cache = new Map<string, Place[]>();

geocode.use("*", requireUser);

geocode.get("/", async (c) => {
	const raw = c.req.query("q");
	const q = parseText(typeof raw === "string" ? raw.normalize("NFKC") : raw, QUERY_MAX);
	if (!q) return c.json({ error: "invalid_geocode_query", max: QUERY_MAX }, 400);

	const hit = cache.get(q);
	if (hit) return c.json({ results: hit });

	if (!throttle(Date.now())) return c.json({ error: "geocode_rate_limited" }, 429);
	let results: Place[];
	try {
		results = await searchNominatim(q);
	} catch (err) {
		console.error("geocode", err);
		return c.json({ error: "geocode_unavailable" }, 502);
	}
	// 古いものから捨てる（Map は入れた順に並ぶ）
	if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
	cache.set(q, results);
	return c.json({ results });
});
