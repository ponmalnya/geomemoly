import { env } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import { DELETED_USER_ID } from "../src/types";
import { SAME_ORIGIN } from "./helpers";

const TEAM = "test-team.cloudflareaccess.com";
const AUD = "test-aud";

// テストごとに別のメールを使って、DBの状態がぶつからないようにする
let n = 0;
const uniqueEmail = () => `user${++n}-${crypto.randomUUID()}@example.com`;

// ローカル開発モード（DEV_USER_EMAIL）で叩くヘルパー
function devRequest(email: string, method = "GET", body?: unknown) {
	const app = createApp();
	const init: RequestInit = { method, headers: { ...SAME_ORIGIN } };
	if (body !== undefined) {
		init.body = JSON.stringify(body);
		init.headers = { ...SAME_ORIGIN, "Content-Type": "application/json" };
	}
	return app.fetch(new Request("http://localhost/api/me", init), { ...env, DEV_USER_EMAIL: email });
}

describe("スキーマ", () => {
	it("退会済みユーザーの行が1つだけ入っている", async () => {
		const rows = await env.DB.prepare("SELECT user_id, mail_address FROM users WHERE is_deleted_user = 1").all();
		expect(rows.results).toEqual([{ user_id: DELETED_USER_ID, mail_address: null }]);
	});

	it("普通のユーザーはメールなしで作れない", async () => {
		await expect(
			env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, 'x', NULL)")
				.bind(crypto.randomUUID())
				.run(),
		).rejects.toThrow();
	});

	it("ピンが残っているユーザーは消せない（付け替え忘れ防止）", async () => {
		const userId = crypto.randomUUID();
		const groupId = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, 'a', ?)").bind(userId, uniqueEmail()),
			env.DB.prepare("INSERT INTO groups (group_id, group_name, host_user_id) VALUES (?, 'g', ?)").bind(groupId, userId),
			env.DB.prepare(
				"INSERT INTO pins (pin_id, group_id, user_id, title, latitude, longitude) VALUES (?, ?, ?, 'p', 35.0, 139.0)",
			).bind(crypto.randomUUID(), groupId, userId),
		]);
		await expect(env.DB.prepare("DELETE FROM users WHERE user_id = ?").bind(userId).run()).rejects.toThrow();
	});

	it("pins の updated_by / update_date は作るときは NULL。updated_by が残っているユーザーは消せない", async () => {
		const creator = crypto.randomUUID();
		const updater = crypto.randomUUID();
		const groupId = crypto.randomUUID();
		const pinId = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, 'a', ?)").bind(creator, uniqueEmail()),
			env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, 'b', ?)").bind(updater, uniqueEmail()),
			env.DB.prepare("INSERT INTO groups (group_id, group_name, host_user_id) VALUES (?, 'g', ?)").bind(groupId, creator),
			env.DB.prepare(
				"INSERT INTO pins (pin_id, group_id, user_id, title, latitude, longitude) VALUES (?, ?, ?, 'p', 35.0, 139.0)",
			).bind(pinId, groupId, creator),
		]);
		const row = await env.DB.prepare("SELECT updated_by, update_date FROM pins WHERE pin_id = ?").bind(pinId).first();
		expect(row).toEqual({ updated_by: null, update_date: null });

		// 存在しないユーザーは入れられない（FK）
		await expect(
			env.DB.prepare("UPDATE pins SET updated_by = ? WHERE pin_id = ?").bind(crypto.randomUUID(), pinId).run(),
		).rejects.toThrow();

		await env.DB.prepare("UPDATE pins SET updated_by = ? WHERE pin_id = ?").bind(updater, pinId).run();
		await expect(env.DB.prepare("DELETE FROM users WHERE user_id = ?").bind(updater).run()).rejects.toThrow();
	});

	it("invites の参加済みフラグは is_accepted（0 / 1 だけ）", async () => {
		const cols = await env.DB.prepare("SELECT name FROM pragma_table_info('invites')").all<{ name: string }>();
		const names = cols.results.map((c) => c.name);
		expect(names).toContain("is_accepted");
		expect(names).not.toContain("is_approved");

		const userId = crypto.randomUUID();
		const groupId = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, 'a', ?)").bind(userId, uniqueEmail()),
			env.DB.prepare("INSERT INTO groups (group_id, group_name, host_user_id) VALUES (?, 'g', ?)").bind(groupId, userId),
		]);
		const insert = (v: number) =>
			env.DB.prepare(
				"INSERT INTO invites (invite_id, group_id, mail_address, invited_by, expire_date, is_accepted) VALUES (?, ?, 'x@example.com', ?, '2099-01-01T00:00:00.000Z', ?)",
			)
				.bind(crypto.randomUUID(), groupId, userId, v)
				.run();
		await insert(1);
		await expect(insert(2)).rejects.toThrow(); // CHECK も新しい列名で効いている
	});

	it("グループを消すと pins / tags / members / pin_tags も消える（解散）", async () => {
		const userId = crypto.randomUUID();
		const groupId = crypto.randomUUID();
		const pinId = crypto.randomUUID();
		const tagId = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, 'a', ?)").bind(userId, uniqueEmail()),
			env.DB.prepare("INSERT INTO groups (group_id, group_name, host_user_id) VALUES (?, 'g', ?)").bind(groupId, userId),
			env.DB.prepare("INSERT INTO members (group_id, user_id) VALUES (?, ?)").bind(groupId, userId),
			env.DB.prepare(
				"INSERT INTO pins (pin_id, group_id, user_id, title, latitude, longitude) VALUES (?, ?, ?, 'p', 35.0, 139.0)",
			).bind(pinId, groupId, userId),
			env.DB.prepare("INSERT INTO tags (tag_id, group_id, tag_name) VALUES (?, ?, '旅行')").bind(tagId, groupId),
			env.DB.prepare("INSERT INTO pin_tags (pin_id, tag_id) VALUES (?, ?)").bind(pinId, tagId),
		]);

		await env.DB.prepare("DELETE FROM groups WHERE group_id = ?").bind(groupId).run();

		const count = async (sql: string, id: string) =>
			(await env.DB.prepare(sql).bind(id).first<{ c: number }>())!.c;
		expect(await count("SELECT COUNT(*) AS c FROM pins WHERE group_id = ?", groupId)).toBe(0);
		expect(await count("SELECT COUNT(*) AS c FROM tags WHERE group_id = ?", groupId)).toBe(0);
		expect(await count("SELECT COUNT(*) AS c FROM members WHERE group_id = ?", groupId)).toBe(0);
		expect(await count("SELECT COUNT(*) AS c FROM pin_tags WHERE pin_id = ?", pinId)).toBe(0);
	});
});

