import { createMiddleware } from "hono/factory";
import type { AppEnv, Membership, Permission, User } from "./types";

/**
 * ルートの前に置くチェック（ミドルウェア）をまとめたもの。
 *
 *   requireUser        … 表示名を登録済みか。未登録なら 403 not_registered
 *   requireMember      … URL の :groupId のメンバーか。違えば 403 forbidden
 *                        存在しないグループも同じ 403 forbidden にする（#21 仮決め）。
 *                        404 と 403 を分けると、他人のグループ ID が実在するかを
 *                        外から確かめられてしまうので、区別しない
 *   requirePermission  … そのグループで edit / delete / invite 権限があるか、ホスト限定か。
 *                        なければ 403 forbidden
 *
 * 順番は requireUser → requireMember → requirePermission / requireHost。
 */

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
	const user = await c.env.DB.prepare("SELECT * FROM users WHERE mail_address = ?")
		.bind(c.get("email"))
		.first<User>();
	if (!user) return c.json({ error: "not_registered" }, 403);
	c.set("user", user);
	await next();
});

type MemberRow = {
	group_id: string;
	user_id: string;
	host_user_id: string;
	can_edit: number;
	can_delete: number;
	can_invite: number;
};

// DB から自分の所属を引く。メンバーでなければ null
export async function findMembership(
	db: D1Database,
	groupId: string,
	userId: string,
): Promise<Membership | null> {
	const row = await db
		.prepare(
			`SELECT m.group_id, m.user_id, g.host_user_id, m.can_edit, m.can_delete, m.can_invite
			   FROM members m JOIN groups g ON g.group_id = m.group_id
			  WHERE m.group_id = ? AND m.user_id = ?`,
		)
		.bind(groupId, userId)
		.first<MemberRow>();
	if (!row) return null;
	const isHost = row.host_user_id === row.user_id;
	return {
		group_id: row.group_id,
		user_id: row.user_id,
		is_host: isHost,
		// ホストは全権限（members の値に関係なく）
		can_edit: isHost || row.can_edit === 1,
		can_delete: isHost || row.can_delete === 1,
		can_invite: isHost || row.can_invite === 1,
	};
}

// 権限があるか（純粋な関数。ミドルウェアの中身とテストで使う）
export function hasPermission(m: Membership, perm: Permission): boolean {
	switch (perm) {
		case "edit":
			return m.can_edit;
		case "delete":
			return m.can_delete;
		case "invite":
			return m.can_invite;
	}
}

export const requireMember = createMiddleware<AppEnv>(async (c, next) => {
	const groupId = c.req.param("groupId");
	if (!groupId) return c.json({ error: "forbidden" }, 403);
	const m = await findMembership(c.env.DB, groupId, c.get("user").user_id);
	if (!m) return c.json({ error: "forbidden" }, 403);
	c.set("member", m);
	await next();
});

export const requirePermission = (perm: Permission) =>
	createMiddleware<AppEnv>(async (c, next) => {
		if (!hasPermission(c.get("member"), perm)) return c.json({ error: "forbidden" }, 403);
		await next();
	});

export const requireHost = createMiddleware<AppEnv>(async (c, next) => {
	if (!c.get("member").is_host) return c.json({ error: "forbidden" }, 403);
	await next();
});
