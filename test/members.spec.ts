import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addMember, api, createGroup, registerUser } from "./helpers";

type Member = {
	user_id: string;
	name: string;
	is_host: boolean;
	can_edit: boolean;
	can_delete: boolean;
	can_invite: boolean;
};

const hostOf = async (groupId: string) =>
	(await env.DB.prepare("SELECT host_user_id FROM groups WHERE group_id = ?").bind(groupId).first<{ host_user_id: string }>())
		?.host_user_id ?? null;

describe("メンバー一覧", () => {
	it("入った順に並び、ホストは全権限 true で返る", async () => {
		const host = await registerUser("host");
		const m = await registerUser("m");
		const g = await createGroup(host.email);
		await addMember(g, m.user_id, { can_invite: true, join_date: "2999-01-01T00:00:00.000Z" });

		const res = await api(m.email, "GET", `/api/groups/${g}/members`);
		expect(res.status).toBe(200);
		const { members } = await res.json<{ members: Member[] }>();
		expect(members.map((x) => [x.name, x.is_host, x.can_edit, x.can_delete, x.can_invite])).toEqual([
			["host", true, true, true, true],
			["m", false, false, false, true],
		]);
	});

	it("メンバーでなければ 403", async () => {
		const host = await registerUser();
		const other = await registerUser();
		const g = await createGroup(host.email);
		expect((await api(other.email, "GET", `/api/groups/${g}/members`)).status).toBe(403);
	});
});

describe("脱退", () => {
	it("ホストでない人が抜けても、ホストはそのまま", async () => {
		const host = await registerUser();
		const m = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, m.user_id);

		const res = await api(m.email, "POST", `/api/groups/${g}/leave`);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ dissolved: false, host_user_id: host.user_id });
		expect((await api(m.email, "GET", `/api/groups/${g}`)).status).toBe(403);
	});

	it("ホストが抜けたら join_date が一番早い人に引き継ぐ（登録順ではない）", async () => {
		const host = await registerUser();
		const late = await registerUser();
		const early = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, late.user_id, { join_date: "2999-02-01T00:00:00.000Z" });
		await addMember(g, early.user_id, { join_date: "2999-01-01T00:00:00.000Z" });

		const res = await api(host.email, "POST", `/api/groups/${g}/leave`);
		expect(await res.json()).toEqual({ dissolved: false, host_user_id: early.user_id });
		expect(await hostOf(g)).toBe(early.user_id);

		// 引き継いだ人は全権限になる
		const me = await api(early.email, "GET", `/api/groups/${g}`);
		expect((await me.json<{ me: unknown }>()).me).toEqual({ is_host: true, can_edit: true, can_delete: true, can_invite: true });
	});

	it("最後の 1 人が抜けたら解散する", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		const res = await api(host.email, "POST", `/api/groups/${g}/leave`);
		expect(await res.json()).toEqual({ dissolved: true, host_user_id: null });
		expect(await hostOf(g)).toBeNull();
	});

	it("抜けた人のピンは残る", async () => {
		const host = await registerUser();
		const m = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, m.user_id);
		const pinId = crypto.randomUUID();
		await env.DB.prepare(
			"INSERT INTO pins (pin_id, group_id, user_id, title, latitude, longitude) VALUES (?, ?, ?, 'p', 35, 139)",
		)
			.bind(pinId, g, m.user_id)
			.run();
		await api(m.email, "POST", `/api/groups/${g}/leave`);
		expect(await env.DB.prepare("SELECT 1 FROM pins WHERE pin_id = ?").bind(pinId).first()).not.toBeNull();
	});
});

describe("メンバー除外", () => {
	it("ホストは外せる。外された人はグループが見えなくなる", async () => {
		const host = await registerUser();
		const m = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, m.user_id);

		expect((await api(host.email, "DELETE", `/api/groups/${g}/members/${m.user_id}`)).status).toBe(204);
		expect((await api(m.email, "GET", `/api/groups/${g}`)).status).toBe(403);
		// もういないので 404（グループには入っているので、ここはメンバーが見つからない 404）
		expect((await api(host.email, "DELETE", `/api/groups/${g}/members/${m.user_id}`)).status).toBe(404);
	});

	it("ホスト以外は外せない（全権限を持っていても）", async () => {
		const host = await registerUser();
		const a = await registerUser();
		const b = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, a.user_id, { can_edit: true, can_delete: true, can_invite: true });
		await addMember(g, b.user_id);
		expect((await api(a.email, "DELETE", `/api/groups/${g}/members/${b.user_id}`)).status).toBe(403);
	});

	it("ホストが自分を外そうとしたら 400（脱退を使う）", async () => {
		const host = await registerUser();
		const g = await createGroup(host.email);
		const res = await api(host.email, "DELETE", `/api/groups/${g}/members/${host.user_id}`);
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "cannot_remove_self" });
	});
});

describe("権限編集", () => {
	it("ホストは送った項目だけ変えられる", async () => {
		const host = await registerUser();
		const m = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, m.user_id, { can_invite: true });

		const res = await api(host.email, "PATCH", `/api/groups/${g}/members/${m.user_id}`, { can_edit: true });
		expect(res.status).toBe(200);
		const body = await res.json<Member>();
		expect([body.can_edit, body.can_delete, body.can_invite]).toEqual([true, false, true]);

		// 実際に編集権限が効く
		expect((await api(m.email, "PATCH", `/api/groups/${g}`, { group_name: "x" })).status).toBe(200);
	});

	it("ホスト以外は 403", async () => {
		const host = await registerUser();
		const a = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, a.user_id, { can_edit: true, can_delete: true, can_invite: true });
		expect((await api(a.email, "PATCH", `/api/groups/${g}/members/${a.user_id}`, { can_edit: false })).status).toBe(403);
	});

	it.each([[{}], [{ can_edit: 1 }], [{ can_edit: "true" }], [{ is_host: true }]])("おかしな body は 400：%j", async (body) => {
		const host = await registerUser();
		const m = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, m.user_id);
		expect((await api(host.email, "PATCH", `/api/groups/${g}/members/${m.user_id}`, body)).status).toBe(400);
	});

	it("ホスト自身の権限は変えられない / メンバーでない人は 404", async () => {
		const host = await registerUser();
		const stranger = await registerUser();
		const g = await createGroup(host.email);
		const self = await api(host.email, "PATCH", `/api/groups/${g}/members/${host.user_id}`, { can_edit: false });
		expect(self.status).toBe(400);
		expect(await self.json()).toEqual({ error: "cannot_change_host" });
		const res = await api(host.email, "PATCH", `/api/groups/${g}/members/${stranger.user_id}`, { can_edit: true });
		expect(res.status).toBe(404);
	});
});
