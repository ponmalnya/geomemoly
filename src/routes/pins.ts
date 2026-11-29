import { Hono } from "hono";
import { requirePermission } from "../guards";
import { likePattern, type PinFields, parsePinFields, parseTagIds, SEARCH_MAX } from "../pin-input";
import { type AppEnv, DELETED_USER_NAME, PIN_RESTORE_DAYS, UNKNOWN_USER_NAME } from "../types";
import { readJson } from "../validate";

/**
 * /api/groups/:groupId/pins — ピン（1 ピン = 1 グループ）
 * （groups.ts の requireUser / requireMember を通ったあとに来る）
 *
 * ユースケース：
 *   - ユーザが地図上でピンの一覧を見る / タグで絞り込む / 登録した場所を探す
 *                                        → GET  /pins?tag=...&q=...（メンバー）
 *   - ユーザがピンを立てる              → POST /pins（編集権限）
 *   - ユーザがピンの詳細を見る          → GET  /pins/:pinId（メンバー）
 *   - ユーザがピンを編集する            → PATCH /pins/:pinId（編集権限。他人のピンも可）
 *   - （ピンのタグを付け替える）        → PUT   /pins/:pinId/tags（編集権限）
 *   - ユーザがピンを削除する（論理削除）→ DELETE /pins/:pinId（削除権限）
 *   - ユーザが削除したピンを戻す        → GET  /pins/deleted、POST /pins/:pinId/restore（削除権限）
 *       PIN_RESTORE_DAYS 日以内のものだけ
 *
 * サムネ（thumbnail_key / R2）は別 issue なのでここでは扱わない。
 */
export const pins = new Hono<AppEnv>();

type PinRow = {
	pin_id: string;
	title: string;
	latitude: number;
	longitude: number;
	visit_date: string | null;
	create_date: string;
};
type PinDetailRow = PinRow & {
	description: string | null;
	user_id: string;
	user_name: string;
	is_deleted_user: number;
	is_member: number;
	update_date: string | null;
	// 最終更新者。未更新なら updated_by 以下が全部 NULL（LEFT JOIN）
	updated_by: string | null;
	updater_name: string | null;
	updater_is_deleted_user: number | null;
	updater_is_member: number | null;
};
type TagRow = { pin_id: string; tag_id: string; tag_name: string };

// 作成者・更新者の表示。退会した人 → 退会済みユーザー、グループを抜けた人 → 不明ユーザー（どちらも user_id は出さない）
function userLabel(userId: string, name: string, isDeletedUser: number, isMember: number) {
	if (isDeletedUser === 1) return { user_id: null, name: DELETED_USER_NAME, status: "deleted_user" as const };
	if (isMember !== 1) return { user_id: null, name: UNKNOWN_USER_NAME, status: "unknown" as const };
	return { user_id: userId, name, status: "member" as const };
}

const createdBy = (row: PinDetailRow) => userLabel(row.user_id, row.user_name, row.is_deleted_user, row.is_member);

// 更新者は NULL を先に見る（HANDOFF §6）。NULL のまま userLabel に通すと
// is_member が 1 でないので「不明ユーザー」と出てしまう。順番は NULL → 退会済み → 不明 → メンバー
function updatedBy(row: PinDetailRow) {
	if (row.updated_by === null) return null;
	return userLabel(row.updated_by, row.updater_name!, row.updater_is_deleted_user!, row.updater_is_member!);
}

const tagOf = (t: TagRow) => ({ tag_id: t.tag_id, tag_name: t.tag_name });

