import { api, errorMessage } from "../api/client";
import type { MyInvite } from "../api/types";
import { useApp } from "../AppContext";
import { formatDateTime } from "../format";
import { useToast } from "../ui/Toast";

/**
 * 自分宛ての招待の一覧と「参加する」。参加したらそのグループに移る。
 * 招待の一覧は親が持つ（上のバーに件数を出すため）
 */
export function MyInvitesList({ invites, reload, onJoined }: { invites: MyInvite[]; reload: () => void; onJoined?: () => void }) {
	const toast = useToast();
	const { reloadGroups } = useApp();
	async function accept(inv: MyInvite) {
		try {
			const g = await api<{ group_id: string; group_name: string }>("POST", `/api/invites/${encodeURIComponent(inv.invite_id)}/accept`);
			toast(`「${g.group_name}」に参加しました`);
			reload();
			await reloadGroups(g.group_id);
			onJoined?.();
		} catch (err) {
			toast(errorMessage(err));
			reload();
		}
	}
	if (invites.length === 0) return <p className="muted small">自分宛ての招待はありません</p>;
	return (
		<ul className="list">
			{invites.map((inv) => (
				<li key={inv.invite_id}>
					<span className="list-main">
						<strong>{inv.group_name}</strong>
						<br />
						<span className="muted small">
							招待した人：{inv.invited_by.name}／期限：{formatDateTime(inv.expire_date)}
						</span>
					</span>
					<button type="button" className="primary small" onClick={() => accept(inv)}>
						参加する
					</button>
				</li>
			))}
		</ul>
	);
}