describe("/api/me", () => {
	it("未登録なら 404 not_registered", async () => {
		const res = await devRequest(uniqueEmail());
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: "not_registered" });
	});

	it("表示名を入れて登録 → GET で取れる", async () => {
		const email = uniqueEmail();
		const created = await devRequest(email, "POST", { name: "  ぽんまる  " });
		expect(created.status).toBe(201);
		const body = await created.json<{ name: string; mail_address: string }>();
		expect(body.name).toBe("ぽんまる"); // 前後の空白は落とす
		expect(body.mail_address).toBe(email);

		const got = await devRequest(email);
		expect(got.status).toBe(200);
		expect((await got.json<{ name: string }>()).name).toBe("ぽんまる");
	});

	it("2回登録しようとしたら 409", async () => {
		const email = uniqueEmail();
		await devRequest(email, "POST", { name: "a" });
		const res = await devRequest(email, "POST", { name: "b" });
		expect(res.status).toBe(409);
	});

	it("SELECT のあとで先に登録されていても（同時登録）、UNIQUE 違反を 409 にする", async () => {
		const email = uniqueEmail();
		await devRequest(email, "POST", { name: "first" });

		// 「まだ登録されていない」と見えた直後にもう 1 本が INSERT した状況を作る：
		// 最初の SELECT だけ null を返す DB に差し替えて、2 本目の POST を流す
		let firstSelect = true;
		const racyDb = new Proxy(env.DB, {
			get(target, prop) {
				if (prop !== "prepare") return Reflect.get(target, prop);
				return (sql: string) => {
					const stmt = target.prepare(sql);
					if (!firstSelect || !sql.startsWith("SELECT * FROM users WHERE mail_address")) return stmt;
					firstSelect = false;
					return { bind: () => ({ first: async () => null }) };
				};
			},
		});
		const res = await createApp().fetch(
			new Request("http://localhost/api/me", {
				method: "POST",
				body: JSON.stringify({ name: "second" }),
				headers: { ...SAME_ORIGIN, "Content-Type": "application/json" },
			}),
			{ ...env, DB: racyDb, DEV_USER_EMAIL: email },
		);
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "already_registered" });
	});

	it("同時に 2 回 POST しても 500 にならない（201 と 409 が 1 本ずつ）", async () => {
		const email = uniqueEmail();
		const [a, b] = await Promise.all([
			devRequest(email, "POST", { name: "a" }),
			devRequest(email, "POST", { name: "b" }),
		]);
		expect([a.status, b.status].sort()).toEqual([201, 409]);
	});

	it.each([[{}], [{ name: "" }], [{ name: "   " }], [{ name: "x".repeat(31) }], [{ name: 1 }]])(
		"おかしな表示名は 400：%j",
		async (body) => {
			const res = await devRequest(uniqueEmail(), "POST", body);
			expect(res.status).toBe(400);
		},
	);

	it("表示名を変更できる", async () => {
		const email = uniqueEmail();
		await devRequest(email, "POST", { name: "before" });
		const res = await devRequest(email, "PATCH", { name: "after" });
		expect(res.status).toBe(200);
		expect((await res.json<{ name: string }>()).name).toBe("after");
	});

	it("未登録で変更しようとしたら 404", async () => {
		const res = await devRequest(uniqueEmail(), "PATCH", { name: "x" });
		expect(res.status).toBe(404);
	});
});

