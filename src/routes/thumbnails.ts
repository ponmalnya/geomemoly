import { type Context, Hono } from "hono";
import { requirePermission } from "../guards";
import { addPhoto, deletePhoto, type PinRef, readImage, serveImage, sha256Hex } from "../photos";
import { photoKey } from "../thumbnail";
import type { AppEnv } from "../types";
import { isUniqueViolation } from "../validate";

/**
 * /api/groups/:groupId/pins/:pinId/thumbnail — ピンの表紙を「1 枚だけのサムネ」として扱う入口
 * （groups.ts の requireUser / requireMember を通ったあとに来る。グループのメンバーしか見られない）
 *
 * 画面が写真の複数枚（./photos.ts）に対応するまでのつなぎ。中身は pin_photos の表紙を読み書きする。
 *   - PUT    /thumbnail … 表紙の画像を差し替える。写真がなければ 1 枚目として足す（編集権限。body は画像のバイト列そのまま）
 *   - DELETE /thumbnail … 表紙の写真を消す（編集権限）
 *   - GET    /thumbnail … 表紙を表示する（メンバー）
 */
export const thumbnails = new Hono<AppEnv>();

type Cover = { cover_photo_id: string | null; r2_key: string | null };

const findCover = (c: Context<AppEnv>) =>
	c.env.DB.prepare(
		`SELECT p.cover_photo_id, ph.r2_key FROM pins p LEFT JOIN pin_photos ph ON ph.photo_id = p.cover_photo_id
		  WHERE p.group_id = ? AND p.pin_id = ? AND p.delete_date IS NULL`,
	)
		.bind(c.req.param("groupId"), c.req.param("pinId"))
		.first<Cover>();

const pinOf = (c: Context<AppEnv>): PinRef => ({
	groupId: c.req.param("groupId")!,
	pinId: c.req.param("pinId")!,
	userId: c.get("user").user_id,
});

thumbnails.get("/", async (c) => {
	const pin = await findCover(c);
	if (!pin) return c.json({ error: "pin_not_found" }, 404);
	const res = pin.r2_key === null ? null : await serveImage(c, pin.r2_key);
	return res ?? c.json({ error: "thumbnail_not_found" }, 404);
});

thumbnails.put("/", requirePermission("edit"), async (c) => {
	const current = await findCover(c);
	if (!current) return c.json({ error: "pin_not_found" }, 404);
	const image = await readImage(c, "thumbnail_too_large");
	if (image instanceof Response) return image;
	const pin = pinOf(c);

	if (current.cover_photo_id === null) {
		const added = await addPhoto(c.env, pin, image, null);
		if (added.status === "created" || added.status === "duplicate") return c.body(null, 204);
		return c.json({ error: "thumbnail_conflict" }, 409);
	}

	// 1. 新しいキーで R2 に入れる → 2. DB を新しいキーに（読んだときと同じキーのままなら）→ 3. 古い画像を消す
	const db = c.env.DB;
	const key = photoKey(pin.groupId, pin.pinId, image.type.ext);
	const hash = await sha256Hex(image.bytes);
	await c.env.IMAGES.put(key, image.bytes, { httpMetadata: { contentType: image.type.mime } });
	let replaced = false;
	try {
		const [updated] = await db.batch([
			db
				.prepare(
					`UPDATE pin_photos SET r2_key = ?, content_hash = ?, taken_at = NULL
					  WHERE photo_id = ? AND r2_key = ? AND pin_id IN (SELECT pin_id FROM pins WHERE pin_id = ? AND delete_date IS NULL)`,
				)
				.bind(key, hash, current.cover_photo_id, current.r2_key, pin.pinId),
			db
				.prepare(
					`UPDATE pins SET updated_by = ?, update_date = ?
					  WHERE pin_id = ? AND EXISTS (SELECT 1 FROM pin_photos WHERE r2_key = ?)`,
				)
				.bind(pin.userId, new Date().toISOString(), pin.pinId, key),
		]);
		replaced = updated.meta.changes > 0;
	} catch (err) {
		// 同じ画像がこのピンの別の写真としてもうある
		if (!isUniqueViolation(err)) throw err;
	}
	if (!replaced) {
		// 読んでから書くまでの間に、ピンが消されたか別の人が表紙を変えた。入れた画像は使わないので消す
		await c.env.IMAGES.delete(key);
		return c.json({ error: "thumbnail_conflict" }, 409);
	}
	await c.env.IMAGES.delete(current.r2_key!);
	return c.body(null, 204);
});

thumbnails.delete("/", requirePermission("edit"), async (c) => {
	const current = await findCover(c);
	if (!current) return c.json({ error: "pin_not_found" }, 404);
	if (current.cover_photo_id === null) return c.json({ error: "thumbnail_not_found" }, 404);
	if (!(await deletePhoto(c.env, pinOf(c), current.cover_photo_id))) return c.json({ error: "thumbnail_conflict" }, 409);
	return c.body(null, 204);
});
