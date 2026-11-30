import { env } from "cloudflare:test";
import { createApp } from "../src/index";

// テストごとに別のメールを使って、DB の状態がぶつからないようにする
let n = 0;
export const uniqueEmail = () => `u${++n}-${crypto.randomUUID()}@example.com`;

// 同じオリジンの画面から fetch したときにブラウザが付けるヘッダー（src/csrf.ts が GET 以外で見る）
export const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin", Origin: "http://localhost" } as const;

// ローカル開発モード（DEV_USER_EMAIL）で API を叩く。画面からの fetch と同じヘッダーを付ける
export async function api(email: string, method: string, path: string, body?: unknown) {
	const init: RequestInit = { method, headers: { ...SAME_ORIGIN } };
	if (body !== undefined) {
		init.body = JSON.stringify(body);
		init.headers = { ...SAME_ORIGIN, "Content-Type": "application/json" };
	}
	return createApp().fetch(new Request(`http://localhost${path}`, init), {
		...env,
		DEV_USER_EMAIL: email,
		ACCESS_TEAM_DOMAIN: undefined,
		ACCESS_AUD: undefined,
	});
}

// 表示名を登録したユーザーを作る
export async function registerUser(name = "user") {
	const email = uniqueEmail();
	const res = await api(email, "POST", "/api/me", { name });
	const { user_id } = await res.json<{ user_id: string }>();
	return { email, user_id, name };
}

// グループを作って group_id を返す
export async function createGroup(hostEmail: string, group_name = "g") {
	const res = await api(hostEmail, "POST", "/api/groups", { group_name });
	return (await res.json<{ group_id: string }>()).group_id;
}

// 招待 API はまだないので、members に直接入れる。join_date を指定できるようにしておく（引き継ぎ順のテスト用）
export async function addMember(
	groupId: string,
	userId: string,
	opts: { can_edit?: boolean; can_delete?: boolean; can_invite?: boolean; join_date?: string } = {},
) {
	await env.DB.prepare(
		`INSERT INTO members (group_id, user_id, can_edit, can_delete, can_invite, join_date)
		 VALUES (?, ?, ?, ?, ?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`,
	)
		.bind(groupId, userId, opts.can_edit ? 1 : 0, opts.can_delete ? 1 : 0, opts.can_invite ? 1 : 0, opts.join_date ?? null)
		.run();
}

// グループのタグ名 → tag_id
export async function tagIdOf(groupId: string, tagName: string) {
	const row = await env.DB.prepare("SELECT tag_id FROM tags WHERE group_id = ? AND tag_name = ?")
		.bind(groupId, tagName)
		.first<{ tag_id: string }>();
	return row!.tag_id;
}
