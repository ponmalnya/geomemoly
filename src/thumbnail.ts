/**
 * 写真の R2 キーと、フロントに返す表紙（サムネ）の URL。
 *
 * キー：groups/<group_id>/pins/<pin_id>/<ランダムな id>.<拡張子>
 *   - グループの接頭辞で並べてあるので、解散したグループの画像は "groups/<group_id>/" で list して消せる（#8）
 *   - 差し替えのたびに新しいキーにする（上書きしない）。DB を書き換えてから古いキーを消すので、
 *     途中で失敗しても「DB が指しているのに R2 にない」状態にはならない
 *
 * URL：/api/groups/<group_id>/pins/<pin_id>/thumbnail?v=<ランダムな id>
 *   - R2 のキーそのものは返さない。v は差し替えたら変わるので、ブラウザのキャッシュが古い画像を出さない
 */
export const photoKey = (groupId: string, pinId: string, ext: string) =>
	`groups/${groupId}/pins/${pinId}/${crypto.randomUUID()}.${ext}`;

export const groupImagePrefix = (groupId: string) => `groups/${groupId}/`;

export function thumbnailUrl(groupId: string, pinId: string, key: string | null): string | null {
	if (key === null) return null;
	const file = key.slice(key.lastIndexOf("/") + 1);
	const v = file.slice(0, file.lastIndexOf("."));
	return `/api/groups/${groupId}/pins/${pinId}/thumbnail?v=${v}`;
}
