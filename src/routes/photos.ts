import { type Context, Hono } from "hono";
import { PIN_PHOTOS_MAX } from "../../shared/limits";
import { requirePermission } from "../guards";
import { addPhoto, deletePhoto, isAlivePin, isTakenAt, photoJson, type PinRef, readImage, serveImage } from "../photos";
import type { AppEnv } from "../types";
import { readJson } from "../validate";

/**
 * /api/groups/:groupId/pins/:pinId/photos と /cover — ピンの写真（R2、非公開。1 ピン PIN_PHOTOS_MAX 枚まで）
 * （groups.ts の requireUser / requireMember を通ったあとに来る。グループのメンバーしか見られない）
 *
 *   - 写真を足す       → POST   /photos?taken_at=YYYY-MM-DDTHH:MM:SS（編集権限。body は画像のバイト列そのまま。1 回に 1 枚）
 *                        新しく入れたら 201、同じ写真がもうあれば 200 でその写真を返す
 *   - 写真を表示する   → GET    /photos/:photoId（メンバー）
 *   - 写真を消す       → DELETE /photos/:photoId（編集権限）
 *   - 表紙を選ぶ       → PUT    /cover（編集権限。{ photo_id }）
 *
 * 写真の一覧と表紙は、ピンの詳細（GET /pins/:pinId）に入っている。
 * 論理削除したピンは 404。写真は復元できるように残し、物理削除のときに消す（src/cleanup.ts）。
 */
export const photos = new Hono<AppEnv>();
export const cover = new Hono<AppEnv>();

const pinOf = (c: Context<AppEnv>): PinRef => ({
	groupId: c.req.param("groupId")!,
	pinId: c.req.param("pinId")!,
	userId: c.get("user").user_id,
});

photos.post("/", requirePermission("edit"), async (c) => {
	const takenAt = c.req.query("taken_at") ?? null;
	if (takenAt !== null && !isTakenAt(takenAt)) return c.json({ error: "invalid_taken_at" }, 400);
	const pin = pinOf(c);
	if (!(await isAlivePin(c.env.DB, pin))) return c.json({ error: "pin_not_found" }, 404);
	const image = await readImage(c, "photo_too_large");
	if (image instanceof Response) return image;

	const result = await addPhoto(c.env, pin, image, takenAt);
	switch (result.status) {
		case "created":
			return c.json(photoJson(pin.groupId, pin.pinId, result.photo), 201);
		case "duplicate":
			return c.json(photoJson(pin.groupId, pin.pinId, result.photo), 200);
		case "limit":
			return c.json({ error: "photo_limit_reached", max: PIN_PHOTOS_MAX }, 409);
		case "pin_not_found":
			return c.json({ error: "pin_not_found" }, 404);
	}
});

photos.get("/:photoId", async (c) => {
	const row = await c.env.DB.prepare(
		`SELECT ph.r2_key FROM pin_photos ph JOIN pins p ON p.pin_id = ph.pin_id
		  WHERE p.group_id = ? AND p.pin_id = ? AND p.delete_date IS NULL AND ph.photo_id = ?`,
	)
		.bind(c.req.param("groupId"), c.req.param("pinId"), c.req.param("photoId"))
		.first<{ r2_key: string }>();
	const res = row && (await serveImage(c, row.r2_key));
	return res ?? c.json({ error: "photo_not_found" }, 404);
});

photos.delete("/:photoId", requirePermission("edit"), async (c) => {
	if (!(await deletePhoto(c.env, pinOf(c), c.req.param("photoId")))) return c.json({ error: "photo_not_found" }, 404);
	return c.body(null, 204);
});

cover.put("/", requirePermission("edit"), async (c) => {
	const photoId = (await readJson(c.req))?.photo_id;
	if (typeof photoId !== "string") return c.json({ error: "invalid_photo_id" }, 400);
	const { groupId, pinId, userId } = pinOf(c);
	// cover_photo_id の FK は「写真がある」ことしか見ないので、このピンの写真であることはここで確かめる
	const result = await c.env.DB.prepare(
		`UPDATE pins SET cover_photo_id = ?1, updated_by = ?2, update_date = ?3
		  WHERE group_id = ?4 AND pin_id = ?5 AND delete_date IS NULL
		    AND EXISTS (SELECT 1 FROM pin_photos ph WHERE ph.photo_id = ?1 AND ph.pin_id = pins.pin_id)`,
	)
		.bind(photoId, userId, new Date().toISOString(), groupId, pinId)
		.run();
	if (result.meta.changes === 0) return c.json({ error: "photo_not_found" }, 404);
	return c.body(null, 204);
});
