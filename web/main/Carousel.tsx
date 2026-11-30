import { useEffect, useRef } from "react";
import type { PinSummary } from "../api/types";
import { yearMonth } from "../format";

/**
 * 地図の下のカルーセル（サムネのカード）。
 *   - 横にスライドして止まったところ（真ん中のカード）のピンを選ぶ → 地図がそのピンへ動く
 *   - カードを押すと、そのピンを選んで詳細を開く
 *   - 前へ / 次へ（端までいったら反対側に回る）
 *   - 選択中のピンが外から変わったら（マーカーを押したなど）、そのカードが真ん中に来るように動かす
 */
type Props = {
	pins: PinSummary[];
	selectedId: string | null;
	onSlide: (pinId: string) => void;
	onOpen: (pinId: string) => void;
	emptyText: string;
	compact?: boolean;
};

export function Carousel({ pins, selectedId, onSlide, onOpen, emptyText, compact = false }: Props) {
	const stripRef = useRef<HTMLDivElement>(null);
	const timer = useRef<number | undefined>(undefined);
	// こちらから動かした直後（scrollIntoView）は、スクロールが止まっても選び直さない。
	// 動かす必要がなかったときはスクロールが起きないので、フラグではなく時刻で持つ
	const programmaticUntil = useRef(0);
	// タイマーの中から最新の onSlide を呼ぶため。描いている最中には書き換えず、描いたあとに入れ直す
	const latestOnSlide = useRef(onSlide);
	useEffect(() => {
		latestOnSlide.current = onSlide;
	});

	const index = pins.findIndex((p) => p.pin_id === selectedId);

	// 選択中のカードを真ん中へ
	useEffect(() => {
		if (!selectedId) return;
		const card = stripRef.current?.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(selectedId)}"]`);
		if (!card) return;
		programmaticUntil.current = Date.now() + 900;
		card.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
	}, [selectedId, pins]);

	// スクロールが 150ms 止まったら真ん中のカードを選ぶ（scrollend は古い Safari にないので使わない）
	function onScroll() {
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => {
			if (Date.now() < programmaticUntil.current) return;
			const strip = stripRef.current;
			if (!strip) return;
			const box = strip.getBoundingClientRect();
			const center = box.left + box.width / 2;
			let best: HTMLElement | null = null;
			let bestDist = Infinity;
			for (const card of strip.querySelectorAll<HTMLElement>("[data-pin-id]")) {
				const r = card.getBoundingClientRect();
				const d = Math.abs(r.left + r.width / 2 - center);
				if (d < bestDist) {
					best = card;
					bestDist = d;
				}
			}
			const id = best?.dataset.pinId;
			if (id) latestOnSlide.current(id);
		}, 150);
	}

	const step = (delta: number) => {
		if (pins.length === 0) return;
		const from = index < 0 ? (delta > 0 ? -1 : 0) : index;
		const next = (from + delta + pins.length) % pins.length;
		onSlide(pins[next].pin_id);
	};

	return (
		<section className={compact ? "carousel compact" : "carousel"} aria-label="ピンの一覧">
			<div className="carousel-head">
				<span>
					<strong>{pins.length} 件</strong>
					{pins.length > 0 && <span className="muted">　スライドして場所へ移動</span>}
				</span>
				<span className="spacer" />
				<button type="button" className="icon" aria-label="前へ" onClick={() => step(-1)} disabled={pins.length === 0}>
					‹
				</button>
				<button type="button" className="icon" aria-label="次へ" onClick={() => step(1)} disabled={pins.length === 0}>
					›
				</button>
			</div>
			{pins.length === 0 ? (
				<p className="muted carousel-empty">{emptyText}</p>
			) : (
				<div className="carousel-strip" ref={stripRef} onScroll={onScroll}>
					{pins.map((pin) => (
						<button
							key={pin.pin_id}
							type="button"
							data-pin-id={pin.pin_id}
							className={pin.pin_id === selectedId ? "pin-card active" : "pin-card"}
							aria-current={pin.pin_id === selectedId}
							onClick={() => onOpen(pin.pin_id)}
						>
							{pin.thumbnail_url ? (
								<img src={pin.thumbnail_url} alt="" loading="lazy" />
							) : (
								<span className="noimg" aria-hidden>
									📍
								</span>
							)}
							<span className="pin-card-title">{pin.title}</span>
							<span className="muted pin-card-date">{yearMonth(pin.visit_date)}</span>
						</button>
					))}
				</div>
			)}
		</section>
	);
}
