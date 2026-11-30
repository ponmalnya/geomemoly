import { Hono } from "hono";
import { isMemberByMail, requirePermission } from "../guards";
import { type AppEnv, INVITE_EXPIRE_DAYS } from "../types";
import { userLabel } from "../user-label";
import { readJson } from "../validate";

/**
 * /api/groups/:groupId/invites — グループの招待（招待する側）
 * （groups.ts の requireUser / requireMember を通ったあとに来る）
 *
 * ユースケース：
 *   - ユーザが別のユーザを招待する（招待権限）  → POST   /invites
 *       メールアドレス宛て。有効期限は INVITE_EXPIRE_DAYS 日。メールは送らない
 *       （Access への追加は手動でアプリの外でやる）
 *   - （招待の一覧を見る）                       → GET    /invites（招待権限）
 *   - （招待を取り消す）                         → DELETE /invites/:inviteId（招待権限。参加済みは消せない）
 *
 * 招待された側（自分宛ての招待を見る・参加する）は ./my-invites.ts
 */
export const invites = new Hono<AppEnv>();

const MAIL_MAX = 254;

// メールアドレス。前後の空白を落として小文字にそろえる（auth.ts がログイン時のメールを小文字にしているため）。
// 形式チェックは「@ の前後に空白以外の文字がある」程度にとどめる（届くかどうかは Access 側の話）
export function parseMailAddress(v: unknown): string | null {
	if (typeof v !== "string") return null;
	const m = v.trim().toLowerCase();
	if (m.length === 0 || m.length > MAIL_MAX || !/^[^\s@]+@[^\s@]+$/.test(m)) return null;
	return m;
}

export const inviteExpireDate = (now: Date) =>
	new Date(now.getTime() + INVITE_EXPIRE_DAYS * 24 * 60 * 60 * 1000).toISOString();

type InviteRow = {
	invite_id: string;
	mail_address: string;
	expire_date: string;
	is_accepted: number;
	create_date: string;
	invited_by: string;
	inviter_name: string;
	inviter_is_deleted_user: number;
	inviter_is_member: number;
};

// 状態：accepted（参加済み）/ expired（期限切れ・未参加）/ pending（まだ使える）
const statusOf = (r: { is_accepted: number; expire_date: string }, now: string) =>
	r.is_accepted === 1 ? "accepted" : r.expire_date <= now ? "expired" : "pending";

const SELECT_INVITE = `
	SELECT i.invite_id, i.mail_address, i.expire_date, i.is_accepted, i.create_date,
	       i.invited_by, u.name AS inviter_name, u.is_deleted_user AS inviter_is_deleted_user,
	       EXISTS (SELECT 1 FROM members m WHERE m.group_id = i.group_id AND m.user_id = i.invited_by) AS inviter_is_member
	  FROM invites i JOIN users u ON u.user_id = i.invited_by`;

const toResponse = (r: InviteRow, now: string) => ({
	invite_id: r.invite_id,
	mail_address: r.mail_address,
	status: statusOf(r, now),
	expire_date: r.expire_date,
	create_date: r.create_date,
	invited_by: userLabel(r.invited_by, r.inviter_name, r.inviter_is_deleted_user, r.inviter_is_member),
});

invites.use("*", requirePermission("invite"));

// 一覧（新しい順）。参加済み・期限切れも含めて全部返す（状態は status で見分ける）
invites.get("/", async (c) => {
	const now = new Date().toISOString();
	const { results } = await c.env.DB.prepare(`${SELECT_INVITE} WHERE i.group_id = ? ORDER BY i.create_date DESC, i.invite_id`)
		.bind(c.req.param("groupId"))
		.all<InviteRow>();
	return c.json({ invites: results.map((r) => toResponse(r, now)) });
});

// 作成。同じグループ・同じメールにまだ使える招待があれば 409 invite_exists（取り消してから作り直す）。
// 今のメンバーのメール宛ても 409 already_member（自分宛ての招待を作っておいて、外されても戻れる、を防ぐ。#34）
invites.post("/", async (c) => {
	const body = await readJson(c.req);
	const mail = parseMailAddress(body?.mail_address);
	if (!mail) return c.json({ error: "invalid_mail_address" }, 400);

	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	if (await isMemberByMail(db, groupId, mail)) return c.json({ error: "already_member" }, 409);
	const now = new Date();
	const nowIso = now.toISOString();
	const inviteId = crypto.randomUUID();

	// 「まだ使える招待がなければ入れる」を 1 文でやる（SELECT してから INSERT だと間に割り込まれる）
	const result = await db
		.prepare(
			`INSERT INTO invites (invite_id, group_id, mail_address, invited_by, expire_date, create_date)
			 SELECT ?1, ?2, ?3, ?4, ?5, ?6
			  WHERE NOT EXISTS (SELECT 1 FROM invites
			                     WHERE group_id = ?2 AND mail_address = ?3 AND is_accepted = 0 AND expire_date > ?6)`,
		)
		.bind(inviteId, groupId, mail, c.get("user").user_id, inviteExpireDate(now), nowIso)
		.run();
	if (result.meta.changes === 0) return c.json({ error: "invite_exists" }, 409);

	const row = await db.prepare(`${SELECT_INVITE} WHERE i.invite_id = ?`).bind(inviteId).first<InviteRow>();
	return c.json(toResponse(row!, nowIso), 201);
});

// 取り消し。行ごと消す。参加済みの招待は記録として残すので消せない（409）
invites.delete("/:inviteId", async (c) => {
	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	const inviteId = c.req.param("inviteId");
	const result = await db
		.prepare("DELETE FROM invites WHERE group_id = ? AND invite_id = ? AND is_accepted = 0")
		.bind(groupId, inviteId)
		.run();
	if (result.meta.changes > 0) return c.body(null, 204);

	const exists = await db.prepare("SELECT 1 FROM invites WHERE group_id = ? AND invite_id = ?").bind(groupId, inviteId).first();
	if (exists) return c.json({ error: "invite_already_accepted" }, 409);
	return c.json({ error: "invite_not_found" }, 404);
});
