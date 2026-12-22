import type { Context } from "hono";
import { PIN_PHOTOS_MAX } from "../shared/limits";
import { detectImageType, hasExif, type ImageType } from "./image";
import { photoKey } from "./thumbnail";
import { type AppEnv, THUMBNAIL_MAX_BYTES } from "./types";

/**
 * ピンの写真の登録・削除（docs/adr/0001-pin-photos.md）。
 * routes/photos.ts と、画面が複数枚に対応するまで残す routes/thumbnails.ts の両方から使う。
 *
 * R2 と DB の順番：登録は R2 → DB、削除は DB → R2。途中で失敗しても
 * 「DB が指しているのに R2 にない」状態にはならない（どこからも指されない画像が R2 に残ることはある）
 */

export type PhotoRow = { photo_id: string; r2_key: string; taken_at: string | null; create_date: string };
export type PinRef = { groupId: string; pinId: string; userId: string };

// 写真の並び：撮影日時の古い順（不明は最後）→ 登録した順
export const PHOTO_ORDER = "taken_at IS NULL, taken_at, create_date, photo_id";

export const photoJson = (groupId: string, pinId: string, p: PhotoRow) => ({
	photo_id: p.photo_id,
	url: `/api/groups/${groupId}/pins/${pinId}/photos/${p.photo_id}`,
	taken_at: p.taken_at,
	create_date: p.create_date,
});

