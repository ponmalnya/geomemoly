import { useApp } from "./AppContext";

/**
 * ログイン・登録が済んだあとの画面。
 * #22 では土台だけ（グループの切り替えまで）。地図・カルーセルなどは #23 以降で入れる
 */
export function MainScreen() {
	const { me, groups, group, switchGroup } = useApp();
	return (
		<div className="app">
			<header className="topbar">
				<strong className="brand">geomemoly</strong>
				{groups.length > 0 ? (
					<select aria-label="グループ" value={group?.group_id ?? ""} onChange={(e) => switchGroup(e.target.value)}>
						{groups.map((g) => (
							<option key={g.group_id} value={g.group_id}>
								{g.group_name}
							</option>
						))}
					</select>
				) : (
					<span className="muted">グループなし</span>
				)}
				<div className="spacer" />
				<span>{me.name}</span>
			</header>
			<main className="center-screen muted">地図はここに入る（#23）</main>
		</div>
	);
}
