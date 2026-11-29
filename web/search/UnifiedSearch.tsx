import { type FormEvent, useEffect, useRef, useState } from "react";
import type { PinSummary, Place, Tag } from "../api/types";
import { SearchResults } from "./SearchResults";
import { usePinSearch, usePlaceSearch } from "./useSearch";

/**
 * PC の上のバーの統合検索。入力欄は 1 つで、開くと結果が 2 段（登録した場所 / 地名）で出る
 */
type Props = {
	groupId: string;
	tags: Tag[];
	onPickPin: (pin: PinSummary) => void;
	onPickPlace: (place: Place) => void;
};

export function UnifiedSearch({ groupId, tags, onPickPin, onPickPlace }: Props) {
	const [q, setQ] = useState("");
	const [open, setOpen] = useState(false);
	const pins = usePinSearch(groupId, tags, q);
	const places = usePlaceSearch();
	const boxRef = useRef<HTMLFormElement>(null);

	// グループが変わったら空にする
	useEffect(() => {
		setQ("");
		places.clear();
		setOpen(false);
	}, [groupId, places.clear]);

	// 外を押したら閉じる
	useEffect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", onDown);
		return () => document.removeEventListener("pointerdown", onDown);
	}, [open]);

	function submit(e: FormEvent) {
		e.preventDefault();
		setOpen(true);
		places.search(q);
	}

	return (
		<form className="unified-search" role="search" ref={boxRef} onSubmit={submit}>
			<input
				type="search"
				value={q}
				maxLength={100}
				placeholder="登録した場所・地名を検索"
				aria-label="検索"
				onFocus={() => setOpen(true)}
				onChange={(e) => {
					setQ(e.target.value);
					setOpen(true);
				}}
				onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
			/>
			{open && (
				<div className="search-dropdown">
					<SearchResults
						q={q}
						pins={pins}
						places={places}
						onPickPin={(p) => {
							setOpen(false);
							onPickPin(p);
						}}
						onPickPlace={(r) => {
							setOpen(false);
							onPickPlace(r);
						}}
					/>
				</div>
			)}
		</form>
	);
}
