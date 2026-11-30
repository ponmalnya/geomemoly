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

	it("招待権限がなければ 403、メンバーでなければ 403", async () => {
		const { viewer, g } = await setup();
		expect((await api(viewer.email, "POST", `/api/groups/${g}/invites`, { mail_address: "a@b.c" })).status).toBe(403);
		const other = await registerUser();
		expect((await api(other.email, "POST", `/api/groups/${g}/invites`, { mail_address: "a@b.c" })).status).toBe(403);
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

describe("メンバー宛ての招待（#34）", () => {
	it("招待権限のある人が自分宛ての招待を作ろうとしても 409 already_member。外されたあと戻る手段は残らない", async () => {
		const host = await registerUser("host");
		const x = await registerUser("x");
		const g = await createGroup(host.email);
		await addMember(g, x.user_id, { can_invite: true });

		const inv = await api(x.email, "POST", `/api/groups/${g}/invites`, { mail_address: x.email });
		expect(inv.status).toBe(409);
		expect(await inv.json()).toEqual({ error: "already_member" });

		expect((await api(host.email, "DELETE", `/api/groups/${g}/members/${x.user_id}`)).status).toBe(204);
		expect((await api(x.email, "GET", "/api/invites")).status).toBe(200);
		expect((await (await api(x.email, "GET", "/api/invites")).json<{ invites: unknown[] }>()).invites).toEqual([]);
		expect((await api(x.email, "GET", `/api/groups/${g}`)).status).toBe(403);
	});

	it("ほかのメンバー宛て（大文字で書いても）も 409。招待の行はできない", async () => {
		const { host, viewer, g } = await setup();
		const res = await api(host.email, "POST", `/api/groups/${g}/invites`, { mail_address: viewer.email.toUpperCase() });
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "already_member" });
		const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM invites WHERE group_id = ?").bind(g).first<{ n: number }>();
		expect(row!.n).toBe(0);
	});

	it("他のグループのメンバーなら招待できる / 抜けたあとなら招待できる", async () => {
		const { host, viewer, g } = await setup();
		const g2 = await createGroup(host.email, "g2");
		await invite(host.email, g2, viewer.email);
		await api(viewer.email, "POST", `/api/groups/${g}/leave`);
		await invite(host.email, g, viewer.email);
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

describe("自分宛ての招待・参加", () => {
	type MyInvite = { invite_id: string; group_id: string; group_name: string; invited_by: { name: string } };
	const myList = async (email: string) => {
		const res = await api(email, "GET", "/api/invites");
		expect(res.status).toBe(200);
		return (await res.json<{ invites: MyInvite[] }>()).invites;
	};

	it("自分宛てのまだ使える招待だけ見える（他人宛て・期限切れ・参加済み・取り消し済みは出ない）", async () => {
		const { host, g } = await setup();
		const guest = await registerUser("guest");
		const ok = await invite(host.email, g, guest.email.toUpperCase()); // 大文字で招待しても一致する
		const g2 = await createGroup(host.email, "g2");
		const expired = await invite(host.email, g2, guest.email);
		await expire(expired.invite_id);
		const g3 = await createGroup(host.email, "g3");
		const cancelled = await invite(host.email, g3, guest.email);
		await api(host.email, "DELETE", `/api/groups/${g3}/invites/${cancelled.invite_id}`);
		await invite(host.email, g3, uniqueEmail()); // 他人宛て

		const list = await myList(guest.email);
		expect(list.map((i) => i.invite_id)).toEqual([ok.invite_id]);
		expect(list[0]).toMatchObject({ group_id: g, group_name: "g", invited_by: { name: "host" } });
	});

	it("表示名が未登録なら 403 not_registered", async () => {
		const res = await api(uniqueEmail(), "GET", "/api/invites");
		expect(res.status).toBe(403);
	});

	it("参加すると members 行ができて権限は全部なし。招待の行は参加済みで残る", async () => {
		const { host, g } = await setup();
		const guest = await registerUser("guest");
		const inv = await invite(host.email, g, guest.email);

		expect((await api(guest.email, "GET", `/api/groups/${g}`)).status).toBe(403);
		const res = await api(guest.email, "POST", `/api/invites/${inv.invite_id}/accept`);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ group_id: g, group_name: "g" });

		const group = await (await api(guest.email, "GET", `/api/groups/${g}`)).json<{ me: unknown }>();
		expect(group.me).toEqual({ is_host: false, can_edit: false, can_delete: false, can_invite: false });

		const { invites } = await (await api(host.email, "GET", `/api/groups/${g}/invites`)).json<{ invites: Invite[] }>();
		expect(invites.find((i) => i.invite_id === inv.invite_id)?.status).toBe("accepted");
		expect(await myList(guest.email)).toEqual([]);

		// 2 回目は 409
		const again = await api(guest.email, "POST", `/api/invites/${inv.invite_id}/accept`);
		expect(again.status).toBe(409);
		expect(await again.json()).toEqual({ error: "invite_already_accepted" });
	});

	it("期限切れは 410、他人宛て・ないものは 404", async () => {
		const { host, g } = await setup();
		const guest = await registerUser("guest");
		const other = await registerUser("other");
		const inv = await invite(host.email, g, guest.email);

		expect((await api(other.email, "POST", `/api/invites/${inv.invite_id}/accept`)).status).toBe(404);
		expect((await api(guest.email, "POST", `/api/invites/${crypto.randomUUID()}/accept`)).status).toBe(404);

		await expire(inv.invite_id);
		const res = await api(guest.email, "POST", `/api/invites/${inv.invite_id}/accept`);
		expect(res.status).toBe(410);
		expect(await res.json()).toEqual({ error: "invite_expired" });
		expect((await api(guest.email, "GET", `/api/groups/${g}`)).status).toBe(403);
	});

	it("すでにメンバーなら 409 already_member で、招待は未参加のまま", async () => {
		const { host, viewer, g } = await setup();
		// メンバー宛ての招待は API では作れない（#34）ので、DB に直接入れる（#34 より前に作られた招待・同時に参加された場合の代わり）
		const inv = { invite_id: crypto.randomUUID() };
		await env.DB.prepare(
			"INSERT INTO invites (invite_id, group_id, mail_address, invited_by, expire_date) VALUES (?, ?, ?, ?, '2999-01-01T00:00:00.000Z')",
		)
			.bind(inv.invite_id, g, viewer.email, host.user_id)
			.run();
		expect(await myList(viewer.email)).toEqual([]); // メンバーのグループの招待は一覧に出ない
		const res = await api(viewer.email, "POST", `/api/invites/${inv.invite_id}/accept`);
		expect(res.status).toBe(409);
		expect(await res.json()).toEqual({ error: "already_member" });
		const row = await env.DB.prepare("SELECT is_accepted FROM invites WHERE invite_id = ?").bind(inv.invite_id).first();
		expect(row).toEqual({ is_accepted: 0 });
	});

	it("抜けた人も、新しい招待でまた参加できる（入室順は新しくなる）", async () => {
		const { host, viewer, g } = await setup();
		await api(viewer.email, "POST", `/api/groups/${g}/leave`);
		const inv = await invite(host.email, g, viewer.email);
		expect((await api(viewer.email, "POST", `/api/invites/${inv.invite_id}/accept`)).status).toBe(200);
		const { members } = await (await api(host.email, "GET", `/api/groups/${g}/members`)).json<{ members: { user_id: string }[] }>();
		expect(members.at(-1)?.user_id).toBe(viewer.user_id);
	});
});
