import type { PinSummary, Place } from "../api/types";
import { visitText } from "../format";
import type { usePlaceSearch } from "./useSearch";

/**
 * 統合検索の結果（2 段）。PC の上のバーのドロップダウンと、スマホの全画面検索で共通
 *   登録した場所：入力のたびに出る（usePinSearch）。押すとそのピンを選ぶ
 *   地名（新しくピンを立てる）：検索ボタン（Enter）を押したときだけ出る（usePlaceSearch）
 */
type Props = {
	q: string;
	pins: { results: PinSummary[]; loading: boolean; error: string | null };
	places: ReturnType<typeof usePlaceSearch>;
	onPickPin: (pin: PinSummary) => void;
	onPickPlace: (place: Place) => void;
	// 地名検索のボタンの文字（スマホは「地名をもっと検索」）
	placeSearchLabel?: string;
};

export function SearchResults({ q, pins, places, onPickPin, onPickPlace, placeSearchLabel }: Props) {
	const text = q.trim();
	const placeShownFor = places.q === text && (places.results !== null || places.loading || places.error);
	return (
		<div className="search-results">
			<section>
				<h3 className="search-section-title">登録した場所</h3>
				{!text ? (
					<p className="muted small">名前・メモ・タグで探せます</p>
				) : pins.loading && pins.results.length === 0 ? (
					<p className="muted small">探しています…</p>
				) : pins.error ? (
					<p className="small">{pins.error}</p>
				) : pins.results.length === 0 ? (
					<p className="muted small">登録済みの場所は見つかりません</p>
				) : (
					<ul className="result-list">
						{pins.results.slice(0, 20).map((p) => (
							<li key={p.pin_id}>
								<button type="button" className="result" onClick={() => onPickPin(p)}>
									<span className="result-icon accent" aria-hidden>
										●
									</span>
									<span className="result-text">
										<strong>{p.title}</strong>
										<span className="muted small">
											{[visitText(p) || "日付なし", p.tags.map((t) => t.tag_name).join("・")].filter(Boolean).join(" · ")}
										</span>
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
			</section>
			<section>
				<h3 className="search-section-title">地名（新しくピンを立てる）</h3>
				{!placeShownFor ? (
					<button type="button" className={placeSearchLabel ? "small" : "link small"} disabled={!text} onClick={() => places.search(text)}>
						{!text ? "地名を入れて Enter で検索" : placeSearchLabel ? `${placeSearchLabel}：「${text}」` : `「${text}」を地名で検索（Enter）`}
					</button>
				) : places.loading ? (
					<p className="muted small">地名を検索しています…</p>
				) : places.error ? (
					<p className="small">{places.error}</p>
				) : places.results!.length === 0 ? (
					<p className="muted small">見つかりませんでした（住所より、名所や店の名前のほうが当たりやすいです）</p>
				) : (
					<ul className="result-list">
						{places.results!.map((r, i) => (
							<li key={`${r.latitude},${r.longitude},${i}`}>
								<button type="button" className="result" onClick={() => onPickPlace(r)}>
									<span className="result-icon" aria-hidden>
										⌖
									</span>
									<span className="result-text">
										<strong>{r.name}</strong>
										<span className="muted small">{r.display_name}</span>
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
				{placeShownFor && (
					<p className="muted tiny">
						検索：Nominatim／データ ©{" "}
						<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
							OpenStreetMap contributors
						</a>
					</p>
				)}
			</section>
		</div>
	);
}
