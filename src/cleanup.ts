import { PIN_PHOTOS_MAX } from "../shared/limits";
import { groupImagePrefix } from "./thumbnail";
import { PIN_RESTORE_DAYS } from "./types";

/**
 * 定期処理（Cron Triggers の scheduled ハンドラから呼ぶ）。
 *
 *   1. 論理削除から PIN_RESTORE_DAYS 日を過ぎたピンを物理削除する（pin_tags / pin_photos は CASCADE）。写真も R2 から消す
 *   2. 解散したグループ（dissolved_groups）の R2 画像を接頭辞 groups/<group_id>/ で list して消し、記録を消す
 *
 * 順番はどちらも「R2 を先に消してから DB」。R2 の削除のあとで DB が失敗しても、次の回にもう一度
 * 同じものを拾って消し直せる（R2 の delete はないキーでもエラーにならない）。逆の順番だと、
 * DB を消したあとで R2 の削除に失敗した画像は、どこからも辿れなくなって残り続ける。
 *
 * 1 回で全部やりきらなくていい。Workers Free は 1 回の実行で外部への呼び出し（D1 / R2）が 50 まで
 * なので、R2 の呼び出し回数に上限（budget）を付けて、残りは次の回に回す。
 */

// R2 の delete が 1 回で消せるキーの数（https://developers.cloudflare.com/r2/api/workers/workers-api-reference/）
const R2_DELETE_MAX_KEYS = 1000;
// 1 回の実行で物理削除するピンの数。どのピンも写真が上限まであっても、R2 の delete 1 回で済む数
export const PURGE_PINS_PER_RUN = Math.floor(R2_DELETE_MAX_KEYS / PIN_PHOTOS_MAX);
// 1 回の実行で R2 を呼ぶ回数の上限（list / delete の合計）。D1 の呼び出し（最大 5 回）を足しても 50 未満にする
export const R2_CALL_BUDGET = 30;

export type CleanupResult = { purged_pins: number; deleted_images: number; cleaned_groups: number };

export async function runCleanup(env: Env, now: Date): Promise<CleanupResult> {
	const budget = { left: R2_CALL_BUDGET };
	const a = await purgeExpiredPins(env, now, budget);
	const b = await cleanDissolvedGroups(env, budget);
	return { purged_pins: a.purged, deleted_images: a.images + b.images, cleaned_groups: b.groups };
}

async function purgeExpiredPins(env: Env, now: Date, budget: { left: number }) {
	const cutoff = new Date(now.getTime() - PIN_RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString();
	const { results } = await env.DB.prepare(
		`SELECT pin_id FROM pins
		  WHERE delete_date IS NOT NULL AND delete_date < ?
		  ORDER BY delete_date LIMIT ?`,
	)
		.bind(cutoff, PURGE_PINS_PER_RUN)
		.all<{ pin_id: string }>();
	if (results.length === 0) return { purged: 0, images: 0 };

	const pinIds = JSON.stringify(results.map((r) => r.pin_id));
	const photos = await env.DB.prepare("SELECT r2_key FROM pin_photos WHERE pin_id IN (SELECT value FROM json_each(?))")
		.bind(pinIds)
		.all<{ r2_key: string }>();
	const keys = photos.results.map((r) => r.r2_key);
	if (keys.length > 0) {
		if (budget.left <= 0) return { purged: 0, images: 0 };
		budget.left--;
		await env.IMAGES.delete(keys);
	}

	// 条件をもう一度付けて消す（復元は期限内しかできないので、ここで拾ったピンが戻されることはない）
	const del = await env.DB.prepare(
		`DELETE FROM pins WHERE pin_id IN (SELECT value FROM json_each(?)) AND delete_date IS NOT NULL AND delete_date < ?`,
	)
		.bind(pinIds, cutoff)
		.run();
	return { purged: del.meta.changes, images: keys.length };
}

async function cleanDissolvedGroups(env: Env, budget: { left: number }) {
	const { results } = await env.DB.prepare("SELECT group_id FROM dissolved_groups ORDER BY dissolve_date, group_id LIMIT 50")
		.all<{ group_id: string }>();
	let images = 0;
	const cleaned: string[] = [];
	for (const { group_id } of results) {
		const prefix = groupImagePrefix(group_id);
		let done = false;
		// list は最大 1000 件ずつ。消しながら最初から list し直すので cursor は使わない
		while (budget.left >= 2) {
			budget.left--;
			const listed = await env.IMAGES.list({ prefix, limit: 1000 });
			if (listed.objects.length === 0) {
				done = true;
				break;
			}
			budget.left--;
			await env.IMAGES.delete(listed.objects.map((o) => o.key));
			images += listed.objects.length;
			if (!listed.truncated) {
				done = true;
				break;
			}
		}
		if (!done) break; // 回数を使い切った。残りは次の回
		cleaned.push(group_id);
	}
	// 消し終わったグループの記録を 1 文でまとめて消す（D1 の呼び出し回数も 50 に数えられるので、グループごとに呼ばない）
	if (cleaned.length > 0) {
		await env.DB.prepare("DELETE FROM dissolved_groups WHERE group_id IN (SELECT value FROM json_each(?))")
			.bind(JSON.stringify(cleaned))
			.run();
	}
	return { images, groups: cleaned.length };
}
