import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TAG_TEMPLATE } from "../src/tag-template";
import { addMember, api, createGroup, registerUser, uniqueEmail } from "./helpers";

type Group = {
	group_id: string;
	group_name: string;
	host_user_id: string;
	me: { is_host: boolean; can_edit: boolean; can_delete: boolean; can_invite: boolean };
};

describe("/api/groups 作成・一覧・詳細", () => {
	it("表示名を登録していなければ 403 not_registered", async () => {
		const res = await api(uniqueEmail(), "GET", "/api/groups");
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "not_registered" });
	});

	it("作成すると作った人がホストになり、members 行とタグのテンプレが入る", async () => {
		const host = await registerUser("host");
		const res = await api(host.email, "POST", "/api/groups", { group_name: "  家族  " });
		expect(res.status).toBe(201);
		const g = await res.json<Group>();
		expect(g.group_name).toBe("家族");
		expect(g.host_user_id).toBe(host.user_id);
		expect(g.me).toEqual({ is_host: true, can_edit: true, can_delete: true, can_invite: true });

		const member = await env.DB.prepare("SELECT * FROM members WHERE group_id = ? AND user_id = ?")
			.bind(g.group_id, host.user_id)
			.first();
		expect(member).not.toBeNull();

		const tags = await env.DB.prepare("SELECT tag_name FROM tags WHERE group_id = ? ORDER BY tag_name")
			.bind(g.group_id)
			.all<{ tag_name: string }>();
		expect(tags.results.map((t) => t.tag_name)).toEqual([...TAG_TEMPLATE].sort());
	});

	it.each([[{}], [{ group_name: "" }], [{ group_name: " " }], [{ group_name: "x".repeat(51) }], [{ group_name: 1 }]])(
		"おかしなグループ名は 400：%j",
		async (body) => {
			const u = await registerUser();
			expect((await api(u.email, "POST", "/api/groups", body)).status).toBe(400);
		},
	);

	it("一覧は自分が入っているグループだけ。bool は true/false で返る", async () => {
		const a = await registerUser("a");
		const b = await registerUser("b");
		const g1 = await createGroup(a.email, "g1");
		const g2 = await createGroup(b.email, "g2");
		await addMember(g2, a.user_id, { can_edit: true });
		await createGroup(b.email, "g3"); // a は入っていない

		const res = await api(a.email, "GET", "/api/groups");
		expect(res.status).toBe(200);
		const { groups } = await res.json<{ groups: Group[] }>();
		expect(groups.map((g) => g.group_id)).toEqual([g1, g2]);
		expect(groups[1].me).toEqual({ is_host: false, can_edit: true, can_delete: false, can_invite: false });
	});

	it("詳細：メンバーなら取れる、メンバーでなければ 403 forbidden。存在しないグループも 403（存在を見せない）", async () => {
		const a = await registerUser();
		const other = await registerUser();
		const g = await createGroup(a.email);
		expect((await api(a.email, "GET", `/api/groups/${g}`)).status).toBe(200);

		const res = await api(other.email, "GET", `/api/groups/${g}`);
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "forbidden" });
		const missing = await api(a.email, "GET", `/api/groups/${crypto.randomUUID()}`);
		expect(missing.status).toBe(403);
		expect(await missing.json()).toEqual({ error: "forbidden" });
	});
});

describe("/api/groups/:groupId 名前変更・解散", () => {
	it("編集権限があれば名前を変えられる、なければ 403", async () => {
		const host = await registerUser();
		const editor = await registerUser();
		const viewer = await registerUser();
		const g = await createGroup(host.email, "before");
		await addMember(g, editor.user_id, { can_edit: true });
		await addMember(g, viewer.user_id);

		const ok = await api(editor.email, "PATCH", `/api/groups/${g}`, { group_name: "after" });
		expect(ok.status).toBe(200);
		expect((await ok.json<Group>()).group_name).toBe("after");

		const ng = await api(viewer.email, "PATCH", `/api/groups/${g}`, { group_name: "x" });
		expect(ng.status).toBe(403);
		expect(await ng.json()).toEqual({ error: "forbidden" });
	});

	it("解散はホストだけ。解散すると関連データも消える", async () => {
		const host = await registerUser();
		const member = await registerUser();
		const g = await createGroup(host.email);
		await addMember(g, member.user_id, { can_edit: true, can_delete: true, can_invite: true });

		// 全権限を持っていてもホストでなければ解散できない
		expect((await api(member.email, "DELETE", `/api/groups/${g}`)).status).toBe(403);

		expect((await api(host.email, "DELETE", `/api/groups/${g}`)).status).toBe(204);
		expect(await env.DB.prepare("SELECT 1 FROM groups WHERE group_id = ?").bind(g).first()).toBeNull();
		const tags = await env.DB.prepare("SELECT COUNT(*) AS c FROM tags WHERE group_id = ?").bind(g).first<{ c: number }>();
		expect(tags!.c).toBe(0);
		expect((await api(member.email, "GET", `/api/groups/${g}`)).status).toBe(403);
	});
});