// 削除されていないピン 1 件の詳細。なければ null
async function findPinDetail(db: D1Database, groupId: string, pinId: string) {
	const [pinRes, tagRes] = await db.batch([
		db
			.prepare(
				`SELECT p.pin_id, p.title, p.latitude, p.longitude, p.visit_date, p.description, p.create_date,
				        p.user_id, u.name AS user_name, u.is_deleted_user,
				        EXISTS (SELECT 1 FROM members m WHERE m.group_id = p.group_id AND m.user_id = p.user_id) AS is_member,
				        p.update_date, p.updated_by, uu.name AS updater_name, uu.is_deleted_user AS updater_is_deleted_user,
				        EXISTS (SELECT 1 FROM members m WHERE m.group_id = p.group_id AND m.user_id = p.updated_by) AS updater_is_member
				   FROM pins p
				   JOIN users u ON u.user_id = p.user_id
				   -- updated_by は NULL（未更新）があるので LEFT JOIN。普通の JOIN だと未更新のピンが消える
				   LEFT JOIN users uu ON uu.user_id = p.updated_by
				  WHERE p.group_id = ? AND p.pin_id = ? AND p.delete_date IS NULL`,
			)
			.bind(groupId, pinId),
		db
			.prepare(
				`SELECT pt.pin_id, t.tag_id, t.tag_name FROM pin_tags pt JOIN tags t ON t.tag_id = pt.tag_id
				  WHERE pt.pin_id = ? ORDER BY t.create_date, t.tag_name`,
			)
			.bind(pinId),
	]);
	const row = (pinRes.results as PinDetailRow[])[0];
	if (!row) return null;
	return {
		pin_id: row.pin_id,
		title: row.title,
		latitude: row.latitude,
		longitude: row.longitude,
		visit_date: row.visit_date,
		description: row.description,
		create_date: row.create_date,
		created_by: createdBy(row),
		update_date: row.update_date,
		updated_by: updatedBy(row),
		tags: (tagRes.results as TagRow[]).map(tagOf),
	};
}

// tag_ids が全部このグループのタグか
async function allTagsInGroup(db: D1Database, groupId: string, tagIds: string[]): Promise<boolean> {
	if (tagIds.length === 0) return true;
	const row = await db
		.prepare("SELECT COUNT(*) AS c FROM tags WHERE group_id = ? AND tag_id IN (SELECT value FROM json_each(?))")
		.bind(groupId, JSON.stringify(tagIds))
		.first<{ c: number }>();
	return row!.c === tagIds.length;
}

// pin_tags に入れる文。json_each で配列を 1 つのパラメータで渡す（D1 のバインド数上限を気にしなくていい）。
// SELECT でグループのタグに絞るので、チェックのあとにタグが消されていても壊れた行は入らない
function insertPinTags(db: D1Database, groupId: string, pinId: string, tagIds: string[]) {
	return db
		.prepare(
			`INSERT INTO pin_tags (pin_id, tag_id)
			 SELECT ?, tag_id FROM tags WHERE group_id = ? AND tag_id IN (SELECT value FROM json_each(?))`,
		)
		.bind(pinId, groupId, JSON.stringify(tagIds));
}

/**
 * 一覧（削除されていないものだけ）。
 *   ?tag=<tag_id>（複数可）… どれか 1 つでも付いているピン（OR）
 *   ?q=<文字列>             … タイトルか説明に含まれるピン（部分一致）
 * 並びは訪問日の新しい順（訪問日なしは最後）→ 作成日の新しい順
 */
