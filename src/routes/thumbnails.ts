import { Hono } from "hono";
import { requirePermission } from "../guards";
import { detectImageType, hasExif } from "../image";
import { thumbnailKey } from "../thumbnail";
import { type AppEnv, THUMBNAIL_MAX_BYTES } from "../types";

/**
 * /api/groups/:groupId/pins/:pinId/thumbnail — ピンのサムネ（R2、非公開）
 * （groups.ts の requireUser / requireMember を通ったあとに来る。グループのメンバーしか見られない）
 *
 * ユースケース：
 *   - ユーザがサムネを登録・変更する → PUT    /thumbnail（編集権限。body は画像のバイト列そのまま）
 *   - （サムネを外す）               → DELETE /thumbnail（編集権限）
 *   - （サムネを表示する）           → GET    /thumbnail（メンバー。Worker が R2 から読んで返す）
 *
 * 削除済み（論理削除）のピンは 404。R2 の画像は復元できるように残しておき、物理削除のときに消す（#8）。
 * 登録・変更・削除のときはピンの updated_by / update_date も更新する。
 */
export const thumbnails = new Hono<AppEnv>();

type PinThumb = { thumbnail_key: string | null };

const findAlivePin = (db: D1Database, groupId: string, pinId: string) =>
	db
		.prepare("SELECT thumbnail_key FROM pins WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL")
		.bind(groupId, pinId)
		.first<PinThumb>();

thumbnails.get("/", async (c) => {
	const pin = await findAlivePin(c.env.DB, c.req.param("groupId")!, c.req.param("pinId")!);
	if (!pin) return c.json({ error: "pin_not_found" }, 404);
	if (pin.thumbnail_key === null) return c.json({ error: "thumbnail_not_found" }, 404);

	const obj = await c.env.IMAGES.get(pin.thumbnail_key, { onlyIf: c.req.raw.headers });
	if (obj === null) {
		console.error("DB が指しているサムネが R2 にない", pin.thumbnail_key);
		return c.json({ error: "thumbnail_not_found" }, 404);
	}
	const headers = new Headers();
	obj.writeHttpMetadata(headers);
	headers.set("ETag", obj.httpEtag);
	// メンバーだけが見られる画像なので共有キャッシュには載せない。差し替えると URL の ?v= が変わる
	headers.set("Cache-Control", "private, max-age=0, must-revalidate");
	headers.set("X-Content-Type-Options", "nosniff");
	// If-None-Match が一致したら body のない R2Object が返る → 304
	if (!("body" in obj)) return new Response(null, { status: 304, headers });
	return new Response(obj.body, { headers });
});

// 登録・差し替え（編集権限）
thumbnails.put("/", requirePermission("edit"), async (c) => {
	const length = Number(c.req.header("Content-Length") ?? "0");
	if (length > THUMBNAIL_MAX_BYTES) return c.json({ error: "thumbnail_too_large", max: THUMBNAIL_MAX_BYTES }, 413);

	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	const pinId = c.req.param("pinId")!;
	const pin = await findAlivePin(db, groupId, pinId);
	if (!pin) return c.json({ error: "pin_not_found" }, 404);

	const bytes = new Uint8Array(await c.req.arrayBuffer());
	if (bytes.length > THUMBNAIL_MAX_BYTES) return c.json({ error: "thumbnail_too_large", max: THUMBNAIL_MAX_BYTES }, 413);
	const type = detectImageType(bytes);
	if (!type) return c.json({ error: "unsupported_image_type", allowed: ["image/jpeg", "image/png", "image/webp"] }, 415);
	if (hasExif(bytes, type)) return c.json({ error: "exif_not_allowed" }, 400);

	// 1. 新しいキーで R2 に入れる → 2. DB を新しいキーに（読んだときと同じキーのままなら）→ 3. 古い画像を消す
	const key = thumbnailKey(groupId, pinId, type.ext);
	await c.env.IMAGES.put(key, bytes, { httpMetadata: { contentType: type.mime } });

	const result = await db
		.prepare(
			`UPDATE pins SET thumbnail_key = ?, updated_by = ?, update_date = ?
			  WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL AND thumbnail_key IS ?`,
		)
		.bind(key, c.get("user").user_id, new Date().toISOString(), groupId, pinId, pin.thumbnail_key)
		.run();
	if (result.meta.changes === 0) {
		// 読んでから書くまでの間に、ピンが消されたか別の人がサムネを変えた。入れた画像は使わないので消す
		await c.env.IMAGES.delete(key);
		return c.json({ error: "thumbnail_conflict" }, 409);
	}
	if (pin.thumbnail_key !== null) await c.env.IMAGES.delete(pin.thumbnail_key);
	return c.body(null, 204);
});

// 外す（編集権限）
thumbnails.delete("/", requirePermission("edit"), async (c) => {
	const db = c.env.DB;
	const groupId = c.req.param("groupId")!;
	const pinId = c.req.param("pinId")!;
	const pin = await findAlivePin(db, groupId, pinId);
	if (!pin) return c.json({ error: "pin_not_found" }, 404);
	if (pin.thumbnail_key === null) return c.json({ error: "thumbnail_not_found" }, 404);

	const result = await db
		.prepare(
			`UPDATE pins SET thumbnail_key = NULL, updated_by = ?, update_date = ?
			  WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL AND thumbnail_key = ?`,
		)
		.bind(c.get("user").user_id, new Date().toISOString(), groupId, pinId, pin.thumbnail_key)
		.run();
	if (result.meta.changes === 0) return c.json({ error: "thumbnail_conflict" }, 409);
	await c.env.IMAGES.delete(pin.thumbnail_key);
	return c.body(null, 204);
});
