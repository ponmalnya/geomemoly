import { createContext, type Ref, useContext, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { api, errorMessage } from "./api/client";
import type { Group, MyInvite, PinDetail as PinDetailType, PinSummary, Place } from "./api/types";
import { useApp } from "./AppContext";
import { BottomSheet } from "./main/BottomSheet";
import { Carousel } from "./main/Carousel";
import { Guide } from "./main/Guide";
import { PinDetail } from "./main/PinDetail";
import { TagChips } from "./main/TagChips";
import { GroupSwitcher, MemberAvatars } from "./main/TopBarParts";
import { useGroupData } from "./main/useGroupData";
import { type LatLng, type MapHandle, MapView, type MapViewState } from "./map/MapView";
import { type EditorStart, PinEditor } from "./pin/PinEditor";
import { MobileSearch } from "./search/MobileSearch";
import { PinSearchBox, PlaceSearchBox } from "./search/TopBarSearch";
import { AccountScreen } from "./settings/AccountScreen";
import { CreateGroupForm } from "./settings/CreateGroupForm";
import { GroupSettings } from "./settings/GroupSettings";
import { InviteScreen } from "./settings/InviteScreen";
import { MyInvitesList } from "./settings/MyInvites";
import { Overlay } from "./ui/Overlay";
import { GUIDE_SEEN_KEY, loadLastPin, loadString, saveLastPin, saveString } from "./storage";
import { useToast } from "./ui/Toast";
import { useLoad } from "./useLoad";
import { useIsNarrow } from "./useMedia";
import { Popover } from "./ui/Popover";

/**
 * 上のバーから開く画面（グループに招待、グループの設定、アカウント、自分宛ての招待）。
 * グループを切り替えると地図の画面は作り直す（key）ので、これらはその外側で持つ
 */
type Chrome = {
	openSettings: (opts?: { creating?: boolean }) => void;
	// 今いるグループに招待する画面。招待できる人にだけボタンを出す
	openGroupInvite: () => void;
	openAccount: () => void;
	openInvites: () => void;
	myInvites: MyInvite[];
};
const ChromeContext = createContext<Chrome | null>(null);
const useChrome = () => useContext(ChromeContext)!;

const loadMyInvites = () => api<{ invites: MyInvite[] }>("GET", "/api/invites");

type OverlayKind = { kind: "settings"; creating?: boolean } | { kind: "groupInvite" } | { kind: "account" } | { kind: "invites" } | null;

/**
 * ログイン・登録が済んだあとの画面。グループがなければ案内（作る・招待に参加する）だけ出す
 */
export function MainScreen() {
	const { group } = useApp();
	const [overlay, setOverlay] = useState<OverlayKind>(null);
	const mapScreen = useRef<MapScreenHandle>(null);
	const invites = useLoad(loadMyInvites);
	const myInvites = invites.data?.invites ?? [];

	const chrome: Chrome = {
		openSettings: (opts) => setOverlay({ kind: "settings", creating: opts?.creating }),
		openGroupInvite: () => setOverlay({ kind: "groupInvite" }),
		openAccount: () => setOverlay({ kind: "account" }),
		openInvites: () => {
			invites.reload();
			setOverlay({ kind: "invites" });
		},
		myInvites,
	};
	const close = () => setOverlay(null);

	return (
		<ChromeContext.Provider value={chrome}>
			{group ? (
				// グループが変わったら中身を作り直す（地図の位置・選択・検索などを持ち越さない）
				<MapScreen key={group.group_id} ref={mapScreen} group={group} />
			) : (
				<NoGroupScreen reloadInvites={invites.reload} />
			)}
			{overlay?.kind === "settings" && (
				// 設定画面でグループの中身（タグ・ピン・メンバー）を変えたら、地図の画面に取り直させる
				<GroupSettings onClose={close} onChanged={() => mapScreen.current?.reloadAll()} startCreating={overlay.creating} />
			)}
			{overlay?.kind === "groupInvite" && group && <InviteScreen group={group} onClose={close} />}
			{overlay?.kind === "account" && <AccountScreen onClose={close} />}
			{overlay?.kind === "invites" && (
				<Overlay title="自分宛ての招待" onClose={close}>
					<MyInvitesList invites={myInvites} reload={invites.reload} onJoined={close} />
				</Overlay>
			)}
		</ChromeContext.Provider>
	);
}

function AccountButton() {
	const { me } = useApp();
	const { openAccount } = useChrome();
	return (
		<button type="button" className="account-button" onClick={openAccount} title="アカウント（表示名の変更・退会）">
			{me.name}
		</button>
	);
}

function MyInvitesButton() {
	const { myInvites, openInvites } = useChrome();
	if (myInvites.length === 0) return null;
	return (
		<button type="button" className="invites-badge" onClick={openInvites}>
			招待 {myInvites.length}
		</button>
	);
}

function NoGroupScreen({ reloadInvites }: { reloadInvites: () => void }) {
	const { myInvites } = useChrome();
	return (
		<div className="app">
			<header className="topbar">
				<strong className="brand">geomemoly</strong>
				<div className="spacer" />
				<AccountButton />
			</header>
			<main className="center-screen">
				<div className="card-panel">
					<h1>グループがありません</h1>
					<p className="muted">グループを作るか、招待してもらってください。</p>
					<CreateGroupForm autoFocus />
					<h2>自分宛ての招待</h2>
					<MyInvitesList invites={myInvites} reload={reloadInvites} />
				</div>
			</main>
		</div>
	);
}

/**
 * ① マップ（PC）
 *   上のバー：グループ名（切り替え）／検索（登録した場所・地名の 2 つの入力欄）／メンバーのアイコン
 *   地図の上：タグのチップ。地図に重なる詳細パネル
 *   下：カルーセル（前へ / 次へ）
 *   ピンの登録・編集（② / S③）は、この画面の上に重ねて開く（閉じたら地図の位置や選択がそのまま残る）
 *
 * S① スマホ（幅 767px 以下）
 *   上：グループ名・「検索」（押すと S② 全画面検索。登録した場所・地名の 2 つの入力欄）。地図の上にタグのチップ
 *   下：ボトムシート（閉：カルーセルと選択中のピン名・「〜の詳細を見る」、開：詳細・「地図に戻る」）
 *   「ピンを追加」の丸ボタン（FAB）は地図の右下。シートの高さが変わると一緒に動く
 */
type MapScreenHandle = {
	// タグ・メンバー・ピン・詳細を取り直す（設定画面で変えたあと）
	reloadAll: () => void;
};

function MapScreen({ group, ref }: { group: Group; ref?: Ref<MapScreenHandle> }) {
	const { groups, switchGroup, me } = useApp();
	const chrome = useChrome();
	const toast = useToast();
	const data = useGroupData(group);
	const { pins, tags, tagIds, members, reloadTags, reloadMembers, reloadPins } = data;
	const mapRef = useRef<MapHandle>(null);
	// 選んでいるピンと、その詳細を開いているか
	const [selection, setSelection] = useState<{ pinId: string; open: boolean } | null>(null);
	// 編集のあとなどに増やして、詳細を取り直す
	const [detailKey, setDetailKey] = useState(0);
	// 地名検索で選んだ場所・地図を押した場所（仮のピン）。ここから「ピンを立てる」へ
	const [draft, setDraft] = useState<(LatLng & { label?: string }) | null>(null);
	// ピンの登録・編集の画面（null なら閉じている）。view は開いたときの地図の表示（同じ位置で開く）
	const [editor, setEditor] = useState<{ start: EditorStart; view: MapViewState } | null>(null);
	const canEdit = group.me.can_edit;
	const narrow = useIsNarrow();
	// スマホの全画面検索（S②）
	const [searchOpen, setSearchOpen] = useState(false);
	// 「写真から」：押したその場で写真を選ばせて、選んだら登録画面を開く（S③）
	const photoInput = useRef<HTMLInputElement>(null);
	// 使い方の説明。この端末で初めて地図の画面に入ったときに出す。閉じたら見たことにする
	const [guideOpen, setGuideOpen] = useState(() => loadString(GUIDE_SEEN_KEY) === null);
	function closeGuide() {
		saveString(GUIDE_SEEN_KEY, "1");
		setGuideOpen(false);
	}

	// グループを開いたら全部読んで、地図を合わせる。
	//   - このグループで最後に選んだピン（端末に覚えている）がまだあれば、それを選んでそこへ寄せる（詳細は閉じたまま）
	//   - なければ（覚えていない・消えた）ピンが全部入るように合わせる。消えていたら覚えているのも消す
	// グループが変わったらこの画面ごと作り直す（key）ので、開いたときの 1 回だけ走る
	const groupId = group.group_id;
	useEffect(() => {
		Promise.all([
			reloadTags(),
			reloadMembers(),
			reloadPins().then((next) => {
				if (!next) return;
				const lastId = loadLastPin(groupId);
				const last = lastId ? next.find((p) => p.pin_id === lastId) : undefined;
				if (last) {
					setSelection({ pinId: last.pin_id, open: false });
					mapRef.current?.flyTo({ lat: last.latitude, lng: last.longitude });
				} else {
					if (lastId) saveLastPin(groupId, null);
					mapRef.current?.fitPins(next);
				}
			}),
		]).catch((err) => toast(errorMessage(err)));
	}, [groupId, reloadTags, reloadMembers, reloadPins, toast]);

	const byId = (id: string) => pins.find((p) => p.pin_id === id);

	// 一覧にないピン（削除した・絞り込みで外れた・一覧がまだ届いていない）は、選んでいない扱いにする。
	// 詳細も閉じている扱い
	const selected = selection ? byId(selection.pinId) : undefined;
	const selectedId = selected?.pin_id ?? null;
	const panelOpen = Boolean(selected && selection?.open);

	// スマホでシートを開け閉めしたら、地図が縮む・伸びるので、選択中のピンが見える位置に寄せ直す。
	// 地図の大きさが変わり終わるのを待つ（250ms）。続けて開け閉めしたら、最後の 1 回だけ寄せる
	const recenterTimer = useRef<number | undefined>(undefined);
	function recenterAfterSheet(pin: Pick<PinSummary, "latitude" | "longitude"> | undefined) {
		if (!narrow || !pin) return;
		window.clearTimeout(recenterTimer.current);
		recenterTimer.current = window.setTimeout(() => mapRef.current?.flyTo({ lat: pin.latitude, lng: pin.longitude }), 250);
	}

	// 直前に選んでいたピンへ地図を戻す（登録をやめた・検索を選ばずに閉じた・仮のピンを消したとき）。
	// 選んでいるピンがなければ動かさない
	function returnToSelected() {
		if (selected) mapRef.current?.flyTo({ lat: selected.latitude, lng: selected.longitude });
	}

	function setPanelOpen(open: boolean) {
		if (open !== panelOpen) recenterAfterSheet(selected);
		setSelection((s) => s && { ...s, open });
	}

	// 選び直しても、詳細は開いたまま（open を渡すと開く）。
	// 選んだピンはグループごとに端末に覚えておく（開き直したとき、そのピンから始める）
	function selectPin(pin: Pick<PinSummary, "pin_id" | "latitude" | "longitude">, opts: { open?: boolean; fly?: boolean } = {}) {
		const open = Boolean(opts.open) || panelOpen;
		if (open !== panelOpen) recenterAfterSheet(pin);
		setSelection({ pinId: pin.pin_id, open });
		saveLastPin(groupId, pin.pin_id);
		if (opts.fly !== false) mapRef.current?.flyTo({ lat: pin.latitude, lng: pin.longitude });
	}

	// 取り直した一覧に、選んでいたピンがなければ選択を外す。
	// 外しておかないと、あとで絞り込みを戻したときに、前に選んでいたピンがまた選ばれて詳細が開く
	function dropSelectionIfGone(next: PinSummary[]) {
		setSelection((s) => (s && next.some((p) => p.pin_id === s.pinId) ? s : null));
	}

	// 登録した場所の検索結果を選んだ：タグの絞り込みは「すべて」に戻して、そのピンを選ぶ。
	// 一覧が届く前に選んでも、届いた時点で選ばれた状態になる（選択は一覧から引き直すので）
	async function pickSearchedPin(pin: PinSummary) {
		setDraft(null);
		if (tagIds.length > 0) await data.setTagIds([]);
		setSearchOpen(false);
		selectPin(pin, { open: !narrow });
	}

	// タグの絞り込みを変えた：ピンが全部入るように地図を合わせる
	async function changeTags(ids: string[]) {
		const next = await data.setTagIds(ids);
		if (!next) return;
		mapRef.current?.fitPins(next);
		dropSelectionIfGone(next);
	}

	// 中で使う関数が描くたびに変わるので、毎回作り直す（deps を渡さない）
	useImperativeHandle(ref, () => ({
		reloadAll() {
			reloadTags();
			reloadMembers();
			reloadPins().then((next) => {
				if (next) dropSelectionIfGone(next);
			});
			setDetailKey((k) => k + 1);
		},
	}));

	function openEditor(start: EditorStart) {
		setDraft(null);
		setEditor({ start, view: mapRef.current?.getView() ?? { lat: 36.5, lng: 137.5, zoom: 5 } });
	}

	async function onSaved(pin: PinDetailType, message: string) {
		setEditor(null);
		toast(message);
		setDetailKey((k) => k + 1);
		const next = await data.reloadPins();
		selectPin(pin, { open: true });
		// 絞り込み中に、タグを変えて一覧から外れたとき
		if (next) dropSelectionIfGone(next);
	}

	function pickPlace(place: Place) {
		setSearchOpen(false);
		setDraft({ lat: place.latitude, lng: place.longitude, label: place.name });
		mapRef.current?.flyTo({ lat: place.latitude, lng: place.longitude }, { zoom: 15 });
	}

	// Esc で詳細を閉じる
	const closePanel = useEffectEvent(() => setPanelOpen(false));
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) closePanel();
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

	const groupMenu = (close: () => void) => (
		<>
			<hr />
			<button
				type="button"
				className="menu-item"
				onClick={() => {
					close();
					chrome.openSettings({ creating: true });
				}}
			>
				＋ 新しいグループ
			</button>
			{narrow && group.me.can_invite && (
				<button
					type="button"
					className="menu-item"
					onClick={() => {
						close();
						chrome.openGroupInvite();
					}}
				>
					グループに招待
				</button>
			)}
			<button
				type="button"
				className="menu-item"
				onClick={() => {
					close();
					chrome.openSettings();
				}}
			>
				グループの設定
			</button>
			<button
				type="button"
				className="menu-item"
				onClick={() => {
					close();
					setGuideOpen(true);
				}}
			>
				使い方
			</button>
			{narrow && (
				<button
					type="button"
					className="menu-item"
					onClick={() => {
						close();
						chrome.openAccount();
					}}
				>
					アカウント（{me.name}）
				</button>
			)}
		</>
	);

	const detail = selected && (
		<PinDetail
			group={group}
			pinId={selected.pin_id}
			reloadKey={detailKey}
			onEdit={(pin) => openEditor({ mode: "edit", pin })}
			onDeleted={() => {
				setSelection(null);
				data.reloadPins();
			}}
			onGone={() => {
				setSelection(null);
				data.reloadPins();
			}}
			// 詳細は PinDetail が取り直し済み。カルーセルにサムネを出すため一覧だけ取り直す
			onThumbnailAdded={() => {
				data.reloadPins().catch((err) => toast(errorMessage(err)));
			}}
			footer={
				narrow && (
					<button type="button" onClick={() => setPanelOpen(false)}>
						地図に戻る
					</button>
				)
			}
		/>
	);

	const carousel = (
		<Carousel
			pins={pins}
			selectedId={selectedId}
			emptyText={emptyText}
			compact={narrow}
			onSlide={(id) => {
				const p = byId(id);
				if (p) selectPin(p);
			}}
			onOpen={(id) => {
				const p = byId(id);
				if (p) selectPin(p, { open: true });
			}}
		/>
	);

	return (
		<div className={narrow ? "app narrow" : "app"}>
			{narrow ? (
				<header className="topbar">
					<GroupSwitcher groups={groups} group={group} onSwitch={switchGroup} extra={groupMenu} />
					<button type="button" className="search-button" onClick={() => setSearchOpen(true)}>
						<span aria-hidden>⌕</span> 検索
					</button>
					<MyInvitesButton />
				</header>
			) : (
				<header className="topbar">
					<GroupSwitcher groups={groups} group={group} onSwitch={switchGroup} extra={groupMenu} />
					<PinSearchBox groupId={group.group_id} tags={tags} onPick={pickSearchedPin} onDismiss={returnToSelected} />
					<PlaceSearchBox onPick={pickPlace} onDismiss={returnToSelected} />
					<div className="spacer" />
					<MemberAvatars members={members} onClick={() => chrome.openSettings()} />
					<MyInvitesButton />
					{group.me.can_invite && (
						<button type="button" onClick={chrome.openGroupInvite}>
							グループに招待
						</button>
					)}
					<button type="button" onClick={() => chrome.openSettings()}>
						グループの設定
					</button>
					{canEdit && (
						<>
							<button type="button" onClick={() => photoInput.current?.click()}>
								写真から
							</button>
							<button type="button" className="primary" onClick={() => openEditor({ mode: "create" })}>
								＋ ピンを追加
							</button>
						</>
					)}
					<AccountButton />
				</header>
			)}
			<div className="map-area">
				<MapView
					ref={mapRef}
					pins={pins}
					selectedId={selectedId}
					onSelectPin={(id) => {
						const p = byId(id);
						if (p) selectPin(p, { open: !narrow });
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
						<button
							type="button"
							className="icon small"
							aria-label="やめる"
							onClick={() => {
								setDraft(null);
								returnToSelected();
							}}
						>
							×
						</button>
					</div>
				)}
				<div className="map-overlay-top">
					<TagChips tags={tags} selected={tagIds} onChange={changeTags} />
				</div>
				{narrow && canEdit && !draft && (
					<div className="fab-wrap">
						<Popover label="＋" buttonClass="fab" ariaLabel="ピンを追加" align="right" up>
							{(close) => (
								<div className="menu">
									<button
										type="button"
										className="menu-item"
										onClick={() => {
											close();
											photoInput.current?.click();
										}}
									>
										写真から登録
									</button>
									<button
										type="button"
										className="menu-item"
										onClick={() => {
											close();
											openEditor({ mode: "create" });
										}}
									>
										場所を選んで登録
									</button>
								</div>
							)}
						</Popover>
					</div>
				)}
				{!narrow && panelOpen && (
					<aside className="detail-panel" aria-label="ピンの詳細">
						<button type="button" className="icon close" aria-label="閉じる" onClick={() => setPanelOpen(false)}>
							×
						</button>
						{detail}
					</aside>
				)}
			</div>
			{narrow ? (
				<BottomSheet
					expanded={panelOpen}
					onExpandedChange={setPanelOpen}
					canExpand={Boolean(selectedId)}
					collapsed={
						<>
							{carousel}
							{selected && (
								<div className="sheet-selected">
									<strong>{selected.title}</strong>
									<button type="button" className="link small" onClick={() => setPanelOpen(true)}>
										{selected.title} の詳細を見る
									</button>
								</div>
							)}
						</>
					}
					expandedContent={detail}
				/>
			) : (
				carousel
			)}
			<input
				ref={photoInput}
				type="file"
				accept="image/jpeg,image/png,image/webp,image/*"
				hidden
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = ""; // 同じ写真を選び直しても change が来るように
					if (file) openEditor({ mode: "create", file });
				}}
			/>
			{searchOpen && (
				<MobileSearch
					groupId={group.group_id}
					tags={tags}
					onClose={() => {
						setSearchOpen(false);
						returnToSelected();
					}}
					onPickPin={pickSearchedPin}
					onPickPlace={pickPlace}
				/>
			)}
			{guideOpen && <Guide canEdit={canEdit} narrow={narrow} onClose={closeGuide} />}
			{editor && (
				<PinEditor
					group={group}
					tags={tags}
					pins={pins}
					start={editor.start}
					initialView={editor.view}
					reloadTags={data.reloadTags}
					onCancel={() => {
						setEditor(null);
						returnToSelected();
					}}
					onSaved={onSaved}
					layout={narrow ? "narrow" : "wide"}
				/>
			)}
		</div>
	);
}
