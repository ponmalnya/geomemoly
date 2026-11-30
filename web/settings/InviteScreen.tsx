import type { Group } from "../api/types";
import { Overlay } from "../ui/Overlay";
import { InviteSection } from "./sections";

/**
 * グループに招待（#57）。グループの設定とは分けて、上のバー（PC）・グループ名のメニュー（スマホ）から開く。
 * 招待するのは開いているグループだけ（グループは選ばせない）。
 * 中身はメールで招待と、招待中の人（取り消し）。招待しても参加するまではメンバーは変わらないので、地図の画面は取り直さない
 */
export function InviteScreen({ group, onClose }: { group: Group; onClose: () => void }) {
	return (
		<Overlay title="グループに招待" onClose={onClose}>
			<p>
				招待するグループ：<strong>{group.group_name}</strong>
			</p>
			<p className="muted small">招待された人は、このグループのピンだけ見られます。</p>
			<InviteSection group={group} />
		</Overlay>
	);
}
