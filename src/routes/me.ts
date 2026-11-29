import { Hono } from "hono";
import { leaveStatements } from "../leave";
import { type AppEnv, DELETED_USER_ID, type User } from "../types";
import { isUniqueViolation } from "../validate";

/**
 * /api/me — ログイン中の自分
 *
 * ユースケース：
 *   - ユーザが初回ログイン時に表示名を入力する（アカウントをつくる） → POST
 *   - ユーザが表示名を変更する                                   → PATCH
 *   - （画面を開いたとき、登録済みかを確認する）                  → GET
 *   - ユーザが退会する                                           → DELETE
 */
export const me = new Hono<AppEnv>();

const NAME_MAX = 30;

// 表示名のチェック。OKなら整えた名前、ダメなら null
function parseName(body: unknown): string | null {
	if (typeof body !== "object" || body === null) return null;
	const name = (body as { name?: unknown }).name;
	if (typeof name !== "string") return null;
	const trimmed = name.trim();
	if (trimmed.length === 0 || trimmed.length > NAME_MAX) return null;
	return trimmed;
}

function findByEmail(db: D1Database, email: string) {
	return db
		.prepare("SELECT * FROM users WHERE mail_address = ?")
		.bind(email)
		.first<User>();
}

// 返すときはこの形にそろえる（mail_address などを毎回全部返さない）
const toResponse = (u: User) => ({ user_id: u.user_id, name: u.name, mail_address: u.mail_address });

// 自分を取得。まだ表示名を入れていなければ 404 → フロントは表示名入力画面を出す
me.get("/", async (c) => {
	const user = await findByEmail(c.env.DB, c.get("email"));
	if (!user) return c.json({ error: "not_registered" }, 404);
	return c.json(toResponse(user));
});

// 初回登録（表示名を入れてアカウントを作る）
me.post("/", async (c) => {
	const name = parseName(await c.req.json().catch(() => null));
	if (!name) return c.json({ error: "invalid_name", max: NAME_MAX }, 400);

	const email = c.get("email");
	if (await findByEmail(c.env.DB, email)) {
		return c.json({ error: "already_registered" }, 409);
	}

	// 上の SELECT と INSERT の間に同じメールで登録されることがある（同時に 2 回 POST されたとき）。
	// そのときは mail_address の UNIQUE 違反になるので、500 ではなく 409 にする
	const userId = crypto.randomUUID();
	try {
		await c.env.DB.prepare("INSERT INTO users (user_id, name, mail_address) VALUES (?, ?, ?)")
			.bind(userId, name, email)
			.run();
	} catch (err) {
		if (isUniqueViolation(err)) return c.json({ error: "already_registered" }, 409);
		throw err;
	}

	const user = await findByEmail(c.env.DB, email);
	return c.json(toResponse(user!), 201);
});

// 表示名の変更
me.patch("/", async (c) => {
	const name = parseName(await c.req.json().catch(() => null));
	if (!name) return c.json({ error: "invalid_name", max: NAME_MAX }, 400);

	const result = await c.env.DB.prepare("UPDATE users SET name = ? WHERE mail_address = ?")
		.bind(name, c.get("email"))
		.run();
	if (result.meta.changes === 0) return c.json({ error: "not_registered" }, 404);

	const user = await findByEmail(c.env.DB, c.get("email"));
	return c.json(toResponse(user!));
});

/**
 * 退会。全部を 1 つの batch（トランザクション）でやる。途中で失敗したら何も変わらない。
 *   1. 入っているグループを全部脱退する（/leave と同じ処理：ホストなら入った順で引き継ぎ、最後の 1 人なら解散）
 *   2. pins.user_id / pins.updated_by / invites.invited_by を退会済みユーザーに付け替える
 *      （updated_by が NULL の行は WHERE updated_by = ? に当たらないので触られない）
 *   3. users の行を消す（members は CASCADE。付け替え忘れがあれば FK でエラーになって全部戻る）
 * 順番は HANDOFF §6 のとおり。groups.host_user_id も NO ACTION なので、1 を先にやらないと 3 で FK エラーになる。
 * 自分宛ての招待（invites.mail_address）は users と FK でつながっていないので、そのまま残る。
 * 解散したグループの R2 画像は leaveStatements が dissolved_groups に記録し、定期処理で消す（#8）
 */
me.delete("/", async (c) => {
	const db = c.env.DB;
	const user = await findByEmail(db, c.get("email"));
	if (!user) return c.json({ error: "not_registered" }, 404);

	const { results } = await db
		.prepare("SELECT group_id FROM members WHERE user_id = ? ORDER BY join_date, group_id")
		.bind(user.user_id)
		.all<{ group_id: string }>();

	const reassign = (table: "pins" | "invites", column: "user_id" | "updated_by" | "invited_by") =>
		db.prepare(`UPDATE ${table} SET ${column} = ?1 WHERE ${column} = ?2`).bind(DELETED_USER_ID, user.user_id);

	await db.batch([
		...results.flatMap((g) => leaveStatements(db, g.group_id, user.user_id)),
		reassign("pins", "user_id"),
		reassign("pins", "updated_by"),
		reassign("invites", "invited_by"),
		// 上の SELECT のあとで別のグループに参加していても、members は CASCADE で消える（ホストにはなっていない）
		db.prepare("DELETE FROM users WHERE user_id = ?").bind(user.user_id),
	]);
	return c.body(null, 204);
});
