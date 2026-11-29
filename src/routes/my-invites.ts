import { Hono } from "hono";
import { requireUser } from "../guards";
import type { AppEnv } from "../types";
import { userLabel } from "../user-label";
import { isUniqueViolation } from "../validate";

/**
 * /api/invites — 自分宛ての招待（招待された側）
 *
 * ユースケース：
 *   - 招待された人は、メールアドレス宛の招待があればグループに参加する
 *       GET  /api/invites                    … 自分宛てのまだ使える招待の一覧
 *       POST /api/invites/:inviteId/accept   … 参加する（受諾ボタンを押す形。ログインしただけでは参加しない）
 *
 * 「自分宛て」はログイン中のメール（users.mail_address。auth.ts で小文字にしてある）と
 * invites.mail_address が一致するもの。表示名の登録（POST /api/me）が済んでいないと使えない。
 * 参加すると members 行ができて権限は全部 0（閲覧のみ）。invites の行は is_accepted = 1 にして残す。
 */
export const myInvites = new Hono<AppEnv>();

myInvites.use("*", requireUser);

type MyInviteRow = {
	invite_id: string;
	group_id: string;
	group_name: string;
	expire_date: string;
	create_date: string;
	invited_by: string;
	inviter_name: string;
	inviter_is_deleted_user: number;
	inviter_is_member: number;
};

// まだ使える（未参加・期限内）で、すでにメンバーになっているグループのものは除く
myInvites.get("/", async (c) => {
	const user = c.get("user");
	const { results } = await c.env.DB.prepare(
		`SELECT i.invite_id, i.group_id, g.group_name, i.expire_date, i.create_date,
		        i.invited_by, u.name AS inviter_name, u.is_deleted_user AS inviter_is_deleted_user,
		        EXISTS (SELECT 1 FROM members m WHERE m.group_id = i.group_id AND m.user_id = i.invited_by) AS inviter_is_member
		   FROM invites i
		   JOIN groups g ON g.group_id = i.group_id
		   JOIN users u ON u.user_id = i.invited_by
		  WHERE i.mail_address = ?1 AND i.is_accepted = 0 AND i.expire_date > ?2
		    AND NOT EXISTS (SELECT 1 FROM members m WHERE m.group_id = i.group_id AND m.user_id = ?3)
		  ORDER BY i.create_date DESC, i.invite_id`,
	)
		.bind(user.mail_address, new Date().toISOString(), user.user_id)
		.all<MyInviteRow>();
	return c.json({
		invites: results.map((r) => ({
			invite_id: r.invite_id,
			group_id: r.group_id,
			group_name: r.group_name,
			expire_date: r.expire_date,
			create_date: r.create_date,
			invited_by: userLabel(r.invited_by, r.inviter_name, r.inviter_is_deleted_user, r.inviter_is_member),
		})),
	});
});

myInvites.post("/:inviteId/accept", async (c) => {
	const db = c.env.DB;
	const user = c.get("user");
	const inviteId = c.req.param("inviteId");
	const now = new Date().toISOString();

	// 先に状態を見て、分かりやすいエラーを返す。他人宛ての招待は「ない」扱い（404）
	const inv = await db
		.prepare(
			`SELECT i.group_id, i.is_accepted, i.expire_date,
			        EXISTS (SELECT 1 FROM members m WHERE m.group_id = i.group_id AND m.user_id = ?3) AS is_member
			   FROM invites i WHERE i.invite_id = ?1 AND i.mail_address = ?2`,
		)
		.bind(inviteId, user.mail_address, user.user_id)
		.first<{ group_id: string; is_accepted: number; expire_date: string; is_member: number }>();
	if (!inv) return c.json({ error: "invite_not_found" }, 404);
	if (inv.is_accepted === 1) return c.json({ error: "invite_already_accepted" }, 409);
	if (inv.expire_date <= now) return c.json({ error: "invite_expired" }, 410);
	if (inv.is_member === 1) return c.json({ error: "already_member" }, 409);

	// members 行を作る + 招待を参加済みにする、を 1 トランザクションで。
	// どちらの文も「まだ使える招待か」を WHERE で見直すので、上の SELECT のあとで取り消されても参加しない
	let inserted: number;
	try {
		const [ins] = await db.batch([
			db
				.prepare(
					`INSERT INTO members (group_id, user_id)
					 SELECT group_id, ?2 FROM invites
					  WHERE invite_id = ?1 AND mail_address = ?3 AND is_accepted = 0 AND expire_date > ?4`,
				)
				.bind(inviteId, user.user_id, user.mail_address, now),
			db
				.prepare(
					`UPDATE invites SET is_accepted = 1
					  WHERE invite_id = ?1 AND is_accepted = 0
					    AND EXISTS (SELECT 1 FROM members m WHERE m.group_id = invites.group_id AND m.user_id = ?2)`,
				)
				.bind(inviteId, user.user_id),
		]);
		inserted = ins.meta.changes;
	} catch (err) {
		// 同じグループの別の招待で、同時に参加された（members の主キーがぶつかる）
		if (isUniqueViolation(err)) return c.json({ error: "already_member" }, 409);
		throw err;
	}
	if (inserted === 0) return c.json({ error: "invite_not_found" }, 404);

	const g = await db
		.prepare("SELECT group_id, group_name FROM groups WHERE group_id = ?")
		.bind(inv.group_id)
		.first<{ group_id: string; group_name: string }>();
	return c.json(g);
});
