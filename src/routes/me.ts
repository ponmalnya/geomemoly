import { Hono } from "hono";
import type { AppEnv, User } from "../types";

/**
 * /api/me — ログイン中の自分
 *
 * ユースケース：
 *   - ユーザが初回ログイン時に表示名を入力する（アカウントをつくる） → POST
 *   - ユーザが表示名を変更する                                   → PATCH
 *   - （画面を開いたとき、登録済みかを確認する）                  → GET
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

// SQLite の UNIQUE 制約違反か（D1 はエラーメッセージに含めて返す）
function isUniqueViolation(err: unknown): boolean {
	return err instanceof Error && err.message.includes("UNIQUE constraint failed");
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
