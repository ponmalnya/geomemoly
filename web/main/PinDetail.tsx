import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ApiError, api, errorMessage, groupPath } from "../api/client";
import type { Group, PinDetail as Pin } from "../api/types";
import { formatDateTime, visitText } from "../format";
import { HeicError, toUploadImage } from "../photo";
import { uploadThumbnail } from "../pin/thumbnail";
import { useConfirm } from "../ui/ConfirmDialog";
import { useToast } from "../ui/Toast";

/**
 * ピンの詳細（PC は地図の上に重なるパネル、スマホはボトムシートの中身）。
 * サムネ／名前／訪問日／タグ／メモ／登録：作成者／編集する・削除
 * 座標（緯度経度）はここには出さない。登録・編集の画面だけに出す（#42）
 *
 * 写真がないピンも、サムネの枠は同じ大きさで出す（カルーセルの空の枠と同じ見た目）。
 * 編集の権限があれば、その枠が「サムネイルを追加」のボタンになる（#41 の仮決め）：
 *   押したその場で写真を選ぶ画面を開き、選んだら登録・編集の画面と同じように縮めて EXIF を消してから送る。
 *   登録・編集の画面は開かない。写真の撮影日時・位置情報は使わない（立ててあるピンの場所や日付は変えない）
 */
type Props = {
	group: Group;
	pinId: string;
	// 一覧を取り直したときなどに増やすと、詳細も取り直す
	reloadKey?: number;
	onEdit?: (pin: Pin) => void;
	onDeleted: () => void;
	onGone: () => void;
	// 「サムネイルを追加」で送れたとき（一覧を取り直して、カルーセルにも出す）
	onThumbnailAdded?: () => void;
	footer?: React.ReactNode;
};

export function PinDetail({ group, pinId, reloadKey = 0, onEdit, onDeleted, onGone, onThumbnailAdded, footer }: Props) {
	const toast = useToast();
	const confirm = useConfirm();
	const [loaded, setLoaded] = useState<Pin | null>(null);
	// 別のピンに切り替えた直後は、前のピンの詳細を出さない（届くまで「読み込み中」）。
	// 同じピンを取り直しているあいだは、前の中身を出したまま
	const pin = loaded?.pin_id === pinId ? loaded : null;
	const fileRef = useRef<HTMLInputElement>(null);
	// サムネを送っている最中のピン。送っているあいだに別のピンへ切り替えても、そちらは「送信中」にしない
	const [uploadingFor, setUploadingFor] = useState<string | null>(null);
	// HEIC を JPEG にできなかったピン。「サムネイルを追加」の枠の中にその旨を出す（別のピンでは出さない）
	const [heicFailedFor, setHeicFailedFor] = useState<string | null>(null);

	// onGone は親が描くたびに作り直すので、依存に入れると取り直しが続く。
	// useEffectEvent で包んで、取り直さずに最新の onGone を呼ぶ
	const gone = useEffectEvent(onGone);

	useEffect(() => {
		let alive = true;
		api<Pin>("GET", groupPath(group.group_id, "pins", pinId))
			.then((p) => alive && setLoaded(p))
			.catch((err) => {
				if (!alive) return;
				toast(errorMessage(err));
				if (err instanceof ApiError && err.code === "pin_not_found") gone();
			});
		return () => {
			alive = false;
		};
	}, [group.group_id, pinId, reloadKey, toast]);

	async function remove(p: Pin) {
		if (!(await confirm({ message: `「${p.title}」を削除しますか？\nしばらくの間は「削除済み」から戻せます。`, confirmLabel: "削除する" })))
			return;
		try {
			await api("DELETE", groupPath(group.group_id, "pins", p.pin_id));
			toast("削除しました");
			onDeleted();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	async function addThumbnail(p: Pin, file: File) {
		setUploadingFor(p.pin_id);
		setHeicFailedFor(null);
		try {
			// 登録・編集の画面と同じく、canvas で描き直して（EXIF・位置情報が消える）2MB 以下にしてから送る
			const blob = await toUploadImage(file);
			const saved = await uploadThumbnail(group.group_id, p.pin_id, blob);
			// 送っているあいだに別のピンの詳細が届いていたら、そちらを残す
			setLoaded((cur) => (cur === null || cur.pin_id === saved.pin_id ? saved : cur));
			toast("サムネイルを追加しました");
			onThumbnailAdded?.();
		} catch (err) {
			if (err instanceof HeicError) setHeicFailedFor(p.pin_id);
			else toast(errorMessage(err));
		} finally {
			setUploadingFor(null);
		}
	}

	if (!pin) return <div className="pin-detail muted">読み込み中…</div>;
	return (
		<div className="pin-detail">
			{pin.thumbnail_url ? (
				<img className="pin-detail-thumb" src={pin.thumbnail_url} alt="" />
			) : group.me.can_edit ? (
				<>
					<button
						type="button"
						className="pin-detail-thumb noimg add"
						onClick={() => fileRef.current?.click()}
						disabled={uploadingFor === pin.pin_id}
					>
						{uploadingFor === pin.pin_id ? (
							"送っています…"
						) : heicFailedFor === pin.pin_id ? (
							<span className="photo-error">
								HEIC の写真を読み込めませんでした
								<br />
								<span className="small">JPEG にしてから、もう一度押して選んでください</span>
							</span>
						) : (
							"サムネイルを追加"
						)}
					</button>
					<input
						ref={fileRef}
						type="file"
						accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,image/*"
						hidden
						onChange={(e) => {
							const file = e.target.files?.[0];
							e.target.value = ""; // 同じ写真を選び直しても change が来るように
							if (file) addThumbnail(pin, file);
						}}
					/>
				</>
			) : (
				<div className="pin-detail-thumb noimg" aria-hidden>
					📍
				</div>
			)}
			<h2>{pin.title}</h2>
			<p className="muted">{pin.visit_date ? visitText(pin) : "訪問日なし"}</p>
			{pin.tags.length > 0 && (
				<div className="tag-list">
					{pin.tags.map((t) => (
						<span key={t.tag_id} className="badge">
							{t.tag_name}
						</span>
					))}
				</div>
			)}
			{pin.description && <p className="description">{pin.description}</p>}
			<p className="muted small">
				登録：{pin.created_by.name}（{formatDateTime(pin.create_date)}）
				{pin.updated_by && (
					<>
						<br />
						最終更新：{pin.updated_by.name}（{formatDateTime(pin.update_date)}）
					</>
				)}
			</p>
			<div className="row">
				{group.me.can_edit && onEdit && (
					<button type="button" className="primary" onClick={() => onEdit(pin)}>
						編集する
					</button>
				)}
				{group.me.can_delete && (
					<button type="button" className="danger" onClick={() => remove(pin)}>
						削除
					</button>
				)}
				{footer}
			</div>
		</div>
	);
}
