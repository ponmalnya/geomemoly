import { describe, expect, it } from "vitest";
import { createMuniLoader, parseCoordinate, parseMuniJs, reverseGeocodeGsi } from "../src/routes/reverse-geocode";
import { api, registerUser, uniqueEmail } from "./helpers";

// 本物の国土地理院はテストから呼ばない。ルートは入力チェックまで、外を呼ぶ部分は fetch を差し替えて確かめる

const MUNI_JS = `GSI.MUNI_ARRAY = {};
GSI.MUNI_ARRAY["1101"] = '1,北海道,1101,札幌市　中央区';
GSI.MUNI_ARRAY["14204"] = '14,神奈川県,14204,鎌倉市';
GSI.MUNI_ARRAY["99999"] = 'こわれた行';
`;

const muniOf = (text: string) => async () => parseMuniJs(text);

const fakeGsi = (body: unknown, status = 200) => {
	const calls: string[] = [];
	const fn = (async (input: RequestInfo | URL) => {
		calls.push(String(input));
		return new Response(JSON.stringify(body), { status });
	}) as typeof fetch;
	return { fn, calls };
};

describe("GET /api/reverse-geocode の入力チェック", () => {
	it("表示名を登録していなければ 403", async () => {
		const res = await api(uniqueEmail(), "GET", "/api/reverse-geocode?lat=35&lng=139");
		expect(res.status).toBe(403);
	});

	it.each(["", "?lat=35", "?lng=139", "?lat=abc&lng=139", "?lat=91&lng=139", "?lat=35&lng=-181", "?lat=&lng=139", "?lat=Infinity&lng=1"])(
		"座標がない・数でない・範囲外なら 400：%s",
		async (query) => {
			const user = await registerUser();
			const res = await api(user.email, "GET", `/api/reverse-geocode${query}`);
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error: "invalid_coordinates" });
		},
	);
});

describe("parseCoordinate", () => {
	it("範囲内の数だけ通す", () => {
		expect(parseCoordinate("35.3168", 90)).toBe(35.3168);
		expect(parseCoordinate("-90", 90)).toBe(-90);
		expect(parseCoordinate("90.0001", 90)).toBeNull();
		expect(parseCoordinate(" ", 90)).toBeNull();
		expect(parseCoordinate(undefined, 90)).toBeNull();
	});
});

describe("parseMuniJs", () => {
	it("コード → 都道府県・市区町村。区の全角空白は詰める、壊れた行は飛ばす", () => {
		const m = parseMuniJs(MUNI_JS);
		expect(m.get("14204")).toEqual({ prefecture: "神奈川県", municipality: "鎌倉市" });
		expect(m.get("1101")).toEqual({ prefecture: "北海道", municipality: "札幌市中央区" });
		expect(m.has("99999")).toBe(false);
	});
});

describe("reverseGeocodeGsi", () => {
	it("LonLatToAddress を lat / lon で呼び、市区町村＋町名にする", async () => {
		const gsi = fakeGsi({ results: { muniCd: "14204", lv01Nm: "長谷四丁目" } });
		const place = await reverseGeocodeGsi(35.3168, 139.5357, muniOf(MUNI_JS), gsi.fn);
		const url = new URL(gsi.calls[0]);
		expect(url.origin + url.pathname).toBe("https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress");
		expect(url.searchParams.get("lat")).toBe("35.3168");
		expect(url.searchParams.get("lon")).toBe("139.5357");
		expect(place).toEqual({ name: "鎌倉市長谷四丁目", prefecture: "神奈川県", municipality: "鎌倉市", area: "長谷四丁目" });
	});

	it("コードの先頭の 0 があってもなくても引ける（北海道は 01xxx）", async () => {
		const gsi = fakeGsi({ results: { muniCd: "01101", lv01Nm: "北一条西二丁目" } });
		const place = await reverseGeocodeGsi(43.06, 141.35, muniOf(MUNI_JS), gsi.fn);
		expect(place.name).toBe("札幌市中央区北一条西二丁目");
	});

	it("町名が「－」なら市区町村だけ", async () => {
		const gsi = fakeGsi({ results: { muniCd: "14204", lv01Nm: "－" } });
		expect((await reverseGeocodeGsi(35, 139, muniOf(MUNI_JS), gsi.fn)).name).toBe("鎌倉市");
	});

	it("対応表が取れなければ町名だけ", async () => {
		const gsi = fakeGsi({ results: { muniCd: "14204", lv01Nm: "長谷四丁目" } });
		const place = await reverseGeocodeGsi(35, 139, async () => null, gsi.fn);
		expect(place).toEqual({ name: "長谷四丁目", prefecture: null, municipality: null, area: "長谷四丁目" });
	});

	it("日本の外・海の上（results がない）なら name: null", async () => {
		const gsi = fakeGsi({});
		expect(await reverseGeocodeGsi(0, 0, muniOf(MUNI_JS), gsi.fn)).toEqual({
			name: null,
			prefecture: null,
			municipality: null,
			area: null,
		});
	});

	it("エラーが返ったら例外", async () => {
		const gsi = fakeGsi("busy", 503);
		await expect(reverseGeocodeGsi(35, 139, muniOf(MUNI_JS), gsi.fn)).rejects.toThrow("GSI reverse 503");
	});
});

describe("createMuniLoader", () => {
	it("1 回取ったら使い回す。失敗したら null で、次に呼ばれたときに取り直す", async () => {
		let n = 0;
		let fail = true;
		const fn = (async () => {
			n++;
			return fail ? new Response("x", { status: 500 }) : new Response(MUNI_JS);
		}) as unknown as typeof fetch;
		const load = createMuniLoader(fn);
		expect(await load()).toBeNull();
		fail = false;
		const t = await load();
		expect(t?.get("14204")?.municipality).toBe("鎌倉市");
		await load();
		expect(n).toBe(2);
	});
});
