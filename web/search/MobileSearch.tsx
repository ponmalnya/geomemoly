import { type FormEvent, useState } from "react";
import type { PinSummary, Place, Tag } from "../api/types";
import { clearRecent, loadRecent, pushRecent } from "./recent";
import { SearchResults } from "./SearchResults";
import { usePinSearch, usePlaceSearch } from "./useSearch";

/**
 * S② 検索・全画面（スマホ）。PC の統合検索と同じ 2 段（登録した場所 / 地名）。
 *   - 地名は「地名をもっと検索」（Enter）を押したときだけ API を呼ぶ
 *   - 入力が空のときは「最近の検索」（端末に保存）を出す。結果を選んだとき・地名を検索したときに覚える
 */
type Props = {
	groupId: string;
	tags: Tag[];
	onClose: () => void;
	onPickPin: (pin: PinSummary) => void;
	onPickPlace: (place: Place) => void;
};

export function MobileSearch({ groupId, tags, onClose, onPickPin, onPickPlace }: Props) {
	const [q, setQ] = useState("");
	const [recent, setRecent] = useState(loadRecent);
	const pins = usePinSearch(groupId, tags, q);
	const places = usePlaceSearch();

	function submit(e: FormEvent) {
		e.preventDefault();
		if (!q.trim()) return;
		setRecent(pushRecent(q));
		places.search(q);
	}

	return (
		<div className="mobile-search" role="dialog" aria-modal="true" aria-label="検索">
			<form className="mobile-search-head" role="search" onSubmit={submit}>
				<button type="button" className="icon" aria-label="戻る" onClick={onClose}>
					←
				</button>
				<input
					type="search"
					value={q}
					maxLength={100}
					placeholder="登録した場所・地名を検索"
					aria-label="検索"
					autoFocus
					enterKeyHint="search"
					onChange={(e) => setQ(e.target.value)}
				/>
			</form>
			<div className="mobile-search-body">
				{!q.trim() ? (
					<section className="recent">
						<div className="row">
							<h3 className="search-section-title">最近の検索</h3>
							<span className="spacer" />
							{recent.length > 0 && (
								<button type="button" className="link small" onClick={() => setRecent(clearRecent())}>
									消す
								</button>
							)}
						</div>
						{recent.length === 0 ? (
							<p className="muted small">まだありません（この端末にだけ残ります）</p>
						) : (
							<ul className="result-list">
								{recent.map((r) => (
									<li key={r}>
										<button type="button" className="result" onClick={() => setQ(r)}>
											<span className="result-icon" aria-hidden>
												↺
											</span>
											<span className="result-text">{r}</span>
										</button>
									</li>
								))}
							</ul>
						)}
					</section>
				) : (
					<SearchResults
						q={q}
						pins={pins}
						places={places}
						placeSearchLabel="地名をもっと検索"
						onPickPin={(p) => {
							setRecent(pushRecent(q));
							onPickPin(p);
						}}
						onPickPlace={(r) => {
							setRecent(pushRecent(q));
							onPickPlace(r);
						}}
					/>
				)}
			</div>
		</div>
	);
}
