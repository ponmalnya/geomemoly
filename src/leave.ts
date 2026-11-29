/**
 * グループの脱退（POST /api/groups/:groupId/leave と退会 DELETE /api/me の両方で使う）。
 *
 * 返すのは batch に入れる文の配列。呼ぶ側で db.batch([...]) に入れる（1 トランザクションになる）。
 *   1. 自分がホストで、ほかに誰かいれば、入った順（join_date → user_id）で次の人をホストにする
 *   2. 自分の members 行を消す
 *   3. 誰もいなくなったら解散（CASCADE で pins / tags / pin_tags / invites も消える）。
 *      R2 の画像は消えないので、同じ batch で dissolved_groups に記録して定期処理で消す（src/cleanup.ts）
 *
 * 「次のホスト」は SQL の中で選ぶ（JS で選んでから UPDATE すると、その間に相手が抜けたときにずれるため）。
 */
export function leaveStatements(db: D1Database, groupId: string, userId: string): D1PreparedStatement[] {
	const nextHost = `
		SELECT user_id FROM members WHERE group_id = ?1 AND user_id <> ?2
		 ORDER BY join_date, user_id LIMIT 1`;
	return [
		db
			.prepare(
				`UPDATE groups SET host_user_id = (${nextHost})
				  WHERE group_id = ?1 AND host_user_id = ?2 AND EXISTS (${nextHost})`,
			)
			.bind(groupId, userId),
		db.prepare("DELETE FROM members WHERE group_id = ?1 AND user_id = ?2").bind(groupId, userId),
		db
			.prepare(
				`INSERT OR IGNORE INTO dissolved_groups (group_id)
				 SELECT group_id FROM groups WHERE group_id = ?1 AND NOT EXISTS (SELECT 1 FROM members WHERE group_id = ?1)`,
			)
			.bind(groupId),
		db
			.prepare("DELETE FROM groups WHERE group_id = ?1 AND NOT EXISTS (SELECT 1 FROM members WHERE group_id = ?1)")
			.bind(groupId),
	];
}

// 解散（DELETE /api/groups/:groupId）で使う。記録してから消す
export function dissolveStatements(db: D1Database, groupId: string): D1PreparedStatement[] {
	return [
		db.prepare("INSERT OR IGNORE INTO dissolved_groups (group_id) SELECT group_id FROM groups WHERE group_id = ?").bind(groupId),
		db.prepare("DELETE FROM groups WHERE group_id = ?").bind(groupId),
	];
}
