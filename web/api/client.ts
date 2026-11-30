/**
 * /api/* を呼ぶ。認証はブラウザ側では何もしない
 * （本番は Cloudflare Access の Cookie、ローカルは .dev.vars の DEV_USER_EMAIL）
 */

export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string | undefined,
		readonly body: unknown,
	) {
		super(messageOf(code, status));
	}
}

// エラーコード → 画面に出す文。ないものはコードをそのまま出す
const MESSAGES: Record<string, string> = {
	not_registered: "表示名がまだ登録されていません",
	invalid_name: "表示名は 1〜30 文字で入れてください",
	invalid_group_name: "グループ名は 1〜50 文字で入れてください",
	forbidden: "権限がありません（グループから外された・解散された可能性もあります）",
	cannot_remove_self: "自分は外せません（「グループを抜ける」を使ってください）",
	cannot_change_host: "オーナーの権限は変えられません",
	member_not_found: "メンバーが見つかりません",
	invalid_permissions: "権限の指定が正しくありません",
	invalid_tag_name: "タグ名は 1〜20 文字で入れてください",
	tag_name_taken: "同じ名前のタグがもうあります",
	tag_not_found: "タグが見つかりません",
	invalid_title: "名前は 1〜50 文字で入れてください",
	invalid_visit_date: "日付が正しくありません",
	invalid_visit_time: "時刻が正しくありません",
	visit_time_requires_date: "時刻を入れるときは日付も入れてください",
	invalid_description: "メモは 1000 文字までです",
	invalid_latitude: "場所（緯度）が正しくありません",
	invalid_longitude: "場所（経度）が正しくありません",
	invalid_body: "送った内容が正しくありません",
	no_fields: "変えるところがありません",
	invalid_coordinates: "座標が正しくありません",
	reverse_geocode_rate_limited: "地名を調べるのは 1 秒に 1 回までです",
	reverse_geocode_unavailable: "地名を調べられませんでした",
	internal_error: "サーバーでエラーが起きました",
	invalid_tag_ids: "タグが正しくありません（消されたかもしれません）",
	invalid_query: "検索の文字が長すぎます（100 文字まで）",
	pin_not_found: "ピンが見つかりません（消されたかもしれません）",
	pin_not_deleted: "このピンは削除されていません",
	restore_period_expired: "戻せる期間を過ぎています",
	thumbnail_too_large: "画像が大きすぎます（2MB まで）",
	unsupported_image_type: "この形式の画像は使えません（JPEG / PNG / WebP）",
	exif_not_allowed: "画像に位置情報などが残っています",
	thumbnail_conflict: "同時に別の人がサムネを変えました。開き直してください",
	thumbnail_not_found: "サムネがありません",
	invalid_mail_address: "メールアドレスが正しくありません",
	invite_exists: "そのメールアドレスへの招待はもうあります",
	invite_not_found: "招待が見つかりません",
	invite_already_accepted: "参加済みの招待です",
	invite_expired: "招待の期限が切れています",
	already_member: "もうメンバーです",
	already_registered: "もう登録されています",
	geocode_rate_limited: "地名検索は 1 秒に 1 回までです。少し待ってください",
	geocode_unavailable: "地名検索が使えません。少し待ってからもう一度",
	invalid_geocode_query: "地名は 1〜100 文字で入れてください",
};

function messageOf(code: string | undefined, status: number): string {
	return (code && MESSAGES[code]) ?? `エラー（${status} ${code ?? ""}）`;
}

// forbidden が返ってきたときに呼ぶ関数（App が入れる）。
// API は「メンバーでない（外された・解散された）」も「権限が足りない」も 403 forbidden（#21）なので、
// グループ一覧を取り直して、今のグループにまだいるかを確かめる
let onForbidden: () => void = () => {};
export const setOnForbidden = (fn: () => void) => {
	onForbidden = fn;
};

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/**
 * api<T>("GET", "/api/me") → JSON（204 なら null）。エラーなら ApiError を投げる。
 * body が Blob ならそのまま送る（サムネのアップロード用）、それ以外は JSON にする
 */
export async function api<T>(method: Method, path: string, body?: unknown): Promise<T> {
	const init: RequestInit = { method, headers: {} };
	const headers = init.headers as Record<string, string>;
	if (body instanceof Blob) {
		init.body = body;
		headers["Content-Type"] = body.type;
	} else if (body !== undefined) {
		init.body = JSON.stringify(body);
		headers["Content-Type"] = "application/json";
	}
	const res = await fetch(path, init);
	const data: unknown = res.status === 204 ? null : await res.json().catch(() => null);
	if (!res.ok) {
		const code = (data as { error?: string } | null)?.error;
		if (code === "forbidden") onForbidden();
		throw new ApiError(res.status, code, data);
	}
	return data as T;
}

// グループの中の URL を作る（groupPath(id, "pins", pinId) → /api/groups/<id>/pins/<pinId>）
export const groupPath = (groupId: string, ...rest: string[]) =>
	["/api/groups", groupId, ...rest].map((s, i) => (i === 0 ? s : encodeURIComponent(s))).join("/");

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
