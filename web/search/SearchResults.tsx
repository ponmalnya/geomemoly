import type { PinSummary, Place } from "../api/types";
import { visitText } from "../format";
import type { usePlaceSearch } from "./useSearch";

/**
 * 検索の結果の一覧。PC の上のバーのドロップダウンと、スマホの全画面検索で共通
 *   PinResults：登録した場所。入力のたびに出る（usePinSearch）。押すとそのピンを選ぶ
 *   PlaceResults：地名（新しくピンを立てる）。検索ボタン（Enter）を押したときだけ出る（usePlaceSearch）
 */

export function PinResults({
	q,
	pins,
	onPick,
}: {
	q: string;
	pins: { results: PinSummary[]; loading: boolean; error: string | null };
	onPick: (pin: PinSummary) => void;
}) {
	const text = q.trim();
	return (
		<div className="search-results">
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
							<button type="button" className="result" onClick={() => onPick(p)}>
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
		</div>
	);
}

export function PlaceResults({
	q,
	places,
	onSearch,
	onPick,
	buttonClass = "link small",
}: {
	q: string;
	places: ReturnType<typeof usePlaceSearch>;
	// まだ今の入力で検索していないときに出すボタン（Enter と同じ）
	onSearch: () => void;
	onPick: (place: Place) => void;
	buttonClass?: string;
}) {
	const text = q.trim();
	// 今の入力で検索した結果だけ出す（入力を変えたら、検索し直すまで前の結果は出さない）
	const shown = places.q === text && (places.results !== null || places.loading || places.error);
	return (
		<div className="search-results">
			{!shown ? (
				<button type="button" className={buttonClass} disabled={!text} onClick={onSearch}>
					{!text ? "地名を入れて Enter で検索" : `「${text}」を地名で検索（Enter）`}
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
							<button type="button" className="result" onClick={() => onPick(r)}>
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
			{shown && (
				<p className="muted tiny">
					検索：Nominatim／データ ©{" "}
					<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
						OpenStreetMap contributors
					</a>
				</p>
			)}
		</div>
	);
}

/**
 * スマホの全画面検索の結果（2 段）。入力欄を分けたら消す
 */
export function SearchResults({
	q,
	pins,
	places,
	onPickPin,
	onPickPlace,
}: {
	q: string;
	pins: { results: PinSummary[]; loading: boolean; error: string | null };
	places: ReturnType<typeof usePlaceSearch>;
	onPickPin: (pin: PinSummary) => void;
	onPickPlace: (place: Place) => void;
}) {
	return (
		<div>
			<section>
				<h3 className="search-section-title">登録した場所</h3>
				<PinResults q={q} pins={pins} onPick={onPickPin} />
			</section>
			<section>
				<h3 className="search-section-title">地名（新しくピンを立てる）</h3>
				<PlaceResults q={q} places={places} onSearch={() => places.search(q)} onPick={onPickPlace} buttonClass="small" />
			</section>
		</div>
	);
}
