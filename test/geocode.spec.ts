import { describe, expect, it } from "vitest";
import { createThrottle, GEOCODE_USER_AGENT, searchNominatim } from "../src/routes/geocode";
import { api, registerUser, uniqueEmail } from "./helpers";

// 本物の Nominatim はテストから呼ばない（利用規約の回数制限があるので）。
// ルートは入力チェックまで、Nominatim を呼ぶ部分は fetch を差し替えて確かめる

describe("GET /api/geocode の入力チェック", () => {
	it("表示名を登録していなければ 403", async () => {
		const res = await api(uniqueEmail(), "GET", "/api/geocode?q=%E9%8E%8C%E5%80%89");
		expect(res.status).toBe(403);
	});

	it.each(["", "?q=", "?q=%20%20", `?q=${"x".repeat(101)}`])("q がない・空・長すぎるなら 400：%s", async (query) => {
		const user = await registerUser();
		const res = await api(user.email, "GET", `/api/geocode${query}`);
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "invalid_geocode_query", max: 100 });
	});
});

describe("searchNominatim", () => {
	it("アプリの User-Agent を付けて呼び、結果を { name, display_name, latitude, longitude } にする", async () => {
		let called: { url: string; ua: string | null } | null = null;
		const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			called = { url: String(input), ua: new Headers(init?.headers).get("User-Agent") };
			return Response.json([
				{ name: "鎌倉大仏", display_name: "鎌倉大仏, 長谷, 鎌倉市", lat: "35.3168", lon: "139.5357" },
				{ name: "", display_name: "名前なし, どこか", lat: "35", lon: "139" },
				{ name: "壊れた", display_name: "x", lat: "abc", lon: "139" },
			]);
		}) as typeof fetch;

		const places = await searchNominatim("鎌倉大仏", fakeFetch);
		expect(called!.ua).toBe(GEOCODE_USER_AGENT);
		const url = new URL(called!.url);
		expect(url.origin + url.pathname).toBe("https://nominatim.openstreetmap.org/search");
		expect(url.searchParams.get("q")).toBe("鎌倉大仏");
		expect(url.searchParams.get("format")).toBe("jsonv2");
		expect(places).toEqual([
			{ name: "鎌倉大仏", display_name: "鎌倉大仏, 長谷, 鎌倉市", latitude: 35.3168, longitude: 139.5357 },
			{ name: "名前なし", display_name: "名前なし, どこか", latitude: 35, longitude: 139 },
		]);
	});

	it("Nominatim がエラーを返したら例外", async () => {
		const fakeFetch = (async () => new Response("busy", { status: 429 })) as unknown as typeof fetch;
		await expect(searchNominatim("x", fakeFetch)).rejects.toThrow("Nominatim 429");
	});
});

describe("createThrottle", () => {
	it("前回から間隔があいていなければ false", () => {
		const take = createThrottle(1000);
		expect(take(10_000)).toBe(true);
		expect(take(10_500)).toBe(false);
		expect(take(10_999)).toBe(false);
		expect(take(11_000)).toBe(true);
	});
});
