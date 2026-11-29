import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { INVITE_EXPIRE_DAYS } from "../src/types";
import { addMember, api, createGroup, registerUser, uniqueEmail } from "./helpers";

type Invite = {
	invite_id: string;
	mail_address: string;
	status: "pending" | "accepted" | "expired";
	expire_date: string;
	create_date: string;
	invited_by: { user_id: string | null; name: string; status: string };
};

// ホスト＋招待権限あり＋権限なし
async function setup() {
	const host = await registerUser("host");
	const inviter = await registerUser("inviter");
	const viewer = await registerUser("viewer");
	const g = await createGroup(host.email);
	await addMember(g, inviter.user_id, { can_invite: true });
	await addMember(g, viewer.user_id);
	return { host, inviter, viewer, g };
}

async function invite(email: string, g: string, mail_address: string) {
	const res = await api(email, "POST", `/api/groups/${g}/invites`, { mail_address });
	expect(res.status).toBe(201);
	return res.json<Invite>();
}

const expire = (inviteId: string) =>
	env.DB.prepare("UPDATE invites SET expire_date = '2000-01-01T00:00:00.000Z' WHERE invite_id = ?").bind(inviteId).run();

describe("招待の作成", () => {
	it("招待権限があれば作れる。メールは小文字にそろえ、期限は INVITE_EXPIRE_DAYS 日後", async () => {
		const { inviter, g } = await setup();
		const before = Date.now();
		const inv = await invite(inviter.email, g, "  Friend@Example.COM ");
		expect(inv).toMatchObject({
			mail_address: "friend@example.com",
			status: "pending",
			invited_by: { user_id: inviter.user_id, name: "inviter", status: "member" },
		});
		const days = (new Date(inv.expire_date).getTime() - before) / (24 * 60 * 60 * 1000);
		expect(days).toBeGreaterThan(INVITE_EXPIRE_DAYS - 0.01);
		expect(days).toBeLessThan(INVITE_EXPIRE_DAYS + 0.01);
	});

	it("招待権限がなければ 403、メンバーでなければ 404", async () => {
		const { viewer, g } = await setup();
		expect((await api(viewer.email, "POST", `/api/groups/${g}/invites`, { mail_address: "a@b.c" })).status).toBe(403);
		const other = await registerUser();
		expect((await api(other.email, "POST", `/api/groups/${g}/invites`, { mail_address: "a@b.c" })).status).toBe(404);
	});

	it.each([[{}], [{ mail_address: "" }], [{ mail_address: "no-at" }], [{ mail_address: "a b@c.d" }], [{ mail_address: 1 }]])(
		"おかしなメールは 400：%j",
		async (body) => {
			const { host, g } = await setup();
			const res = await api(host.email, "POST", `/api/groups/${g}/invites`, body);
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error: "invalid_mail_address" });
		},
	);

	it("同じメールにまだ使える招待があれば 409。期限切れ・取り消し後なら作り直せる", async () => {
		const { host, g } = await setup();
		const mail = uniqueEmail();
		const first = await invite(host.email, g, mail);
		const dup = await api(host.email, "POST", `/api/groups/${g}/invites`, { mail_address: mail.toUpperCase() });
		expect(dup.status).toBe(409);
		expect(await dup.json()).toEqual({ error: "invite_exists" });

		await expire(first.invite_id);
		const second = await invite(host.email, g, mail);
		expect((await api(host.email, "DELETE", `/api/groups/${g}/invites/${second.invite_id}`)).status).toBe(204);
		await invite(host.email, g, mail);

		// 別のグループなら同じメールでも作れる
		const g2 = await createGroup(host.email);
		await invite(host.email, g2, mail);
	});
});

describe("招待の一覧", () => {
	it("招待権限が必要。新しい順で、状態（pending / expired / accepted）が付く", async () => {
		const { host, inviter, viewer, g } = await setup();
		const a = await invite(host.email, g, uniqueEmail());
		const b = await invite(inviter.email, g, uniqueEmail());
		await expire(a.invite_id);
		await env.DB.prepare("UPDATE invites SET is_accepted = 1 WHERE invite_id = ?").bind(b.invite_id).run();
		const c = await invite(host.email, g, uniqueEmail());

		expect((await api(viewer.email, "GET", `/api/groups/${g}/invites`)).status).toBe(403);
		const res = await api(inviter.email, "GET", `/api/groups/${g}/invites`);
		expect(res.status).toBe(200);
		const { invites } = await res.json<{ invites: Invite[] }>();
		expect(invites.map((i) => [i.invite_id, i.status])).toEqual([
			[c.invite_id, "pending"],
			[b.invite_id, "accepted"],
			[a.invite_id, "expired"],
		]);
	});

	it("招待した人が抜けたら「不明ユーザー」。他のグループの招待は出ない", async () => {
		const { host, inviter, g } = await setup();
		await invite(inviter.email, g, uniqueEmail());
		await api(inviter.email, "POST", `/api/groups/${g}/leave`);
		const g2 = await createGroup(host.email);
		await invite(host.email, g2, uniqueEmail());

		const { invites } = await (await api(host.email, "GET", `/api/groups/${g}/invites`)).json<{ invites: Invite[] }>();
		expect(invites).toHaveLength(1);
		expect(invites[0].invited_by).toEqual({ user_id: null, name: "不明ユーザー", status: "unknown" });
	});
});

describe("招待の取り消し", () => {
	it("招待権限があれば取り消せる（行が消える）。ないもの・他グループのものは 404、権限なしは 403", async () => {
		const { host, inviter, viewer, g } = await setup();
		const inv = await invite(host.email, g, uniqueEmail());
		expect((await api(viewer.email, "DELETE", `/api/groups/${g}/invites/${inv.invite_id}`)).status).toBe(403);

		const g2 = await createGroup(host.email);
		expect((await api(host.email, "DELETE", `/api/groups/${g2}/invites/${inv.invite_id}`)).status).toBe(404);

		// 他人が作った招待でも、招待権限があれば取り消せる
		expect((await api(inviter.email, "DELETE", `/api/groups/${g}/invites/${inv.invite_id}`)).status).toBe(204);
		const row = await env.DB.prepare("SELECT 1 FROM invites WHERE invite_id = ?").bind(inv.invite_id).first();
		expect(row).toBeNull();
		expect((await api(host.email, "DELETE", `/api/groups/${g}/invites/${inv.invite_id}`)).status).toBe(404);
	});

	it("参加済みの招待は取り消せない（409、記録として残す）", async () => {
		const { host, g } = await setup();
		const inv = await invite(host.email, g, uniqueEmail());
		await env.DB.prepare("UPDATE invites SET is_accepted = 1 WHERE invite_id = ?").bind(inv.invite_id).run();
		const res = await api(host.email, "DELETE", `/api/groups/${g}/invites/${inv.invite_id}`);
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "invite_already_accepted" });
	});
});
