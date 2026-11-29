import { Hono } from "hono";
import { requirePermission } from "../guards";
import type { AppEnv } from "../types";
import { isUniqueViolation, parseText, readJson } from "../validate";

/**
 * /api/groups/:groupId/tags — グループごとのタグ
 * （groups.ts の requireUser / requireMember を通ったあとに来る）
 *
 * ユースケース：
 *   - （タグの一覧を見る）             → GET    /tags（メンバー）
 *   - ユーザが新しいタグを作る         → POST   /tags（編集権限。「タグの作成は編集権限に含む」）
 *   - ユーザがタグを編集する           → PATCH  /tags/:tagId（編集権限）
 *   - ユーザがタグを削除する           → DELETE /tags/:tagId（削除権限。pin_tags は CASCADE）
 */
export const tags = new Hono<AppEnv>();

const TAG_NAME_MAX = 20;

type Tag = { tag_id: string; tag_name: string; create_date: string };

// タグ名は NFKC で正規化してから trim・文字数チェックする（決定事項：作成・名前変更の両方）。
// 全角英数→半角、半角カナ→全角がそろうので、「ＡＢＣ」と「ABC」は同じ名前として UNIQUE にぶつかる。
// 英字の大文字小文字は区別したまま。保存するのも正規化したあとの名前（比較用の列は持たない）
function normalizeTagName(v: unknown): string | null {
	if (typeof v !== "string") return null;
	return parseText(v.normalize("NFKC"), TAG_NAME_MAX);
}

const parseTagName = (body: Record<string, unknown> | null) => normalizeTagName(body?.tag_name);

function findTag(db: D1Database, groupId: string, tagId: string) {
	return db
		.prepare("SELECT tag_id, tag_name, create_date FROM tags WHERE group_id = ? AND tag_id = ?")
		.bind(groupId, tagId)
		.first<Tag>();
}

tags.get("/", async (c) => {
	const { results } = await c.env.DB.prepare(
		"SELECT tag_id, tag_name, create_date FROM tags WHERE group_id = ? ORDER BY create_date, tag_name",
	)
		.bind(c.req.param("groupId"))
		.all<Tag>();
	return c.json({ tags: results });
});

// 同じグループに同名タグがあれば 409（正規化した名前で UNIQUE (group_id, tag_name) に任せる）
tags.post("/", requirePermission("edit"), async (c) => {
	const name = parseTagName(await readJson(c.req));
	if (!name) return c.json({ error: "invalid_tag_name", max: TAG_NAME_MAX }, 400);

	const groupId = c.req.param("groupId")!;
	const tagId = crypto.randomUUID();
	try {
		await c.env.DB.prepare("INSERT INTO tags (tag_id, group_id, tag_name) VALUES (?, ?, ?)").bind(tagId, groupId, name).run();
	} catch (err) {
		if (isUniqueViolation(err)) return c.json({ error: "tag_name_taken" }, 409);
		throw err;
	}
	return c.json(await findTag(c.env.DB, groupId, tagId), 201);
});

tags.patch("/:tagId", requirePermission("edit"), async (c) => {
	const name = parseTagName(await readJson(c.req));
	if (!name) return c.json({ error: "invalid_tag_name", max: TAG_NAME_MAX }, 400);

	const groupId = c.req.param("groupId")!;
	const tagId = c.req.param("tagId");
	let changes: number;
	try {
		const result = await c.env.DB.prepare("UPDATE tags SET tag_name = ? WHERE group_id = ? AND tag_id = ?")
			.bind(name, groupId, tagId)
			.run();
		changes = result.meta.changes;
	} catch (err) {
		if (isUniqueViolation(err)) return c.json({ error: "tag_name_taken" }, 409);
		throw err;
	}
	if (changes === 0) return c.json({ error: "tag_not_found" }, 404);
	return c.json(await findTag(c.env.DB, groupId, tagId));
});

// 削除するとピンからも外れる（pin_tags は CASCADE）。ピン自体は残る
tags.delete("/:tagId", requirePermission("delete"), async (c) => {
	const result = await c.env.DB.prepare("DELETE FROM tags WHERE group_id = ? AND tag_id = ?")
		.bind(c.req.param("groupId"), c.req.param("tagId"))
		.run();
	if (result.meta.changes === 0) return c.json({ error: "tag_not_found" }, 404);
	return c.body(null, 204);
});