// 'YYYY-MM-DDTHH:MM:SS'（タイムゾーンなし）で、実在する日時か
export function isTakenAt(v: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(v)) return false;
	const d = new Date(`${v}Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 19) === v;
}

// body の画像を読んで、大きさ・形式・EXIF を確かめる。ダメならそのまま返すレスポンス
export async function readImage(
	c: Context<AppEnv>,
	tooLarge: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: ImageType } | Response> {
	const tooLargeResponse = () => c.json({ error: tooLarge, max: THUMBNAIL_MAX_BYTES }, 413);
	if (Number(c.req.header("Content-Length") ?? "0") > THUMBNAIL_MAX_BYTES) return tooLargeResponse();
	const bytes = new Uint8Array(await c.req.arrayBuffer());
	if (bytes.length > THUMBNAIL_MAX_BYTES) return tooLargeResponse();
	const type = detectImageType(bytes);
	if (!type) return c.json({ error: "unsupported_image_type", allowed: ["image/jpeg", "image/png", "image/webp"] }, 415);
	if (hasExif(bytes, type)) return c.json({ error: "exif_not_allowed" }, 400);
	return { bytes, type };
}

// R2 の画像を返す。ないときは null
export async function serveImage(c: Context<AppEnv>, key: string): Promise<Response | null> {
	const obj = await c.env.IMAGES.get(key, { onlyIf: c.req.raw.headers });
	if (obj === null) {
		console.error("DB が指している画像が R2 にない", key);
		return null;
	}
	const headers = new Headers();
	obj.writeHttpMetadata(headers);
	headers.set("ETag", obj.httpEtag);
	// メンバーだけが見られる画像なので共有キャッシュには載せない
	headers.set("Cache-Control", "private, max-age=0, must-revalidate");
	headers.set("X-Content-Type-Options", "nosniff");
	// If-None-Match が一致したら body のない R2Object が返る → 304
	if (!("body" in obj)) return new Response(null, { status: 304, headers });
	return new Response(obj.body, { headers });
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const findByHash = (db: D1Database, pin: PinRef, hash: string) =>
	db
		.prepare(
			`SELECT ph.photo_id, ph.r2_key, ph.taken_at, ph.create_date
			   FROM pin_photos ph JOIN pins p ON p.pin_id = ph.pin_id
			  WHERE p.group_id = ? AND p.pin_id = ? AND p.delete_date IS NULL AND ph.content_hash = ?`,
		)
		.bind(pin.groupId, pin.pinId, hash)
		.first<PhotoRow>();

export type AddResult = { status: "created" | "duplicate"; photo: PhotoRow } | { status: "limit" | "pin_not_found" };

// 写真を 1 枚足す。同じ中身の写真がもうあれば、それを返す。表紙がなければ表紙にする
export async function addPhoto(
	env: AppEnv["Bindings"],
	pin: PinRef,
	image: { bytes: Uint8Array<ArrayBuffer>; type: ImageType },
	takenAt: string | null,
): Promise<AddResult> {
	const db = env.DB;
	const hash = await sha256Hex(image.bytes);
	// 送り直しはたいていここで見つかる（R2 に書かずに済む）。同時に来たときは下の UNIQUE で止まる
	const existing = await findByHash(db, pin, hash);
	if (existing) return { status: "duplicate", photo: existing };

	const photo: PhotoRow = {
		photo_id: crypto.randomUUID(),
		r2_key: photoKey(pin.groupId, pin.pinId, image.type.ext),
		taken_at: takenAt,
		create_date: new Date().toISOString(),
	};
	await env.IMAGES.put(photo.r2_key, image.bytes, { httpMetadata: { contentType: image.type.mime } });

	// 枚数は INSERT の条件に入れる（先に数えてから入れると、同時に来たときに上限を超える）
	const [inserted] = await db.batch([
		db
			.prepare(
				`INSERT INTO pin_photos (photo_id, pin_id, r2_key, content_hash, taken_at, create_date)
				 SELECT ?, p.pin_id, ?, ?, ?, ? FROM pins p
				  WHERE p.group_id = ? AND p.pin_id = ? AND p.delete_date IS NULL
				    AND (SELECT COUNT(*) FROM pin_photos x WHERE x.pin_id = p.pin_id) < ?
				 ON CONFLICT (pin_id, content_hash) DO NOTHING`,
			)
			.bind(photo.photo_id, photo.r2_key, hash, takenAt, photo.create_date, pin.groupId, pin.pinId, PIN_PHOTOS_MAX),
		db
			.prepare(
				`UPDATE pins SET cover_photo_id = COALESCE(cover_photo_id, ?1), updated_by = ?2, update_date = ?3
				  WHERE pin_id = ?4 AND EXISTS (SELECT 1 FROM pin_photos WHERE photo_id = ?1)`,
			)
			.bind(photo.photo_id, pin.userId, photo.create_date, pin.pinId),
	]);
	if (inserted.meta.changes > 0) return { status: "created", photo };

	// 入らなかった。いま R2 に入れた画像は使わないので消す（キーは毎回違うので、ほかの写真は消えない）
	await env.IMAGES.delete(photo.r2_key);
	const winner = await findByHash(db, pin, hash);
	if (winner) return { status: "duplicate", photo: winner };
	return { status: (await isAlivePin(db, pin)) ? "limit" : "pin_not_found" };
}

export async function isAlivePin(db: D1Database, pin: Pick<PinRef, "groupId" | "pinId">): Promise<boolean> {
	const row = await db
		.prepare("SELECT 1 FROM pins WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL")
		.bind(pin.groupId, pin.pinId)
		.first();
	return row !== null;
}

/**
 * 写真を 1 枚消す。なければ false。
 * 表紙を消したら、撮影日時がいちばん近い写真を表紙にする（差が同じなら古い方。日時が不明な写真は後回し）。
 * 消した表紙の日時が不明なら差が全部 NULL になり、並びの先頭が選ばれる。
 */
export async function deletePhoto(env: AppEnv["Bindings"], pin: PinRef, photoId: string): Promise<boolean> {
	const db = env.DB;
	const [, deleted] = await db.batch<{ r2_key: string }>([
		db
			.prepare(
				`UPDATE pins SET updated_by = ?1, update_date = ?2,
				        cover_photo_id = CASE WHEN cover_photo_id IS NOT ?3 THEN cover_photo_id ELSE (
				          SELECT n.photo_id FROM pin_photos n JOIN pin_photos d ON d.photo_id = ?3 AND n.pin_id = d.pin_id
				           WHERE n.photo_id <> d.photo_id
				           ORDER BY n.taken_at IS NULL, ABS(unixepoch(n.taken_at) - unixepoch(d.taken_at)),
				                    n.taken_at, n.create_date, n.photo_id
				           LIMIT 1) END
				  WHERE group_id = ?4 AND pin_id = ?5 AND delete_date IS NULL
				    AND EXISTS (SELECT 1 FROM pin_photos ph WHERE ph.photo_id = ?3 AND ph.pin_id = pins.pin_id)`,
			)
			.bind(pin.userId, new Date().toISOString(), photoId, pin.groupId, pin.pinId),
		db
			.prepare(
				`DELETE FROM pin_photos
				  WHERE photo_id = ? AND pin_id IN (SELECT pin_id FROM pins WHERE group_id = ? AND pin_id = ? AND delete_date IS NULL)
				 RETURNING r2_key`,
			)
			.bind(photoId, pin.groupId, pin.pinId),
	]);
	const row = deleted.results[0];
	if (!row) return false;
	await env.IMAGES.delete(row.r2_key);
	return true;
}
