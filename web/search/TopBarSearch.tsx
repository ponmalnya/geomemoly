import { type ReactNode, useEffect, useRef, useState } from "react";
import type { PinSummary, Place, Tag } from "../api/types";
import { PinResults, PlaceResults } from "./SearchResults";
import { usePinSearch, usePlaceSearch } from "./useSearch";

/**
 * PC の上のバーの検索。入力欄を 2 つ並べる（登録した場所 / 地名）。それぞれの下にドロップダウンで結果を出す。
 * グループを変えると地図の画面ごと作り直す（MapScreen の key）ので、入力・結果はそこで空になる
 */

// 入力欄 1 つ分。押す・打つと開き、外を押す・Esc で閉じる。children には結果を選んだときに閉じる関数を渡す
function SearchBox({
	label,
	q,
	setQ,
	onSubmit,
	children,
}: {
	label: string;
	q: string;
	setQ: (q: string) => void;
	onSubmit?: () => void;
	children: (close: () => void) => ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const boxRef = useRef<HTMLFormElement>(null);

	// 外を押したら閉じる。Tab でもう 1 つの入力欄などへ移ったときも閉じる（2 つのドロップダウンが重ならないように）
	useEffect(() => {
		if (!open) return;
		const onOutside = (e: Event) => {
			if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", onOutside);
		document.addEventListener("focusin", onOutside);
		return () => {
			document.removeEventListener("pointerdown", onOutside);
			document.removeEventListener("focusin", onOutside);
		};
	}, [open]);

	return (
		<form
			className="topbar-search"
			role="search"
			ref={boxRef}
			onSubmit={(e) => {
				e.preventDefault();
				setOpen(true);
				onSubmit?.();
			}}
		>
			<input
				type="search"
				value={q}
				maxLength={100}
				placeholder={label}
				aria-label={label}
				onFocus={() => setOpen(true)}
				onChange={(e) => {
					setQ(e.target.value);
					setOpen(true);
				}}
				onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
			/>
			{open && <div className="search-dropdown">{children(() => setOpen(false))}</div>}
		</form>
	);
}

// 登録した場所：打つたびに候補が出る（usePinSearch が 300ms 待ってから呼ぶ）
export function PinSearchBox({ groupId, tags, onPick }: { groupId: string; tags: Tag[]; onPick: (pin: PinSummary) => void }) {
	const [q, setQ] = useState("");
	const pins = usePinSearch(groupId, tags, q);
	return (
		<SearchBox label="登録した場所を検索" q={q} setQ={setQ}>
			{(close) => (
				<PinResults
					q={q}
					pins={pins}
					onPick={(p) => {
						close();
						onPick(p);
					}}
				/>
			)}
		</SearchBox>
	);
}

// 地名：Enter（ドロップダウンの検索ボタン）を押したときだけ API を呼ぶ（打つたびに呼ぶのは Nominatim の規約で禁止）
export function PlaceSearchBox({ onPick }: { onPick: (place: Place) => void }) {
	const [q, setQ] = useState("");
	const places = usePlaceSearch();
	return (
		<SearchBox label="地名を検索" q={q} setQ={setQ} onSubmit={() => places.search(q)}>
			{(close) => (
				<PlaceResults
					q={q}
					places={places}
					onSearch={() => places.search(q)}
					onPick={(r) => {
						close();
						onPick(r);
					}}
				/>
			)}
		</SearchBox>
	);
}
