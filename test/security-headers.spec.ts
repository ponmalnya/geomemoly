import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import { api, createGroup, registerUser } from "./helpers";
import { JPEG } from "./images";

const expectHeaders = (res: Response) => {
	expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
	expect(res.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'none'");
};

describe("/api/* のセキュリティヘッダー（#35）", () => {
	it("普通の応答に付く", async () => {
		const u = await registerUser();
		expectHeaders(await api(u.email, "GET", "/api/me"));
		const g = await createGroup(u.email);
		expectHeaders(await api(u.email, "GET", `/api/groups/${g}`));
	});

	it("エラーの応答（未登録 404・所属外 403・存在しない API 404）にも付く", async () => {
		const u = await registerUser();
		const other = await registerUser();
		const g = await createGroup(u.email);
		expectHeaders(await api(`none-${crypto.randomUUID()}@example.com`, "GET", "/api/me"));
		expectHeaders(await api(other.email, "GET", `/api/groups/${g}`));
		expectHeaders(await api(u.email, "GET", "/api/nothing-here"));
	});

	it("認証で弾かれた 401 にも付く", async () => {
		const res = await createApp().fetch(new Request("http://localhost/api/me"), {
			...env,
			DEV_USER_EMAIL: undefined,
			ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com",
			ACCESS_AUD: "aud",
		});
		expect(res.status).toBe(401);
		expectHeaders(res);
	});

	it("サムネの画像（R2 から返すバイト列）にも付く", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const pin = await (await api(u.email, "POST", `/api/groups/${g}/pins`, { title: "t", latitude: 1, longitude: 1 })).json<{ pin_id: string }>();
		const path = `/api/groups/${g}/pins/${pin.pin_id}/thumbnail`;
		const devEnv = { ...env, DEV_USER_EMAIL: u.email, ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined };
		const put = await createApp().fetch(new Request(`http://localhost${path}`, { method: "PUT", body: JPEG, headers: { "Content-Type": "image/jpeg", "Sec-Fetch-Site": "same-origin" } }), devEnv);
		expect(put.status).toBe(204);
		const res = await createApp().fetch(new Request(`http://localhost${path}`), devEnv);
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("image/jpeg");
		expectHeaders(res);
		expect((await res.arrayBuffer()).byteLength).toBe(JPEG.byteLength);
	});
});
