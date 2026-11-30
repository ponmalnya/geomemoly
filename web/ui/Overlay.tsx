import { type ReactNode, useEffect } from "react";

/**
 * 画面の上に重ねて開く全画面の箱（グループに招待、グループの設定、アカウント、自分宛ての招待）。
 * PC では真ん中に幅を絞って出し、スマホでは全画面。Esc・「閉じる」で閉じる
 */
export function Overlay({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);
	return (
		<div className="overlay" role="dialog" aria-modal="true" aria-label={title}>
			<div className={wide ? "overlay-box wide" : "overlay-box"}>
				<header className="overlay-head">
					<h1>{title}</h1>
					<span className="spacer" />
					<button type="button" onClick={onClose}>
						閉じる
					</button>
				</header>
				<div className="overlay-body">{children}</div>
			</div>
		</div>
	);
}
