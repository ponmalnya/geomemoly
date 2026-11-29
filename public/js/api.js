// /api/* を呼ぶ。認証はブラウザ側では何もしない（本番は Cloudflare Access の Cookie、ローカルは .dev.vars の DEV_USER_EMAIL）

export class ApiError extends Error {
	constructor(status, code, body) {
		super(messageOf(code, status));
		this.status = status;
		this.code = code;
		this.body = body;
	}
}

// エラーコード → 画面に出す文。ないものはコードをそのまま出す
const MESSAGES = {
	not_registered: "表示名がまだ登録されていません",
	invalid_name: "表示名は 1〜30 文字で入れてください",
	invalid_group_name: "グループ名は 1〜50 文字で入れてください",
	forbidden: "権限がありません（グループから外された・解散された可能性もあります）",
	cannot_remove_self: "自分は外せません（脱退を使ってください）",
	cannot_change_host: "ホストの権限は変えられません",
	member_not_found: "メンバーが見つかりません",
	invalid_tag_name: "タグ名は 1〜20 文字で入れてください",
	tag_name_taken: "同じ名前のタグがもうあります",
	tag_not_found: "タグが見つかりません",
	invalid_title: "名前は 1〜50 文字で入れてください",
	invalid_visit_date: "日付が正しくありません",
	invalid_description: "メモは 1000 文字までです",
	invalid_tag_ids: "タグが正しくありません（消されたかもしれません）",
	invalid_query: "検索の文字が長すぎます（100 文字まで）",
	pin_not_found: "ピンが見つかりません（消されたかもしれません）",
	restore_period_expired: "戻せる期間を過ぎています",
	thumbnail_too_large: "画像が大きすぎます（2MB まで）",
	unsupported_image_type: "この形式の画像は使えません（JPEG / PNG / WebP）",
	exif_not_allowed: "画像に位置情報などが残っています",
	thumbnail_conflict: "同時に別の人がサムネを変えました。開き直してください",
	invalid_mail_address: "メールアドレスが正しくありません",
	invite_exists: "そのメールアドレスへの招待はもうあります",
	invite_not_found: "招待が見つかりません",
	invite_already_accepted: "参加済みの招待です",
	invite_expired: "招待の期限が切れています",
	already_member: "もうメンバーです",
	geocode_rate_limited: "地名検索は 1 秒に 1 回までです。少し待ってください",
	geocode_unavailable: "地名検索が使えません。少し待ってからもう一度",
	invalid_geocode_query: "地名は 1〜100 文字で入れてください",
};

function messageOf(code, status) {
	return MESSAGES[code] ?? `エラー（${status} ${code ?? ""}）`;
}

/**
 * api("GET", "/api/me") → JSON（204 なら null）。エラーなら ApiError を投げる
 * body が Blob ならそのまま送る（サムネのアップロード用）、それ以外は JSON にする
 */
export async function api(method, path, body) {
	const init = { method, headers: {} };
	if (body instanceof Blob) {
		init.body = body;
		init.headers["Content-Type"] = body.type;
	} else if (body !== undefined) {
		init.body = JSON.stringify(body);
		init.headers["Content-Type"] = "application/json";
	}
	const res = await fetch(path, init);
	const data = res.status === 204 ? null : await res.json().catch(() => null);
	if (!res.ok) {
		// 開いているグループから外された・解散されたとき。どの画面で起きても一覧を取り直す（app.js が入れる）
		// API は「メンバーでない」も「権限が足りない」も 403 forbidden なので区別できない。
		// 一覧を取り直せば、まだメンバーならそのまま・外されていれば別のグループに移る
		if (data?.error === "forbidden") onGroupGone();
		throw new ApiError(res.status, data?.error, data);
	}
	return data;
}

let onGroupGone = () => {};
export const setOnGroupGone = (fn) => (onGroupGone = fn);

// グループの中の URL を作る（groupPath(id, "pins", pinId) → /api/groups/<id>/pins/<pinId>）
export const groupPath = (groupId, ...rest) =>
	["/api/groups", groupId, ...rest].map((s, i) => (i === 0 ? s : encodeURIComponent(s))).join("/");
