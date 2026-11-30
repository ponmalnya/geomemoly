import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import { addMember, api, createGroup, registerUser } from "./helpers";

// ヘッダーを自分で決めて叩く（helpers の api は同じオリジンのヘッダーを付けてしまうので使わない）
const raw = (email: string, method: string, path: string, init: RequestInit = {}) =>
	createApp().fetch(new Request(`http://localhost${path}`, { method, ...init }), {
		...env,
		DEV_USER_EMAIL: email,
		ACCESS_TEAM_DOMAIN: undefined,
		ACCESS_AUD: undefined,
	});

const groupExists = async (groupId: string) =>
	(await env.DB.prepare("SELECT 1 FROM groups WHERE group_id = ?").bind(groupId).first()) !== null;

describe("CSRF（GET 以外は同じオリジンからだけ）", () => {
	it("他のサイトのフォーム風の POST（text/plain に JSON を入れる）は 403 で、グループはできない", async () => {
		const u = await registerUser();
		const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM groups WHERE host_user_id = ?").bind(u.user_id).first<{ n: number }>();
		const res = await raw(u.email, "POST", "/api/groups", {
			headers: { "Content-Type": "text/plain", Origin: "https://evil.example" },
			body: '{"group_name":"csrf","x":"="}',
		});
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "csrf_rejected" });
		const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM groups WHERE host_user_id = ?").bind(u.user_id).first<{ n: number }>();
		expect(after!.n).toBe(before!.n);
	});

	it("他のサイトからのボディなし POST（no-cors の fetch）で /leave しても解散しない", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const res = await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: { Origin: "https://evil.example" } });
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "csrf_rejected" });
		expect(await groupExists(g)).toBe(true);
	});

	it("今のブラウザ（Sec-Fetch-Site: cross-site 付き）で他のサイトから /leave しても 403。メンバーのまま", async () => {
		const host = await registerUser("host");
		const x = await registerUser("x");
		const g = await createGroup(host.email);
		await addMember(g, x.user_id);
		const res = await raw(x.email, "POST", `/api/groups/${g}/leave`, {
			headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
		});
		expect(res.status).toBe(403);
		expect((await api(x.email, "GET", `/api/groups/${g}`)).status).toBe(200);
	});

	it("同じサイトの別サブドメイン（same-site）も通さない", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const res = await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: { "Sec-Fetch-Site": "same-site" } });
		expect(res.status).toBe(403);
		expect(await groupExists(g)).toBe(true);
	});

	it("Sec-Fetch-Site: none（アドレスバーなどから）も通さない", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		expect((await raw(u.email, "DELETE", `/api/groups/${g}`, { headers: { "Sec-Fetch-Site": "none" } })).status).toBe(403);
		expect(await groupExists(g)).toBe(true);
	});

	it("Sec-Fetch-Site があればそちらを見る（cross-site なら Origin が自分でも 403）", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const res = await raw(u.email, "POST", `/api/groups/${g}/leave`, {
			headers: { "Sec-Fetch-Site": "cross-site", Origin: "http://localhost" },
		});
		expect(res.status).toBe(403);
	});

	it("Sec-Fetch-Site も Origin もなければ 403（ブラウザ以外。curl などはヘッダーを付ける）", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		expect((await raw(u.email, "POST", `/api/groups/${g}/leave`)).status).toBe(403);
		expect(await groupExists(g)).toBe(true);
	});

	it("Origin: null（sandbox の iframe など）は 403", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		expect((await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: { Origin: "null" } })).status).toBe(403);
	});

	it("Sec-Fetch-Site: same-origin なら通る", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const res = await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: { "Sec-Fetch-Site": "same-origin" } });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ dissolved: true, host_user_id: null });
	});

	it("Sec-Fetch-Site がなくても、Origin がリクエスト先と同じなら通る", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const res = await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: { Origin: "http://localhost" } });
		expect(res.status).toBe(200);
	});

	it("Origin はポートまで一致しないと通さない", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		expect((await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: { Origin: "http://localhost:8787" } })).status).toBe(403);
	});

	it("GET はヘッダーがなくても通る（読むだけなので対象外）", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		expect((await raw(u.email, "GET", `/api/groups/${g}`)).status).toBe(200);
	});

	it("サムネの PUT も対象（他のサイトからは 403）", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		const pin = await (await api(u.email, "POST", `/api/groups/${g}/pins`, { title: "t", latitude: 1, longitude: 1 })).json<{ pin_id: string }>();
		const res = await raw(u.email, "PUT", `/api/groups/${g}/pins/${pin.pin_id}/thumbnail`, {
			headers: { "Content-Type": "image/jpeg", "Sec-Fetch-Site": "cross-site" },
			body: new Uint8Array([0xff, 0xd8, 0xff]),
		});
		expect(res.status).toBe(403);
	});

	it("認証より前に見る（他のサイトからなら、ログインしていなくても 401 ではなく 403）", async () => {
		const res = await createApp().fetch(
			new Request("http://localhost/api/me", { method: "POST", headers: { "Sec-Fetch-Site": "cross-site" } }),
			{ ...env, DEV_USER_EMAIL: undefined, ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com", ACCESS_AUD: "aud" },
		);
		expect(res.status).toBe(403);
	});
});

