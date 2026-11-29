import type { ReactNode } from "react";
import type { Group, Member } from "../api/types";
import { initial } from "../format";
import { Popover } from "../ui/Popover";

// グループ名（押すと切り替えのメニュー）。extra にはメニューの下に足すもの（新しいグループ・設定など）
export function GroupSwitcher({
	groups,
	group,
	onSwitch,
	extra,
}: {
	groups: Group[];
	group: Group | null;
	onSwitch: (groupId: string) => void;
	extra?: (close: () => void) => ReactNode;
}) {
	return (
		<Popover
			buttonClass="group-switcher"
			ariaLabel="グループを切り替える"
			label={
				<>
					<span className="group-name">{group?.group_name ?? "グループなし"}</span>
					<span aria-hidden> ▾</span>
				</>
			}
		>
			{(close) => (
				<div className="menu">
					{groups.map((g) => (
						<button
							key={g.group_id}
							type="button"
							className={g.group_id === group?.group_id ? "menu-item on" : "menu-item"}
							onClick={() => {
								close();
								onSwitch(g.group_id);
							}}
						>
							{g.group_name}
						</button>
					))}
					{extra?.(close)}
				</div>
			)}
		</Popover>
	);
}

// メンバーのアイコン（頭文字の丸）。多いときは先頭の数人と「+N」
export function MemberAvatars({ members, max = 5, onClick }: { members: Member[]; max?: number; onClick?: () => void }) {
	const shown = members.slice(0, max);
	const rest = members.length - shown.length;
	const body = (
		<>
			{shown.map((m) => (
				<span key={m.user_id} className={m.is_host ? "avatar host" : "avatar"} title={m.name}>
					{initial(m.name)}
				</span>
			))}
			{rest > 0 && <span className="avatar more">+{rest}</span>}
		</>
	);
	return onClick ? (
		<button type="button" className="avatars" aria-label={`メンバー ${members.length} 人`} onClick={onClick}>
			{body}
		</button>
	) : (
		<span className="avatars" aria-label={`メンバー ${members.length} 人`}>
			{body}
		</span>
	);
}