pins.get("/", async (c) => {
	const groupId = c.req.param("groupId")!;
	const tagIds = c.req.queries("tag") ?? [];
	const q = (c.req.query("q") ?? "").trim();
	if (q.length > SEARCH_MAX) return c.json({ error: "invalid_query", max: SEARCH_MAX }, 400);

	const where = ["p.group_id = ?", "p.delete_date IS NULL"];
	const params: unknown[] = [groupId];
	if (tagIds.length > 0) {
		where.push(
			"EXISTS (SELECT 1 FROM pin_tags pt WHERE pt.pin_id = p.pin_id AND pt.tag_id IN (SELECT value FROM json_each(?)))",
		);
		params.push(JSON.stringify(tagIds));
	}
	if (q.length > 0) {
		where.push("(p.title LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')");
		params.push(likePattern(q), likePattern(q));
	}

	const db = c.env.DB;
	const [pinRes, tagRes] = await db.batch([
		db
			.prepare(
				`SELECT p.pin_id, p.title, p.latitude, p.longitude, p.visit_date, p.create_date FROM pins p
				  WHERE ${where.join(" AND ")}
				  ORDER BY p.visit_date IS NULL, p.visit_date DESC, p.create_date DESC`,
			)
			.bind(...params),
		// このグループの（削除されていない）ピンに付いているタグをまとめて取って、JS で振り分ける
		db
			.prepare(
				`SELECT pt.pin_id, t.tag_id, t.tag_name
				   FROM pin_tags pt JOIN tags t ON t.tag_id = pt.tag_id JOIN pins p ON p.pin_id = pt.pin_id
				  WHERE p.group_id = ? AND p.delete_date IS NULL
				  ORDER BY t.create_date, t.tag_name`,
			)
			.bind(groupId),
	]);

	const tagsByPin = new Map<string, ReturnType<typeof tagOf>[]>();
	for (const t of tagRes.results as TagRow[]) {
		const list = tagsByPin.get(t.pin_id) ?? [];
		list.push(tagOf(t));
		tagsByPin.set(t.pin_id, list);
	}
	return c.json({
		pins: (pinRes.results as PinRow[]).map((p) => ({ ...p, tags: tagsByPin.get(p.pin_id) ?? [] })),
	});
});

