import { useCallback, useEffect, useRef, useState } from "react";
import type { Group, PinDetail as PinDetailType, PinSummary, Place } from "./api/types";
import { useApp } from "./AppContext";
import { Carousel } from "./main/Carousel";
import { PinDetail } from "./main/PinDetail";
import { TagChips } from "./main/TagChips";
import { GroupSwitcher, MemberAvatars } from "./main/TopBarParts";
import { useGroupData } from "./main/useGroupData";
import { type LatLng, type MapHandle, MapView } from "./map/MapView";
import { type EditorStart, PinEditor } from "./pin/PinEditor";
import { UnifiedSearch } from "./search/UnifiedSearch";
import { useToast } from "./ui/Toast";

/**
 * ログイン・登録が済んだあとの画面。グループがなければ案内だけ出す
 */
export function MainScreen() {
	const { group } = useApp();
	if (!group) return <NoGroupScreen />;
	// グループが変わったら中身を作り直す（地図の位置・選択・検索などを持ち越さない）
	return <MapScreen key={group.group_id} group={group} />;
}

function NoGroupScreen() {
	const { me } = useApp();
	return (
		<div className="app">
			<header className="topbar">
				<strong className="brand">geomemoly</strong>
				<div className="spacer" />
				<span>{me.name}</span>
			</header>
			<main className="center-screen">
				<p>まだどのグループにも入っていません。</p>
				<p className="muted">グループを作るか、招待してもらってください。</p>
			</main>
		</div>
	);
}

/**
 * ① マップ（PC）
 *   上のバー：グループ名（切り替え）／統合検索／メンバーのアイコン
 *   地図の上：タグのチップ。地図に重なる詳細パネル
 *   下：カルーセル（前へ / 次へ）
 *   ピンの登録・編集（② / S③）は、この画面の上に重ねて開く（閉じたら地図の位置や選択がそのまま残る）
 */
