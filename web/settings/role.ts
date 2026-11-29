import type { MyPermissions } from "../api/types";

/**
 * 役割の表示（本人の判断：can_edit / can_delete / can_invite の 3 つはそのまま持ち、画面の表示だけ 3 段にする）。
 * 対応は仮決め：
 *   オーナー     … ホスト（host_user_id。全権限）
 *   編集できる   … can_edit がある
 *   閲覧のみ     … can_edit がない（削除・招待だけ持っていても「閲覧のみ」＋ 補足で出す）
 */
export function roleLabel(m: MyPermissions): "オーナー" | "編集できる" | "閲覧のみ" {
	if (m.is_host) return "オーナー";
	if (m.can_edit) return "編集できる";
	return "閲覧のみ";
}

// 3 段で表しきれない権限（削除・招待）の補足。オーナーは全部持っているので出さない
export function extraPermissions(m: MyPermissions): string[] {
	if (m.is_host) return [];
	const out: string[] = [];
	if (m.can_delete) out.push("削除もできる");
	if (m.can_invite) out.push("招待もできる");
	return out;
}