// 作成（編集権限）。作成者は自分、グループは URL の :groupId
pins.post("/", requirePermission("edit"), async (c) => {
	const body = await readJson(c.req);
	const fields = parsePinFields(body, "create");
	if (!fields.ok) return c.json({ error: fields.error }, 400);
	const tagIds = parseTagIds(body?.tag_ids);
	if (!tagIds.ok) return c.json({ error: tagIds.error }, 400);

	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	if (!(await allTagsInGroup(db, groupId, tagIds.value))) return c.json({ error: "invalid_tag_ids" }, 400);

	const f = fields.value;
	const pinId = crypto.randomUUID();
	await db.batch([
		db
			.prepare(
				`INSERT INTO pins (pin_id, group_id, user_id, title, latitude, longitude, visit_date, description)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(pinId, groupId, c.get("user").user_id, f.title, f.latitude, f.longitude, f.visit_date, f.description),
		insertPinTags(db, groupId, pinId, tagIds.value),
	]);
	return c.json(await findPinDetail(db, groupId, pinId), 201);
});

// 復元できる期限の境目。delete_date がこれ以上（新しい）なら戻せる。
// delete_date は toISOString() と同じ形（…T..:..:..sssZ）なので文字列のまま比べられる
const restoreCutoff = () => new Date(Date.now() - PIN_RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString();
const restoreDeadline = (deleteDate: string) =>
	new Date(new Date(deleteDate).getTime() + PIN_RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString();

// 削除済み一覧（削除権限）。まだ戻せるものだけ、削除した新しい順
// "/:pinId" より先に登録する（後だと "deleted" が pinId として扱われる）
pins.get("/deleted", requirePermission("delete"), async (c) => {
	const { results } = await c.env.DB.prepare(
		`SELECT pin_id, title, latitude, longitude, visit_date, create_date, delete_date FROM pins
		  WHERE group_id = ? AND delete_date IS NOT NULL AND delete_date >= ?
		  ORDER BY delete_date DESC`,
	)
		.bind(c.req.param("groupId"), restoreCutoff())
		.all<PinRow & { delete_date: string }>();
	return c.json({
		restore_days: PIN_RESTORE_DAYS,
		pins: results.map((p) => ({ ...p, restore_deadline: restoreDeadline(p.delete_date) })),
	});
});

pins.get("/:pinId", async (c) => {
	const pin = await findPinDetail(c.env.DB, c.req.param("groupId")!, c.req.param("pinId"));
	if (!pin) return c.json({ error: "pin_not_found" }, 404);
	return c.json(pin);
});

// 最終更新者・更新日時を入れる SET 句の中身（PATCH / PUT tags で使う。削除・復元では使わない）
const touch = (userId: string) => ({ sql: "updated_by = ?, update_date = ?", params: [userId, new Date().toISOString()] });

// 編集（編集権限）。送った項目だけ変える。visit_date / description は null で消せる。最終更新者も自分にする
pins.patch("/:pinId", requirePermission("edit"), async (c) => {
	const fields = parsePinFields(await readJson(c.req), "update");
	if (!fields.ok) return c.json({ error: fields.error }, 400);

	const groupId = c.req.param("groupId")!;
	const pinId = c.req.param("pinId");
	// 列名は PinFields のキー（parsePinFields が作ったもの）だけなので、SQL に埋め込んでも安全
	const entries = Object.entries(fields.value) as [keyof PinFields, unknown][];
	const set = entries.map(([k]) => `${k} = ?`).join(", ");
	const t = touch(c.get("user").user_id);
	const result = await c.env.DB.prepare(
		`UPDATE pins SET ${set}, ${t.sql} WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL`,
	)
		.bind(...entries.map(([, v]) => v), ...t.params, groupId, pinId)
		.run();
	if (result.meta.changes === 0) return c.json({ error: "pin_not_found" }, 404);
	return c.json(await findPinDetail(c.env.DB, groupId, pinId));
});

// タグの付け替え（編集権限）。送った tag_ids で丸ごと置き換える（[] なら全部外す）。最終更新者も自分にする
pins.put("/:pinId/tags", requirePermission("edit"), async (c) => {
	const body = await readJson(c.req);
	if (body?.tag_ids === undefined) return c.json({ error: "invalid_tag_ids" }, 400);
	const tagIds = parseTagIds(body.tag_ids);
	if (!tagIds.ok) return c.json({ error: tagIds.error }, 400);

	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	const pinId = c.req.param("pinId");
	const pin = await db
		.prepare("SELECT 1 FROM pins WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL")
		.bind(groupId, pinId)
		.first();
	if (!pin) return c.json({ error: "pin_not_found" }, 404);
	if (!(await allTagsInGroup(db, groupId, tagIds.value))) return c.json({ error: "invalid_tag_ids" }, 400);

	const t = touch(c.get("user").user_id);
	await db.batch([
		db.prepare("DELETE FROM pin_tags WHERE pin_id = ?").bind(pinId),
		insertPinTags(db, groupId, pinId, tagIds.value),
		db.prepare(`UPDATE pins SET ${t.sql} WHERE group_id = ? AND pin_id = ?`).bind(...t.params, groupId, pinId),
	]);
	return c.json(await findPinDetail(db, groupId, pinId));
});

// 論理削除（削除権限）。delete_date に今の時刻を入れるだけ。pin_tags は残す（復元で戻るように）
pins.delete("/:pinId", requirePermission("delete"), async (c) => {
	const result = await c.env.DB.prepare(
		"UPDATE pins SET delete_date = ? WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL",
	)
		.bind(new Date().toISOString(), c.req.param("groupId"), c.req.param("pinId"))
		.run();
	if (result.meta.changes === 0) return c.json({ error: "pin_not_found" }, 404);
	return c.body(null, 204);
});

// 復元（削除権限）。PIN_RESTORE_DAYS 日を過ぎていたら 410
pins.post("/:pinId/restore", requirePermission("delete"), async (c) => {
	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	const pinId = c.req.param("pinId");
	const pin = await db
		.prepare("SELECT delete_date FROM pins WHERE group_id = ? AND pin_id = ?")
		.bind(groupId, pinId)
		.first<{ delete_date: string | null }>();
	if (!pin) return c.json({ error: "pin_not_found" }, 404);
	if (pin.delete_date === null) return c.json({ error: "pin_not_deleted" }, 409);
	if (pin.delete_date < restoreCutoff()) return c.json({ error: "restore_period_expired" }, 410);

	await db.prepare("UPDATE pins SET delete_date = NULL WHERE group_id = ? AND pin_id = ?").bind(groupId, pinId).run();
	return c.json(await findPinDetail(db, groupId, pinId));
});
