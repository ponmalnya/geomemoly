import { useState } from "react";
import { useApp } from "../AppContext";
import { Overlay } from "../ui/Overlay";
import { CreateGroupForm } from "./CreateGroupForm";
import { DeletedPinsSection, DissolveSection, GroupNameSection, InviteSection, LeaveSection, MembersSection, TagsSection } from "./sections";

/**
 * ③ 招待・グループ設定。
 *   左：招待するグループを選ぶ（今いるグループが最初に選ばれている）＋「＋ 新しいグループ」
 *   右：グループ名／メールで招待（権限は選ばない）／招待中の人（メンバーとは分ける：本人の判断）／
 *       メンバー（オーナー / 編集できる / 閲覧のみ）／タグ／削除済みのピン／グループを抜ける／
 *       いちばん下に離して、グループを解散する（ホストのみ）
 * 招待リンクは作らない（本人の判断：公開するときに認証の差し替えと一緒にやる）
 */
export function GroupSettings({ onClose, onChanged, startCreating = false }: { onClose: () => void; onChanged: () => void; startCreating?: boolean }) {
	const { groups, group: current } = useApp();
	const [groupId, setGroupId] = useState<string | null>(current?.group_id ?? groups[0]?.group_id ?? null);
	const [creating, setCreating] = useState(startCreating || groups.length === 0);
	// 選んでいたグループがなくなったら（抜けた・解散した）先頭のグループを出す
	const group = groups.find((g) => g.group_id === groupId) ?? groups[0] ?? null;
	// 抜けた・解散したグループは一覧から消える。残りがあれば先頭、なければ「新しいグループ」
	function onGone() {
		setGroupId(null);
		setCreating(false);
	}

	return (
		<Overlay title="招待・グループの設定" onClose={onClose} wide>
			<div className="settings">
				<nav className="settings-groups" aria-label="グループ">
					<h2>グループ</h2>
					<ul className="menu">
						{groups.map((g) => (
							<li key={g.group_id}>
								<button
									type="button"
									className={g.group_id === group?.group_id && !creating ? "menu-item on" : "menu-item"}
									onClick={() => {
										setGroupId(g.group_id);
										setCreating(false);
									}}
								>
									{g.group_name}
								</button>
							</li>
						))}
					</ul>
					<button type="button" className="link" onClick={() => setCreating(true)}>
						＋ 新しいグループ
					</button>
				</nav>
				<div className="settings-main">
					{creating || !group ? (
						<section className="settings-section">
							<h2>新しいグループ</h2>
							<CreateGroupForm
								autoFocus
								onCreated={(g) => {
									setGroupId(g.group_id);
									setCreating(false);
								}}
							/>
						</section>
					) : (
						// グループを変えたら中身を作り直す（入力途中の値を持ち越さない）
						<div key={group.group_id}>
							<p className="muted small">招待された人は、このグループのピンだけ見られます。</p>
							<GroupNameSection group={group} onChanged={onChanged} />
							<InviteSection group={group} onChanged={onChanged} />
							<MembersSection group={group} onChanged={onChanged} />
							<TagsSection group={group} onChanged={onChanged} />
							<DeletedPinsSection group={group} onChanged={onChanged} />
							<LeaveSection group={group} onLeft={onGone} />
							<DissolveSection group={group} onDissolved={onGone} />
						</div>
					)}
				</div>
			</div>
		</Overlay>
	);
}
