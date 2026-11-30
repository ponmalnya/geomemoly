import { useState } from "react";
import type { PinSummary, Place, Tag } from "../api/types";
import { clearRecent, loadRecent, pushRecent } from "./recent";
import { PinResults, PlaceResults } from "./SearchResults";
import { usePinSearch, usePlaceSearch } from "./useSearch";

/**
 * S② 検索・全画面（スマホ）。PC と同じく入力欄を 2 つ（登録した場所 / 地名）、縦に並べて、それぞれの下に結果を出す。
 *   - 登録した場所は打つたびに候補が出る
 *   - 地名は Enter（検索ボタン）を押したときだけ API を呼ぶ
 *   - 地名の入力が空のときは「最近の地名検索」（端末に保存）を出す。地名を検索したときに覚える
 */
type Props = {
	groupId: string;
	tags: Tag[];
	onClose: () => void;
	onPickPin: (pin: PinSummary) => void;
	onPickPlace: (place: Place) => void;
};

export function MobileSearch({ groupId, tags, onClose, onPickPin, onPickPlace }: Props) {
	const [pinQ, setPinQ] = useState("");
	const [placeQ, setPlaceQ] = useState("");
	const [recent, setRecent] = useState(loadRecent);
	const pins = usePinSearch(groupId, tags, pinQ);
	const places = usePlaceSearch();

	function searchPlace(q: string) {
		if (!q.trim()) return;
		setRecent(pushRecent(q));
		places.search(q);
	}

	return (
		<div className="mobile-search" role="dialog" aria-modal="true" aria-label="検索">
			<header className="mobile-search-head">
				<button type="button" className="icon" aria-label="戻る" onClick={onClose}>
					←
				</button>
				<h1>検索</h1>
			</header>
			<div className="mobile-search-body">
				<section className="mobile-search-section">
					<h3 className="search-section-title">登録した場所</h3>
					<form role="search" onSubmit={(e) => e.preventDefault()}>
						<input
							type="search"
							value={pinQ}
							maxLength={100}
							placeholder="登録した場所を検索"
							aria-label="登録した場所を検索"
							autoFocus
							enterKeyHint="search"
							onChange={(e) => setPinQ(e.target.value)}
						/>
					</form>
					<PinResults q={pinQ} pins={pins} onPick={onPickPin} />
				</section>
				<section className="mobile-search-section">
					<h3 className="search-section-title">地名（新しくピンを立てる）</h3>
					<form
						role="search"
						onSubmit={(e) => {
							e.preventDefault();
							searchPlace(placeQ);
						}}
					>
						<input
							type="search"
							value={placeQ}
							maxLength={100}
							placeholder="地名を検索"
							aria-label="地名を検索"
							enterKeyHint="search"
							onChange={(e) => setPlaceQ(e.target.value)}
						/>
					</form>
					{!placeQ.trim() ? (
						<div className="recent">
							<div className="row">
								<h3 className="search-section-title">最近の地名検索</h3>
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
											{/* 押したらその地名で検索する（押したときだけ呼ぶので、打つたびに呼ぶことにはならない） */}
											<button
												type="button"
												className="result"
												onClick={() => {
													setPlaceQ(r);
													searchPlace(r);
												}}
											>
												<span className="result-icon" aria-hidden>
													↺
												</span>
												<span className="result-text">{r}</span>
											</button>
										</li>
									))}
								</ul>
							)}
						</div>
					) : (
						<PlaceResults q={placeQ} places={places} onSearch={() => searchPlace(placeQ)} onPick={onPickPlace} buttonClass="small" />
					)}
				</section>
			</div>
		</div>
	);
}
