import { Hono } from "hono";
import { requireHost, requireMember, requirePermission, requireUser } from "../guards";
import { dissolveStatements } from "../leave";
import { TAG_TEMPLATE } from "../tag-template";
import type { AppEnv } from "../types";
import { parseText, readJson } from "../validate";
import { invites } from "./invites";
import { members } from "./members";
import { cover, photos } from "./photos";
import { pins } from "./pins";
import { tags } from "./tags";
import { thumbnails } from "./thumbnails";

/**
 * /api/groups — グループ
 *
 * ユースケース：
 *   - ユーザがグループを作る（作った人がホスト）   → POST   /api/groups
 *   - ユーザがグループを切り替える（自分の所属一覧） → GET    /api/groups
 *   - （グループを開く）                              → GET    /api/groups/:groupId
 *   - ユーザがグループの名前を変える                  → PATCH  /api/groups/:groupId（編集権限）
 *   - ホストがグループを削除する（解散）              → DELETE /api/groups/:groupId（ホストのみ）
 *   - メンバー関係は ./members.ts
 */
export const groups = new Hono<AppEnv>();

const GROUP_NAME_MAX = 50;

type GroupRow = {
	group_id: string;
	group_name: string;
	host_user_id: string;
	create_date: string;
	can_edit: number;
	can_delete: number;
	can_invite: number;
};

// 返す形。me は「このグループでの自分」（権限は実効値。ホストなら全部 true）
function toResponse(g: GroupRow, userId: string) {
	const isHost = g.host_user_id === userId;
	return {
		group_id: g.group_id,
		group_name: g.group_name,
		host_user_id: g.host_user_id,
		create_date: g.create_date,
		me: {
			is_host: isHost,
			can_edit: isHost || g.can_edit === 1,
			can_delete: isHost || g.can_delete === 1,
			can_invite: isHost || g.can_invite === 1,
		},
	};
}

const SELECT_GROUP = `
	SELECT g.group_id, g.group_name, g.host_user_id, g.create_date, m.can_edit, m.can_delete, m.can_invite
	  FROM members m JOIN groups g ON g.group_id = m.group_id`;

function findGroup(db: D1Database, groupId: string, userId: string) {
	return db
		.prepare(`${SELECT_GROUP} WHERE m.group_id = ? AND m.user_id = ?`)
		.bind(groupId, userId)
		.first<GroupRow>();
}

const parseGroupName = (body: Record<string, unknown> | null) => parseText(body?.group_name, GROUP_NAME_MAX);

groups.use("*", requireUser);

// 自分が入っているグループの一覧（入った順）
groups.get("/", async (c) => {
	const userId = c.get("user").user_id;
	const { results } = await c.env.DB.prepare(`${SELECT_GROUP} WHERE m.user_id = ? ORDER BY m.join_date, g.group_id`)
		.bind(userId)
		.all<GroupRow>();
	return c.json({ groups: results.map((g) => toResponse(g, userId)) });
});

// 作成：groups + 自分の members 行 + タグのテンプレを 1 トランザクションで入れる
groups.post("/", async (c) => {
	const name = parseGroupName(await readJson(c.req));
	if (!name) return c.json({ error: "invalid_group_name", max: GROUP_NAME_MAX }, 400);

	const db = c.env.DB;
	const userId = c.get("user").user_id;
	const groupId = crypto.randomUUID();
	await db.batch([
		db.prepare("INSERT INTO groups (group_id, group_name, host_user_id) VALUES (?, ?, ?)").bind(groupId, name, userId),
		// ホストは members の値に関係なく全権限だが、行の中身もそろえておく
		db
			.prepare("INSERT INTO members (group_id, user_id, can_edit, can_delete, can_invite) VALUES (?, ?, 1, 1, 1)")
			.bind(groupId, userId),
		...TAG_TEMPLATE.map((tagName) =>
			db.prepare("INSERT INTO tags (tag_id, group_id, tag_name) VALUES (?, ?, ?)").bind(crypto.randomUUID(), groupId, tagName),
		),
	]);

	const group = await findGroup(db, groupId, userId);
	return c.json(toResponse(group!, userId), 201);
});

// ここから下は URL の :groupId のメンバーだけ（違えば 403 forbidden。存在しないグループも同じ）
// Hono の "/:groupId/*" は "/:groupId" 自体にもマッチするので 1 行でいい
groups.use("/:groupId/*", requireMember);

groups.get("/:groupId", async (c) => {
	const userId = c.get("user").user_id;
	const group = await findGroup(c.env.DB, c.req.param("groupId"), userId);
	return c.json(toResponse(group!, userId));
});

// 名前変更（編集権限）
groups.patch("/:groupId", requirePermission("edit"), async (c) => {
	const name = parseGroupName(await readJson(c.req));
	if (!name) return c.json({ error: "invalid_group_name", max: GROUP_NAME_MAX }, 400);

	const groupId = c.req.param("groupId");
	await c.env.DB.prepare("UPDATE groups SET group_name = ? WHERE group_id = ?").bind(name, groupId).run();

	const userId = c.get("user").user_id;
	const group = await findGroup(c.env.DB, groupId, userId);
	return c.json(toResponse(group!, userId));
});

// 解散（ホストのみ）。pins / tags / members / pin_tags / invites は CASCADE で消える
// R2 のサムネは dissolved_groups に記録して、定期処理で消す（src/cleanup.ts）
groups.delete("/:groupId", requireHost, async (c) => {
	await c.env.DB.batch(dissolveStatements(c.env.DB, c.req.param("groupId")));
	return c.body(null, 204);
});

// メンバー一覧・脱退・除外・権限編集（requireMember の内側）
groups.route("/:groupId", members);
groups.route("/:groupId/tags", tags);
groups.route("/:groupId/pins/:pinId/thumbnail", thumbnails);
groups.route("/:groupId/pins/:pinId/photos", photos);
groups.route("/:groupId/pins/:pinId/cover", cover);
groups.route("/:groupId/pins", pins);
groups.route("/:groupId/invites", invites);