describe("JSON を受けるルートは Content-Type: application/json 必須", () => {
	const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
	const groupCount = async (userId: string) =>
		(await env.DB.prepare("SELECT COUNT(*) AS n FROM groups WHERE host_user_id = ?").bind(userId).first<{ n: number }>())!.n;

	it("text/plain に JSON を入れても 415 で、グループはできない（同じオリジンからでも）", async () => {
		const u = await registerUser();
		const before = await groupCount(u.user_id);
		const res = await raw(u.email, "POST", "/api/groups", {
			headers: { ...sameOrigin, "Content-Type": "text/plain" },
			body: '{"group_name":"csrf","x":"="}',
		});
		expect(res.status).toBe(415);
		expect(await res.json()).toEqual({ error: "unsupported_media_type" });
		expect(await groupCount(u.user_id)).toBe(before);
	});

	it("Content-Type なし（type の空の Blob をボディにした fetch）も 415", async () => {
		const u = await registerUser();
		const res = await raw(u.email, "POST", "/api/groups", {
			headers: sameOrigin,
			body: new Blob(['{"group_name":"x"}']),
		});
		expect(res.headers.get("Content-Type")).toContain("application/json");
		expect(res.status).toBe(415);
	});

	it.each(["application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/json-patch+json"])(
		"%s は 415",
		async (type) => {
			const u = await registerUser();
			const res = await raw(u.email, "POST", "/api/groups", {
				headers: { ...sameOrigin, "Content-Type": type },
				body: '{"group_name":"x"}',
			});
			expect(res.status).toBe(415);
		},
	);

	it.each(["application/json; charset=utf-8", "Application/JSON"])("%s は通る", async (type) => {
		const u = await registerUser();
		const res = await raw(u.email, "POST", "/api/groups", {
			headers: { ...sameOrigin, "Content-Type": type },
			body: '{"group_name":"ok"}',
		});
		expect(res.status).toBe(201);
	});

	it("/api/me の登録・名前の変更も 415", async () => {
		const email = `ct-${crypto.randomUUID()}@example.com`;
		const post = await raw(email, "POST", "/api/me", { headers: { ...sameOrigin, "Content-Type": "text/plain" }, body: '{"name":"a"}' });
		expect(post.status).toBe(415);
		const u = await registerUser("before");
		const patch = await raw(u.email, "PATCH", "/api/me", { headers: { ...sameOrigin, "Content-Type": "text/plain" }, body: '{"name":"after"}' });
		expect(patch.status).toBe(415);
		expect(await (await api(u.email, "GET", "/api/me")).json()).toMatchObject({ name: "before" });
	});

	it("ボディを読まないルート（/leave など）は Content-Type を見ない", async () => {
		const u = await registerUser();
		const g = await createGroup(u.email);
		expect((await raw(u.email, "POST", `/api/groups/${g}/leave`, { headers: sameOrigin })).status).toBe(200);
	});
});
