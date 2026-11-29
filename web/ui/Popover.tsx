import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * ボタンを押すと下に開く小さな箱（メニュー）。外を押す・Esc で閉じる。
 * children に関数を渡すと close を受け取れる
 */
type Props = {
	label: ReactNode;
	buttonClass?: string;
	ariaLabel?: string;
	align?: "left" | "right";
	// 上に開く（画面の下にあるボタン用）
	up?: boolean;
	children: (close: () => void) => ReactNode;
};

export function Popover({ label, buttonClass, ariaLabel, align = "left", up = false, children }: Props) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (!ref.current?.contains(e.target as Node)) setOpen(false);
		};
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
		document.addEventListener("pointerdown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);
	return (
		<div className="popover-wrap" ref={ref}>
			<button type="button" className={buttonClass} aria-label={ariaLabel} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
				{label}
			</button>
			{open && <div className={`popover ${align}${up ? " up" : ""}`}>{children(() => setOpen(false))}</div>}
		</div>
	);
}