describe("Access の JWT 検証（本番モード）", () => {
	let privateKey: CryptoKey;
	let otherKey: CryptoKey;
	let jwks: ReturnType<typeof createLocalJWKSet>;

	beforeAll(async () => {
		const pair = await generateKeyPair("RS256");
		privateKey = pair.privateKey;
		otherKey = (await generateKeyPair("RS256")).privateKey;
		const jwk = await exportJWK(pair.publicKey);
		jwks = createLocalJWKSet({ keys: [{ ...jwk, alg: "RS256", kid: "k1" }] });
	});

	const sign = (opts: { key?: CryptoKey; iss?: string; aud?: string; exp?: string; email?: string } = {}) =>
		new SignJWT(opts.email === undefined ? { email: "jwt-user@example.com" } : { email: opts.email })
			.setProtectedHeader({ alg: "RS256", kid: "k1" })
			.setIssuer(opts.iss ?? `https://${TEAM}`)
			.setAudience(opts.aud ?? AUD)
			.setIssuedAt()
			.setExpirationTime(opts.exp ?? "5m")
			.sign(opts.key ?? privateKey);

	// DEV_USER_EMAIL が入っていても、本番設定があれば JWT が優先されることも一緒に確かめる
	const prodEnv = () => ({ ...env, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, DEV_USER_EMAIL: "dev@example.com" });

	const call = (token?: string) =>
		createApp(jwks).fetch(
			new Request("http://localhost/api/me", token ? { headers: { "Cf-Access-Jwt-Assertion": token } } : {}),
			prodEnv(),
		);

	it("正しいトークンなら通る（未登録なので 404 まで行く）", async () => {
		const res = await call(await sign());
		expect(res.status).toBe(404);
	});

	it("ヘッダーがなければ 401（DEV_USER_EMAIL があっても使わない）", async () => {
		expect((await call()).status).toBe(401);
	});

	it("別の鍵で署名されていたら 401", async () => {
		expect((await call(await sign({ key: otherKey }))).status).toBe(401);
	});

	it("aud が違ったら 401", async () => {
		expect((await call(await sign({ aud: "other-app" }))).status).toBe(401);
	});

	it("iss が違ったら 401", async () => {
		expect((await call(await sign({ iss: "https://evil.cloudflareaccess.com" }))).status).toBe(401);
	});

	it("期限切れなら 401", async () => {
		expect((await call(await sign({ exp: "-1m" }))).status).toBe(401);
	});

	it("email が空なら 401", async () => {
		expect((await call(await sign({ email: "" }))).status).toBe(401);
	});

	it("認証の設定が何もなければ 500（通さない）", async () => {
		// .dev.vars に DEV_USER_EMAIL があるとテスト用 env にも入ってくるので、明示的に消す
		const res = await createApp().fetch(new Request("http://localhost/api/me"), {
			...env,
			DEV_USER_EMAIL: undefined,
			ACCESS_TEAM_DOMAIN: undefined,
			ACCESS_AUD: undefined,
		});
		expect(res.status).toBe(500);
	});
});
