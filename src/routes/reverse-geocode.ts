import { Hono } from "hono";
import { requireUser } from "../guards";
import type { AppEnv } from "../types";
import { createThrottle } from "./geocode";

/**
 * /api/reverse-geocode — 座標から地名を引く（写真の位置情報から「鎌倉市長谷四丁目 付近」を出す）
 *   GET /api/reverse-geocode?lat=35.3168&lng=139.5357
 *     → { name: "鎌倉市長谷四丁目", prefecture: "神奈川県", municipality: "鎌倉市", area: "長谷四丁目" }
 *     → 日本の外・海の上など、地名が引けなければ { name: null, prefecture: null, municipality: null, area: null }
 *
 * 中身は国土地理院（本人の判断）。地名検索（/api/geocode）と同じく、フロントから直接ではなく Worker 経由で呼ぶ
 * （HANDOFF §5：公開時に提供元を差し替えやすいように。差し替えるときは reverseGeocodeGsi を取り替える）。
 *
 * 使っているもの（どちらも 地理院地図 が使っているもので、API としての仕様書・専用の利用規約は見つけられなかった）
 *   - https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=..&lon=..
 *       → {"results":{"muniCd":"14204","lv01Nm":"長谷四丁目"}}（地名がなければ results がない）
 *   - https://maps.gsi.go.jp/js/muni.js：市区町村コード → '14,神奈川県,14204,鎌倉市' の対応表
 *
 * 守っていること（地理院地図 利用規約「サーバに負荷を与える通信は遮断することがある」に合わせて、
 * 地名検索の Nominatim と同じ程度に控えめにする）
 *   - isolate ごとに 1 秒に 1 回まで（超えたら 429）。フロントは写真を選んだときだけ呼ぶ
 *   - 結果は座標を 4 桁（約 10m）に丸めて isolate のメモリに 500 件キャッシュ。muni.js も isolate ごとに 1 回だけ取る
 *   - 画面に出典「国土地理院」を出す
 */
export const reverseGeocode = new Hono<AppEnv>();

const LONLAT_URL = "https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress";
const MUNI_URL = "https://maps.gsi.go.jp/js/muni.js";
const CACHE_MAX = 500;

export type ReversePlace = {
	name: string | null;
	prefecture: string | null;
	municipality: string | null;
	area: string | null;
};

const NOWHERE: ReversePlace = { name: null, prefecture: null, municipality: null, area: null };

// muni.js の中身（GSI.MUNI_ARRAY["14204"] = '14,神奈川県,14204,鎌倉市';）を コード → { 都道府県, 市区町村 } にする。
// 政令市の区は「札幌市　中央区」と全角空白が入っているので詰める
export function parseMuniJs(text: string): Map<string, { prefecture: string; municipality: string }> {
	const map = new Map<string, { prefecture: string; municipality: string }>();
	const re = /MUNI_ARRAY\["(\d+)"\]\s*=\s*'([^']*)'/g;
	for (const m of text.matchAll(re)) {
		const [, prefecture, , municipality] = m[2].split(",");
		if (!prefecture || !municipality) continue;
		map.set(String(Number(m[1])), { prefecture, municipality: municipality.replace(/[\s　]+/g, "") });
	}
	return map;
}

type MuniTable = Map<string, { prefecture: string; municipality: string }>;

/**
 * 国土地理院で座標 → 地名。fetchFn はテストで差し替える用。
 * muni（市区町村の対応表）が取れなかったときは、町名（lv01Nm）だけで返す
 */
export async function reverseGeocodeGsi(
	lat: number,
	lng: number,
	getMuni: () => Promise<MuniTable | null>,
	fetchFn: typeof fetch = fetch,
): Promise<ReversePlace> {
	const url = new URL(LONLAT_URL);
	url.search = new URLSearchParams({ lat: String(lat), lon: String(lng) }).toString();
	const res = await fetchFn(url, { signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`GSI reverse ${res.status}`);
	const body = (await res.json()) as { results?: { muniCd?: string; lv01Nm?: string } };
	const r = body.results;
	if (!r || (!r.muniCd && !r.lv01Nm)) return NOWHERE;

	// 町名が「－」（なし）のことがある
	const area = r.lv01Nm && r.lv01Nm !== "－" && r.lv01Nm !== "-" ? r.lv01Nm.trim() : null;
	const muni = r.muniCd ? (await getMuni())?.get(String(Number(r.muniCd))) : undefined;
	const name = [muni?.municipality, area].filter(Boolean).join("") || null;
	return { name, prefecture: muni?.prefecture ?? null, municipality: muni?.municipality ?? null, area };
}

// muni.js を取る（isolate ごとに 1 回。失敗したら次に呼ばれたときにもう一度）
export function createMuniLoader(fetchFn: typeof fetch = fetch) {
	let table: MuniTable | null = null;
	let loading: Promise<MuniTable | null> | null = null;
	return () => {
		if (table) return Promise.resolve(table);
		loading ??= (async () => {
			try {
				const res = await fetchFn(MUNI_URL, { signal: AbortSignal.timeout(5000) });
				if (!res.ok) throw new Error(`GSI muni ${res.status}`);
				const parsed = parseMuniJs(await res.text());
				if (parsed.size === 0) throw new Error("GSI muni empty");
				table = parsed;
				return table;
			} catch (err) {
				console.error("reverse-geocode muni", err);
				return null;
			} finally {
				loading = null;
			}
		})();
		return loading;
	};
}

// "35.31680" → 35.3168。数でない・範囲外なら null
export function parseCoordinate(raw: string | undefined, limit: number): number | null {
	if (raw === undefined || raw.trim() === "") return null;
	const v = Number(raw);
	if (!Number.isFinite(v) || Math.abs(v) > limit) return null;
	return v;
}

const throttle = createThrottle(1000);
const loadMuni = createMuniLoader();
const cache = new Map<string, ReversePlace>();

reverseGeocode.use("*", requireUser);

reverseGeocode.get("/", async (c) => {
	const lat = parseCoordinate(c.req.query("lat"), 90);
	const lng = parseCoordinate(c.req.query("lng"), 180);
	if (lat === null || lng === null) return c.json({ error: "invalid_coordinates" }, 400);

	const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
	const hit = cache.get(key);
	if (hit) return c.json(hit);

	if (!throttle(Date.now())) return c.json({ error: "reverse_geocode_rate_limited" }, 429);
	let place: ReversePlace;
	try {
		place = await reverseGeocodeGsi(lat, lng, loadMuni);
	} catch (err) {
		console.error("reverse-geocode", err);
		return c.json({ error: "reverse_geocode_unavailable" }, 502);
	}
	if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
	cache.set(key, place);
	return c.json(place);
});
