import { type DragEvent, type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { api, errorMessage, groupPath } from "../api/client";
import type { Group, PinDetail, PinSummary, Place, ReversePlace, Tag } from "../api/types";
import { type LatLng, type MapHandle, MapView, type MapViewState } from "../map/MapView";
import { type Exif, fillVisitFromPhoto, readExif, toUploadImage } from "../photo";
import { usePlaceSearch } from "../search/useSearch";
import { useToast } from "../ui/Toast";

/**
 * ② ピン登録（PC：左に地図・右に入力欄）と、S③ 写真の GPS からの登録。編集もこの画面
 *
 *   投稿先：開いているグループに固定（本人の判断）
 *   場所：地名検索の結果を選ぶ / 地図をクリック（長押し）/ 写真の位置情報から提案。仮のピンはドラッグで動かせる
 *   写真：選ぶ（ドラッグ＆ドロップ・クリック）と
 *     - 撮影日時を、行った日・時刻が空なら自動で入れる（本人の判断。入力済みは上書きしない）
 *     - 位置情報があれば「写真の位置情報から場所を提案」（国土地理院で「〜 付近」）。OK か地図で調整
 *     - 送るのは canvas で描き直した画像（EXIF・位置情報は消える）
 */
export type EditorStart =
	// file：「写真から」で先に選んだ写真（S③）。写真を選ぶ画面は、ボタンを押したその場で開く必要がある
	// （スマホのブラウザは、押した操作の外から file input を開かせてくれないことがある）ので、呼ぶ側で選んでから渡す
	| { mode: "create"; location?: LatLng; title?: string; file?: File }
	| { mode: "edit"; pin: PinDetail };

type Props = {
	group: Group;
	tags: Tag[];
	pins: PinSummary[];
	start: EditorStart;
	initialView: MapViewState;
	reloadTags: () => Promise<Tag[]>;
	onCancel: () => void;
	onSaved: (pin: PinDetail, message: string) => void;
	// スマホ（#26）では地図を上に小さく出す。PC は左右
	layout?: "wide" | "narrow";
};

type PhotoSuggestion =
	| { kind: "gps"; lat: number; lng: number; place: ReversePlace | null; loading: boolean }
	| { kind: "nogps" }
	| null;

const fmt = (p: LatLng) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
const nearText = (place: ReversePlace | null, p: LatLng) => (place?.name ? `${place.name} 付近` : `${fmt(p)} 付近`);

export function PinEditor({ group, tags, pins, start, initialView, reloadTags, onCancel, onSaved, layout = "wide" }: Props) {
	const toast = useToast();
	const editing = start.mode === "edit" ? start.pin : null;
	const mapRef = useRef<MapHandle>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const placeInputRef = useRef<HTMLInputElement>(null);

	// 場所
	const [location, setLocation] = useState<LatLng | null>(
		editing ? { lat: editing.latitude, lng: editing.longitude } : start.mode === "create" ? (start.location ?? null) : null,
	);
	const [locationText, setLocationText] = useState<string | null>(
		editing ? "今の場所" : start.mode === "create" && start.title ? `${start.title}` : null,
	);
	// 場所を確定した（「この場所でOK」）あとは、検索欄をたたんで「場所：〜 ＋ 変更」だけ出す
	const [locationFolded, setLocationFolded] = useState(Boolean(editing));
	const [placeQ, setPlaceQ] = useState("");
	const places = usePlaceSearch();

	// 入力欄
	const [title, setTitle] = useState(editing?.title ?? (start.mode === "create" ? (start.title ?? "") : ""));
	const [date, setDate] = useState(editing?.visit_date ?? "");
	const [time, setTime] = useState(editing?.visit_time ?? "");
	const [description, setDescription] = useState(editing?.description ?? "");
	const [tagIds, setTagIds] = useState<string[]>(editing?.tags.map((t) => t.tag_id) ?? []);
	const [newTag, setNewTag] = useState<string | null>(null);

	// 写真（サムネ）
	const [upload, setUpload] = useState<Blob | null>(null);
	const [preview, setPreview] = useState<string | null>(editing?.thumbnail_url ?? null);
	const [removeThumb, setRemoveThumb] = useState(false);
	// 「写真から」で開いたときは、最初から読み込み中にしておく（下の effect ですぐ読み始めるので）
	const [photoBusy, setPhotoBusy] = useState(start.mode === "create" && Boolean(start.file));
	const [suggestion, setSuggestion] = useState<PhotoSuggestion>(null);
	const [dragOver, setDragOver] = useState(false);
	const [saving, setSaving] = useState(false);

	// 作った blob の URL は使い終わったら捨てる
	useEffect(
		() => () => {
			if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
		},
		[preview],
	);

	// 場所が決まったら地図をそこへ
	function moveTo(p: LatLng, text: string | null, opts: { fly?: boolean; fold?: boolean } = {}) {
		setLocation(p);
		setLocationText(text);
		if (opts.fold !== undefined) setLocationFolded(opts.fold);
		if (opts.fly !== false) mapRef.current?.flyTo(p, { zoom: 16 });
	}

	function pickPlace(r: Place) {
		moveTo({ lat: r.latitude, lng: r.longitude }, r.name);
		if (!title.trim()) setTitle(r.name.slice(0, 50));
		places.clear();
		setPlaceQ("");
	}

	async function takePhoto(file: File) {
		setPhotoBusy(true);
		try {
			let exif: Exif;
			let blob: Blob;
			try {
				exif = await readExif(file); // 描き直す前の元の写真から読む
				blob = await toUploadImage(file);
			} catch (err) {
				toast(errorMessage(err));
				return;
			}
			setUpload(blob);
			setPreview(URL.createObjectURL(blob));
			setRemoveThumb(false);

			// 撮影日時：空の欄だけ入れる
			const filled = fillVisitFromPhoto({ date, time }, exif.taken);
			if (filled.date !== date) setDate(filled.date);
			if (filled.time !== time) setTime(filled.time);

			// 場所の提案
			const g = exif.gps;
			if (!g) {
				setSuggestion(editing || location ? null : { kind: "nogps" });
				return;
			}
			if (location && Math.abs(location.lat - g.lat) < 1e-6 && Math.abs(location.lng - g.lng) < 1e-6) {
				setSuggestion(null);
				return;
			}
			setSuggestion({ kind: "gps", lat: g.lat, lng: g.lng, place: null, loading: true });
			if (!location) mapRef.current?.flyTo(g, { zoom: 16 });
			try {
				const place = await api<ReversePlace>("GET", `/api/reverse-geocode?lat=${g.lat}&lng=${g.lng}`);
				setSuggestion((s) => (s?.kind === "gps" && s.lat === g.lat && s.lng === g.lng ? { ...s, place, loading: false } : s));
			} catch {
				// 地名が引けなくても座標で提案は続ける
				setSuggestion((s) => (s?.kind === "gps" && s.lat === g.lat && s.lng === g.lng ? { ...s, loading: false } : s));
			}
		} finally {
			setPhotoBusy(false);
		}
	}

	// 「写真から」で開いたときは、その写真を読む（開いたときの 1 回だけ。
	// start は開いているあいだ変わらない。takePhoto は描くたびに変わるので useEffectEvent で包む）
	const readStartPhoto = useEffectEvent(() => {
		if (start.mode === "create" && start.file) takePhoto(start.file);
	});
	useEffect(() => {
		// eslint-disable-next-line react-hooks/set-state-in-effect -- 写真は開いたときに読み始めるしかない。最初の setPhotoBusy(true) は初期値と同じで、ほかの setState は await のあと
		readStartPhoto();
	}, []);

	function onFiles(files: FileList | null) {
		const file = files?.[0];
		if (file) takePhoto(file);
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		setDragOver(false);
		onFiles(e.dataTransfer.files);
	}

	async function createTag() {
		if (!newTag?.trim()) return;
		try {
			const tag = await api<Tag>("POST", groupPath(group.group_id, "tags"), { tag_name: newTag });
			await reloadTags();
			setTagIds((ids) => [...ids, tag.tag_id]);
			setNewTag(null);
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	async function save(e: FormEvent) {
		e.preventDefault();
		if (!location) return toast("場所を選んでください（地名で検索するか、地図をクリック）");
		if (time && !date) return toast("時刻を入れるときは日付も入れてください");
		setSaving(true);
		const pinsPath = (...rest: string[]) => groupPath(group.group_id, "pins", ...rest);
		try {
			const fields = { title, visit_date: date || null, visit_time: time || null, description };
			let saved: PinDetail;
			if (!editing) {
				saved = await api<PinDetail>("POST", pinsPath(), {
					...fields,
					latitude: location.lat,
					longitude: location.lng,
					tag_ids: tagIds,
				});
			} else {
				const moved = location.lat !== editing.latitude || location.lng !== editing.longitude;
				saved = await api<PinDetail>("PATCH", pinsPath(editing.pin_id), {
					...fields,
					...(moved ? { latitude: location.lat, longitude: location.lng } : {}),
				});
				// タグの付け替えは別の API。変えていなければ呼ばない
				const before = editing.tags.map((t) => t.tag_id).sort().join();
				if ([...tagIds].sort().join() !== before) {
					saved = await api<PinDetail>("PUT", pinsPath(editing.pin_id, "tags"), { tag_ids: tagIds });
				}
			}
			// サムネはピンを保存したあとで別に送る。失敗してもピンは保存済みなので、そう伝えて閉じる
			let message = editing ? "保存しました" : "ピンを立てました";
			try {
				if (upload) saved = await uploadThumb(pinsPath(saved.pin_id, "thumbnail"), upload, pinsPath(saved.pin_id));
				else if (removeThumb && editing?.thumbnail_url) {
					await api("DELETE", pinsPath(saved.pin_id, "thumbnail"));
				}
			} catch (err) {
				message += `。ただしサムネは変えられませんでした：${errorMessage(err)}`;
			}
			onSaved(saved, message);
		} catch (err) {
			toast(errorMessage(err));
			setSaving(false);
		}
	}

	const selectedTags = new Set(tagIds);
	const toggleTag = (id: string) =>
		setTagIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

	const otherPins = editing ? pins.filter((p) => p.pin_id !== editing.pin_id) : pins;

	return (
		<div className={`editor ${layout}`}>
			<header className="editor-head">
				<button type="button" onClick={onCancel}>
					キャンセル
				</button>
				<h1>{editing ? "ピンを編集" : "ピンを追加"}</h1>
				<span className="spacer" />
				<button type="submit" form="pin-form" className="primary" disabled={saving || photoBusy}>
					ピンを保存
				</button>
			</header>
			<div className="editor-body">
				<div className="editor-map">
					<MapView
						ref={mapRef}
						pins={otherPins}
						initialView={location ? { ...location, zoom: Math.max(initialView.zoom, 15) } : initialView}
						onMapClick={(p) => moveTo(p, "地図で選んだ場所", { fly: false })}
						// 場所が決まる前は、写真の位置情報の提案を仮のピンで見せる
						draft={location ?? (suggestion?.kind === "gps" ? { lat: suggestion.lat, lng: suggestion.lng, label: "写真の場所" } : null)}
						onDraftMove={(p) => moveTo(p, "地図で選んだ場所", { fly: false })}
					/>
					<p className="map-hint">地図をクリック（長押し）してピンを置く。ピンはドラッグで動かせます</p>
				</div>
				<form id="pin-form" className="editor-form" onSubmit={save}>
					<p className="muted small">
						投稿先：<strong>{group.group_name}</strong>
					</p>

					{/* 写真（サムネ）：ドラッグ＆ドロップかクリック */}
					<div className="field">
						<span>写真（サムネ）</span>
						<div
							className={dragOver ? "dropzone over" : "dropzone"}
							onDragOver={(e) => {
								e.preventDefault();
								setDragOver(true);
							}}
							onDragLeave={() => setDragOver(false)}
							onDrop={onDrop}
						>
							{preview && !removeThumb ? (
								<img src={preview} alt="" className="dropzone-preview" />
							) : (
								<span className="muted small">ここに写真をドラッグ＆ドロップ</span>
							)}
							<div className="row">
								<button type="button" onClick={() => fileRef.current?.click()} disabled={photoBusy}>
									{photoBusy ? "読み込み中…" : preview && !removeThumb ? "写真を変える" : "写真を選ぶ"}
								</button>
								{editing?.thumbnail_url && !upload && (
									<label className="inline small">
										<input type="checkbox" checked={removeThumb} onChange={(e) => setRemoveThumb(e.target.checked)} />
										サムネを外す
									</label>
								)}
							</div>
							<input
								ref={fileRef}
								type="file"
								accept="image/jpeg,image/png,image/webp,image/*"
								hidden
								onChange={(e) => {
									onFiles(e.target.files);
									e.target.value = ""; // 同じ写真を選び直しても change が来るように
								}}
							/>
						</div>
						<span className="muted tiny">保存するのはピンの座標だけ。写真の位置情報は削除してからアップロードします</span>
					</div>

					{suggestion?.kind === "gps" && (
						<div className="suggestion">
							<p className="small">写真の位置情報から場所を提案</p>
							<p>
								<strong>{suggestion.loading ? "地名を調べています…" : nearText(suggestion.place, suggestion)}</strong>
							</p>
							<div className="row">
								<button
									type="button"
									className="primary small"
									onClick={() => {
										moveTo(suggestion, nearText(suggestion.place, suggestion), { fold: true });
										setSuggestion(null);
									}}
								>
									この場所でOK
								</button>
								<button
									type="button"
									className="small"
									onClick={() => {
										moveTo(suggestion, nearText(suggestion.place, suggestion), { fold: false });
										setSuggestion(null);
										toast("地図のピンをドラッグして調整してください");
									}}
								>
									地図で調整
								</button>
							</div>
							<p className="muted tiny">地名：国土地理院</p>
						</div>
					)}
					{suggestion?.kind === "nogps" && (
						<div className="suggestion">
							<p className="small">この写真には位置情報がありませんでした</p>
							<div className="row">
								<button
									type="button"
									className="small"
									onClick={() => {
										setSuggestion(null);
										setLocationFolded(false);
										window.setTimeout(() => placeInputRef.current?.focus(), 0);
									}}
								>
									地名で検索
								</button>
								<button
									type="button"
									className="small"
									onClick={() => {
										setSuggestion(null);
										toast("地図をクリック（長押し）してピンを置いてください");
									}}
								>
									地図で選ぶ
								</button>
							</div>
						</div>
					)}

					{/* 場所 */}
					<div className="field">
						<span>場所</span>
						{locationFolded && location ? (
							<div className="row">
								<span>
									場所：{locationText ?? fmt(location)}
									<br />
									<span className="muted tiny">{fmt(location)}</span>
								</span>
								<span className="spacer" />
								<button type="button" className="small" onClick={() => setLocationFolded(false)}>
									変更
								</button>
							</div>
						) : (
							<>
								<div className="row nowrap">
									<input
										ref={placeInputRef}
										type="search"
										value={placeQ}
										maxLength={100}
										placeholder="場所を検索（地名・店の名前）"
										onChange={(e) => setPlaceQ(e.target.value)}
										onKeyDown={(e) => {
											if (e.key === "Enter") {
												e.preventDefault();
												places.search(placeQ);
											}
										}}
									/>
									<button type="button" onClick={() => places.search(placeQ)} disabled={!placeQ.trim()}>
										検索
									</button>
								</div>
								{places.loading && <p className="muted small">検索しています…</p>}
								{places.error && <p className="small">{places.error}</p>}
								{places.results && (
									<>
										{places.results.length === 0 ? (
											<p className="muted small">見つかりませんでした（住所より、名所や店の名前のほうが当たりやすいです）</p>
										) : (
											<ul className="result-list bordered">
												{places.results.map((r, i) => (
													<li key={`${r.latitude},${r.longitude},${i}`}>
														<button type="button" className="result" onClick={() => pickPlace(r)}>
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
										<p className="muted tiny">
											検索：Nominatim／データ ©{" "}
											<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
												OpenStreetMap contributors
											</a>
										</p>
									</>
								)}
								<p className="muted small">
									{location ? `場所：${locationText ?? "地図で選んだ場所"}（${fmt(location)}）` : "または地図をクリック（長押し）してピンを置く"}
								</p>
							</>
						)}
					</div>

					<label className="field">
						<span>場所の名前（50 文字まで）</span>
						<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={50} required placeholder="例：鎌倉の大仏" />
					</label>

					<div className="row">
						<label className="field grow">
							<span>行った日</span>
							<input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
						</label>
						<label className="field grow">
							<span>時刻（なくてもいい）</span>
							<input type="time" step={60} value={time} onChange={(e) => setTime(e.target.value)} />
						</label>
					</div>

					<div className="field">
						<span>タグ（いくつでも）</span>
						<div className="chips wrap">
							{tags.map((t) => (
								<button
									key={t.tag_id}
									type="button"
									className={selectedTags.has(t.tag_id) ? "chip flat on" : "chip flat"}
									aria-pressed={selectedTags.has(t.tag_id)}
									onClick={() => toggleTag(t.tag_id)}
								>
									{t.tag_name}
								</button>
							))}
							{newTag === null ? (
								<button type="button" className="chip flat dashed" onClick={() => setNewTag("")}>
									＋ 新しいタグ
								</button>
							) : (
								<span className="row nowrap">
									<input
										autoFocus
										value={newTag}
										maxLength={20}
										placeholder="タグ名（20 文字まで）"
										onChange={(e) => setNewTag(e.target.value)}
										onKeyDown={(e) => {
											// フォームの中なので、Enter でピンの保存に行かないように止める
											if (e.key === "Enter") {
												e.preventDefault();
												createTag();
											}
											if (e.key === "Escape") setNewTag(null);
										}}
									/>
									<button type="button" className="small primary" onClick={() => createTag()}>
										作る
									</button>
									<button type="button" className="small" onClick={() => setNewTag(null)}>
										やめる
									</button>
								</span>
							)}
						</div>
					</div>

					<label className="field">
						<span>説明・メモ（1000 文字まで）</span>
						<textarea rows={4} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
					</label>

					<div className="row editor-actions">
						<button type="button" onClick={onCancel}>
							キャンセル
						</button>
						<span className="spacer" />
						<button type="submit" className="primary" disabled={saving || photoBusy}>
							ピンを保存
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}

// サムネを送ってから、詳細を取り直して返す（thumbnail_url が新しくなるので）
async function uploadThumb(path: string, blob: Blob, detailPath: string): Promise<PinDetail> {
	await api("PUT", path, blob);
	return api<PinDetail>("GET", detailPath);
}
