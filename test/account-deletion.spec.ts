import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { DELETED_USER_ID } from "../src/types";
import { addMember, api, createGroup, registerUser } from "./helpers";

type Pin = {
	pin_id: string;
	created_by: { user_id: string | null; name: string; status: string };
	updated_by: { user_id: string | null; name: string; status: string } | null;
};

const createPin = async (email: string, g: string) =>
	(await api(email, "POST", `/api/groups/${g}/pins`, { title: "p", latitude: 35, longitude: 139 })).json<Pin>();

const detail = async (email: string, g: string, pinId: string) =>
	(await api(email, "GET", `/api/groups/${g}/pins/${pinId}`)).json<Pin>();

const deleted = { user_id: null, name: "退会済みユーザー", status: "deleted_user" };

describe("退会（DELETE /api/me）", () => {
	it("users の行が消えて、もう一度 GET /api/me すると 404。同じメールで登録し直すと別人になる", async () => {
		const u = await registerUser("u");
		const res = await api(u.email, "DELETE", "/api/me");
		expect(res.status).toBe(204);
		expect((await api(u.email, "GET", "/api/me")).status).toBe(404);
		expect(await env.DB.prepare("SELECT 1 FROM users WHERE user_id = ?").bind(u.user_id).first()).toBeNull();

		const again = await (await api(u.email, "POST", "/api/me", { name: "u2" })).json<{ user_id: string }>();
		expect(again.user_id).not.toBe(u.user_id);
	});

	it("未登録なら 404 not_registered", async () => {
		const res = await api(`nobody-${crypto.randomUUID()}@example.com`, "DELETE", "/api/me");
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: "not_registered" });
	});

	it("作ったピン・更新したピン・作った招待は退会済みユーザーに付け替わって残る", async () => {
		const host = await registerUser("host");
		const leaver = await registerUser("leaver");
		const g = await createGroup(host.email);
		await addMember(g, leaver.user_id, { can_edit: true, can_invite: true });

		const own = await createPin(leaver.email, g);
		const hosts = await createPin(host.email, g);
		await api(leaver.email, "PATCH", `/api/groups/${g}/pins/${hosts.pin_id}`, { title: "edited" });
		const untouched = await createPin(host.email, g);
		const inv = await (
			await api(leaver.email, "POST", `/api/groups/${g}/invites`, { mail_address: "x@example.com" })
		).json<{ invite_id: string }>();

		expect((await api(leaver.email, "DELETE", "/api/me")).status).toBe(204);

		expect((await detail(host.email, g, own.pin_id)).created_by).toEqual(deleted);
		const h = await detail(host.email, g, hosts.pin_id);
		expect(h.created_by.user_id).toBe(host.user_id);
		expect(h.updated_by).toEqual(deleted);
		// 未更新のピンは updated_by が NULL のまま（付け替えで退会済みユーザーにならない）
		expect((await detail(host.email, g, untouched.pin_id)).updated_by).toBeNull();

		const row = await env.DB.prepare("SELECT invited_by FROM invites WHERE invite_id = ?").bind(inv.invite_id).first();
		expect(row).toEqual({ invited_by: DELETED_USER_ID });
		const { invites } = await (await api(host.email, "GET", `/api/groups/${g}/invites`)).json<{
			invites: { invited_by: unknown }[];
		}>();
		expect(invites[0].invited_by).toEqual(deleted);
	});

	it("ホストだったグループは入った順で次の人に引き継ぐ。最後の 1 人だったグループは解散する", async () => {
		const leaver = await registerUser("leaver");
		const early = await registerUser("early");
		const late = await registerUser("late");
		const shared = await createGroup(leaver.email, "shared");
		await addMember(shared, late.user_id, { join_date: "2026-01-02T00:00:00.000Z" });
		await addMember(shared, early.user_id, { join_date: "2026-01-01T00:00:00.000Z" });
		const solo = await createGroup(leaver.email, "solo");
		const soloPin = await createPin(leaver.email, solo);
		// ホストではないグループ
		const other = await createGroup(early.email, "other");
		await addMember(other, leaver.user_id);

		expect((await api(leaver.email, "DELETE", "/api/me")).status).toBe(204);

		const g = await env.DB.prepare("SELECT host_user_id FROM groups WHERE group_id = ?").bind(shared).first();
		expect(g).toEqual({ host_user_id: early.user_id });
		expect(await env.DB.prepare("SELECT 1 FROM groups WHERE group_id = ?").bind(solo).first()).toBeNull();
		expect(await env.DB.prepare("SELECT 1 FROM pins WHERE pin_id = ?").bind(soloPin.pin_id).first()).toBeNull();
		const { members } = await (await api(early.email, "GET", `/api/groups/${other}/members`)).json<{
			members: { user_id: string }[];
		}>();
		expect(members.map((m) => m.user_id)).toEqual([early.user_id]);
	});

	it("途中の文が失敗したら全部戻る（1 トランザクション）", async () => {
		const leaver = await registerUser("leaver");
		const g = await createGroup(leaver.email);
		const pin = await createPin(leaver.email, g);
		const other = await registerUser("other");
		const g2 = await createGroup(other.email);
		await addMember(g2, leaver.user_id);
		// 付け替え対象にない列（groups.host_user_id）で leaver を参照させて、最後の DELETE users を FK で落とす
		const g3 = crypto.randomUUID();
		await env.DB.prepare("INSERT INTO groups (group_id, group_name, host_user_id) VALUES (?, 'orphan', ?)")
			.bind(g3, leaver.user_id)
			.run();

		const res = await api(leaver.email, "DELETE", "/api/me");
		expect(res.status).toBe(500);
		expect((await api(leaver.email, "GET", "/api/me")).status).toBe(200);
		expect(await env.DB.prepare("SELECT 1 FROM groups WHERE group_id = ?").bind(g).first()).not.toBeNull();
		expect((await detail(leaver.email, g, pin.pin_id)).created_by.user_id).toBe(leaver.user_id);
		expect(await env.DB.prepare("SELECT 1 FROM members WHERE group_id = ? AND user_id = ?").bind(g2, leaver.user_id).first()).not.toBeNull();
	});
});
