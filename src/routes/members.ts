import { Hono } from "hono";
import { requireHost } from "../guards";
import type { AppEnv } from "../types";
import { readJson } from "../validate";

/**
 * /api/groups/:groupId/members ほか — グループのメンバー
 * （groups.ts の requireUser / requireMember を通ったあとに来る）
 *
 * ユースケース：
 *   - ユーザがメンバー一覧を見る               → GET    /members
 *   - ユーザがグループを抜ける                 → POST   /leave
 *       ホストが抜けたら join_date 順で次の人に引き継ぐ。最後の 1 人なら解散
 *   - ホストがメンバーをグループから外す       → DELETE /members/:userId（ホストのみ）
 *   - ホストがメンバーの権限を編集する         → PATCH  /members/:userId（ホストのみ）
 */
export const members = new Hono<AppEnv>();

type MemberRow = {
	user_id: string;
	name: string;
	host_user_id: string;
	can_edit: number;
	can_delete: number;
	can_invite: number;
	join_date: string;
};

// 権限は実効値（ホストなら全部 true）
const toResponse = (m: MemberRow) => {
	const isHost = m.host_user_id === m.user_id;
	return {
		user_id: m.user_id,
		name: m.name,
		is_host: isHost,
		can_edit: isHost || m.can_edit === 1,
		can_delete: isHost || m.can_delete === 1,
		can_invite: isHost || m.can_invite === 1,
		join_date: m.join_date,
	};
};

const SELECT_MEMBER = `
	SELECT m.user_id, u.name, g.host_user_id, m.can_edit, m.can_delete, m.can_invite, m.join_date
	  FROM members m
	  JOIN users u ON u.user_id = m.user_id
	  JOIN groups g ON g.group_id = m.group_id`;

members.get("/members", async (c) => {
	const { results } = await c.env.DB.prepare(`${SELECT_MEMBER} WHERE m.group_id = ? ORDER BY m.join_date, m.user_id`)
		.bind(c.req.param("groupId"))
		.all<MemberRow>();
	return c.json({ members: results.map(toResponse) });
});

// 脱退。ホスト引き継ぎ・解散まで 1 トランザクション（batch）でやる。
// 「次のホスト」は SQL の中で選ぶ（JS で選んでから UPDATE すると、その間に相手が抜けたときにずれるため）
members.post("/leave", async (c) => {
	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	const userId = c.get("user").user_id;

	const nextHost = `
		SELECT user_id FROM members WHERE group_id = ?1 AND user_id <> ?2
		 ORDER BY join_date, user_id LIMIT 1`;
	await db.batch([
		// 1. 自分がホストで、ほかに誰かいれば、入った順で次の人をホストにする
		db
			.prepare(
				`UPDATE groups SET host_user_id = (${nextHost})
				  WHERE group_id = ?1 AND host_user_id = ?2 AND EXISTS (${nextHost})`,
			)
			.bind(groupId, userId),
		// 2. 自分の members 行を消す
		db.prepare("DELETE FROM members WHERE group_id = ?1 AND user_id = ?2").bind(groupId, userId),
		// 3. 誰もいなくなったら解散（CASCADE で pins / tags なども消える）
		// TODO: R2 のサムネ削除は別 issue
		db
			.prepare("DELETE FROM groups WHERE group_id = ?1 AND NOT EXISTS (SELECT 1 FROM members WHERE group_id = ?1)")
			.bind(groupId),
	]);

	const g = await db.prepare("SELECT host_user_id FROM groups WHERE group_id = ?").bind(groupId).first<{ host_user_id: string }>();
	return c.json({ dissolved: g === null, host_user_id: g?.host_user_id ?? null });
});

// メンバーを外す（ホストのみ）。自分を外すのは /leave を使う
members.delete("/members/:userId", requireHost, async (c) => {
	const target = c.req.param("userId");
	if (target === c.get("user").user_id) return c.json({ error: "cannot_remove_self" }, 400);

	const result = await c.env.DB.prepare("DELETE FROM members WHERE group_id = ? AND user_id = ?")
		.bind(c.req.param("groupId"), target)
		.run();
	if (result.meta.changes === 0) return c.json({ error: "member_not_found" }, 404);
	return c.body(null, 204);
});

const PERMISSION_KEYS = ["can_edit", "can_delete", "can_invite"] as const;

// 権限の編集（ホストのみ）。送った項目だけ変える。ホスト自身の権限は変えられない（常に全権限）
members.patch("/members/:userId", requireHost, async (c) => {
	const body = await readJson(c.req);
	const changes: [string, number][] = [];
	for (const key of PERMISSION_KEYS) {
		const v = body?.[key];
		if (v === undefined) continue;
		if (typeof v !== "boolean") return c.json({ error: "invalid_permissions" }, 400);
		changes.push([key, v ? 1 : 0]);
	}
	if (changes.length === 0) return c.json({ error: "invalid_permissions" }, 400);

	const groupId = c.req.param("groupId")!;
	const target = c.req.param("userId");
	if (target === c.get("member").user_id) return c.json({ error: "cannot_change_host" }, 400);

	// 列名は PERMISSION_KEYS から来たものだけなので、SQL に埋め込んでも安全
	const set = changes.map(([k]) => `${k} = ?`).join(", ");
	const result = await c.env.DB.prepare(`UPDATE members SET ${set} WHERE group_id = ? AND user_id = ?`)
		.bind(...changes.map(([, v]) => v), groupId, target)
		.run();
	if (result.meta.changes === 0) return c.json({ error: "member_not_found" }, 404);

	const row = await c.env.DB.prepare(`${SELECT_MEMBER} WHERE m.group_id = ? AND m.user_id = ?`)
		.bind(groupId, target)
		.first<MemberRow>();
	return c.json(toResponse(row!));
});