function MapScreen({ group }: { group: Group }) {
	const { groups, switchGroup } = useApp();
	const toast = useToast();
	const data = useGroupData(group);
	const { pins, tags, tagIds, members, fitKey } = data;
	const mapRef = useRef<MapHandle>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [panelOpen, setPanelOpen] = useState(false);
	// 編集のあとなどに増やして、詳細を取り直す
	const [detailKey, setDetailKey] = useState(0);
	// 地名検索で選んだ場所・地図を押した場所（仮のピン）。ここから「ピンを立てる」へ
	const [draft, setDraft] = useState<(LatLng & { label?: string }) | null>(null);
	// ピンの登録・編集の画面（null なら閉じている）
	const [editor, setEditor] = useState<EditorStart | null>(null);
	const canEdit = group.me.can_edit;

	// グループを開いたとき・絞り込みを変えたときは、ピンが全部入るように地図を合わせる
	useEffect(() => {
		if (fitKey > 0) mapRef.current?.fitPins(pins);
		// pins は fitKey と同時に変わる。pins だけ変わったとき（編集のあとなど）は合わせない
	}, [fitKey]);

	// 絞り込みを解いた直後など、一覧が届く前に選んだピンを消さないため
	const pendingSelect = useRef(false);

	// 選んでいたピンが一覧から消えたら（削除・絞り込み）選択を外す
	useEffect(() => {
		if (selectedId && !pins.some((p) => p.pin_id === selectedId) && !pendingSelect.current) {
			setSelectedId(null);
			setPanelOpen(false);
		}
	}, [pins, selectedId]);

	const selectPin = useCallback(
		(pin: Pick<PinSummary, "pin_id" | "latitude" | "longitude">, opts: { open?: boolean; fly?: boolean } = {}) => {
			setSelectedId(pin.pin_id);
			if (opts.open) setPanelOpen(true);
			if (opts.fly !== false) mapRef.current?.flyTo({ lat: pin.latitude, lng: pin.longitude });
		},
		[],
	);

	const byId = (id: string) => pins.find((p) => p.pin_id === id);

	// 登録した場所の検索結果を選んだ：タグの絞り込みは「すべて」に戻して、そのピンを選ぶ
	async function pickSearchedPin(pin: PinSummary) {
		setDraft(null);
		if (tagIds.length > 0) {
			pendingSelect.current = true;
			try {
				await data.setTagIds([], { fit: false });
			} finally {
				pendingSelect.current = false;
			}
		}
		selectPin(pin, { open: true });
	}

	function openEditor(start: EditorStart) {
		setDraft(null);
		setEditor(start);
	}

	async function onSaved(pin: PinDetailType, message: string) {
		setEditor(null);
		toast(message);
		setDetailKey((k) => k + 1);
		await data.reloadPins();
		selectPin(pin, { open: true });
	}

	function pickPlace(place: Place) {
		setDraft({ lat: place.latitude, lng: place.longitude, label: place.name });
		mapRef.current?.flyTo({ lat: place.latitude, lng: place.longitude }, { zoom: 15 });
	}

	// Esc で詳細を閉じる
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) setPanelOpen(false);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	const filtered = tagIds.length > 0;
	const emptyText = filtered
		? "当てはまるピンはありません"
		: group.me.can_edit
			? "まだピンがありません"
			: "まだピンがありません（ピンを立てるには編集の権限が要ります）";

	return (
		<div className="app">
			<header className="topbar">
				<GroupSwitcher groups={groups} group={group} onSwitch={switchGroup} />
				<UnifiedSearch groupId={group.group_id} tags={tags} onPickPin={pickSearchedPin} onPickPlace={pickPlace} />
				<div className="spacer" />
				<MemberAvatars members={members} />
				{canEdit && (
					<>
						<button type="button" onClick={() => openEditor({ mode: "create", pickPhoto: true })}>
							写真から
						</button>
						<button type="button" className="primary" onClick={() => openEditor({ mode: "create" })}>
							＋ ピンを追加
						</button>
					</>
				)}
			</header>
			<div className="map-area">
				<MapView
					ref={mapRef}
					pins={pins}
					selectedId={selectedId}
					onSelectPin={(id) => {
						const p = byId(id);
						if (p) selectPin(p, { open: true });
					}}
					draft={draft}
					onMapClick={canEdit ? (p) => setDraft({ ...p, label: undefined }) : undefined}
				/>
				{draft && canEdit && (
					<div className="draft-card">
						<span>
							{draft.label ? <strong>{draft.label}</strong> : "この場所"}
							<span className="muted small">　にピンを立てますか？</span>
						</span>
						<button
							type="button"
							className="primary small"
							onClick={() => openEditor({ mode: "create", location: { lat: draft.lat, lng: draft.lng }, title: draft.label })}
						>
							ここにピンを立てる
						</button>
						<button type="button" className="icon small" aria-label="やめる" onClick={() => setDraft(null)}>
							×
						</button>
					</div>
				)}
				<div className="map-overlay-top">
					<TagChips tags={tags} selected={tagIds} onChange={(ids) => data.setTagIds(ids)} />
				</div>
				{panelOpen && selectedId && (
					<aside className="detail-panel" aria-label="ピンの詳細">
						<button type="button" className="icon close" aria-label="閉じる" onClick={() => setPanelOpen(false)}>
							×
						</button>
						<PinDetail
							group={group}
							pinId={selectedId}
							reloadKey={detailKey}
							onEdit={(pin) => openEditor({ mode: "edit", pin })}
							onDeleted={() => {
								setPanelOpen(false);
								setSelectedId(null);
								data.reloadPins();
							}}
							onGone={() => {
								setPanelOpen(false);
								setSelectedId(null);
								data.reloadPins();
							}}
						/>
					</aside>
				)}
			</div>
			<Carousel
				pins={pins}
				selectedId={selectedId}
				emptyText={emptyText}
				onSlide={(id) => {
					const p = byId(id);
					if (p) selectPin(p);
				}}
				onOpen={(id) => {
					const p = byId(id);
					if (p) selectPin(p, { open: true });
				}}
			/>
			{editor && (
				<PinEditor
					group={group}
					tags={tags}
					pins={pins}
					start={editor}
					initialView={mapRef.current?.getView() ?? { lat: 36.5, lng: 137.5, zoom: 5 }}
					reloadTags={data.reloadTags}
					onCancel={() => setEditor(null)}
					onSaved={onSaved}
				/>
			)}
		</div>
	);
}
