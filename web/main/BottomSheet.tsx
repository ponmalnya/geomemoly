import { type ReactNode, useRef } from "react";

/**
 * スマホのボトムシート（S①）。地図の下に並べて置く（地図の上に重ねない）。
 *   閉じているとき：collapsed（カルーセルと選択中のピン名）
 *   開いているとき：expanded（ピンの詳細）。高さは画面の 6 割まで、中はスクロール
 * 上のつまみを押す・上下にスワイプすると開け閉めする。
 * 地図と並べているので、シートの高さが変わると地図が縮み、FAB（地図の右下）も一緒に動く。
 * 地図の帰属表記（© OpenStreetMap）もシートに隠れない
 */
type Props = {
	expanded: boolean;
	onExpandedChange: (v: boolean) => void;
	canExpand: boolean;
	collapsed: ReactNode;
	expandedContent: ReactNode;
};

export function BottomSheet({ expanded, onExpandedChange, canExpand, collapsed, expandedContent }: Props) {
	const startY = useRef<number | null>(null);
	// スワイプで開け閉めした直後の click は無視する（スワイプのあとにも click が来るので）
	const swipedAt = useRef(0);
	return (
		<section className={expanded ? "sheet expanded" : "sheet"} aria-label={expanded ? "ピンの詳細" : "ピンの一覧"}>
			<button
				type="button"
				className="sheet-handle"
				aria-label={expanded ? "詳細を閉じる" : "詳細を開く"}
				aria-expanded={expanded}
				disabled={!canExpand && !expanded}
				onClick={() => {
					if (Date.now() - swipedAt.current < 500) return;
					onExpandedChange(!expanded);
				}}
				onPointerDown={(e) => {
					startY.current = e.clientY;
				}}
				onPointerUp={(e) => {
					if (startY.current === null) return;
					const dy = e.clientY - startY.current;
					startY.current = null;
					// 少し動かしただけ（タップ）は onClick に任せる
					if (dy < -30 && canExpand) {
						swipedAt.current = Date.now();
						onExpandedChange(true);
					} else if (dy > 30) {
						swipedAt.current = Date.now();
						onExpandedChange(false);
					}
				}}
			>
				<span aria-hidden />
			</button>
			<div className="sheet-body">{expanded ? expandedContent : collapsed}</div>
		</section>
	);
}
