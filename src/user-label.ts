import { DELETED_USER_NAME, UNKNOWN_USER_NAME } from "./types";

/**
 * グループの中で「その人」をどう表示するか（ピンの作成者・更新者、招待した人など）。
 *   退会した人（退会済みユーザーの行）  → 「退会済みユーザー」
 *   グループを抜けた人（members にいない）→ 「不明ユーザー」
 *   どちらも user_id は出さない
 *
 * isMember は SQL の EXISTS (SELECT 1 FROM members ...) の結果（0 / 1）を渡す。
 * 列が NULL になりうる人（ピンの更新者など）は、呼ぶ前に NULL を見ること
 * （NULL のまま通すと EXISTS が 0 なので「不明ユーザー」と出てしまう）。
 */
export function userLabel(userId: string, name: string, isDeletedUser: number, isMember: number) {
	if (isDeletedUser === 1) return { user_id: null, name: DELETED_USER_NAME, status: "deleted_user" as const };
	if (isMember !== 1) return { user_id: null, name: UNKNOWN_USER_NAME, status: "unknown" as const };
	return { user_id: userId, name, status: "member" as const };
}

export type UserLabel = ReturnType<typeof userLabel>;
