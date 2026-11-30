import { useEffect, useEffectEvent, useState } from "react";
import { ApiError, api, errorMessage, groupPath } from "../api/client";
import type { Group, PinDetail as Pin } from "../api/types";
import { formatDateTime, visitText } from "../format";
import { useToast } from "../ui/Toast";

/**
 * ピンの詳細（PC は地図の上に重なるパネル、スマホはボトムシートの中身）。
 * サムネ／名前／訪問日／タグ／メモ／登録：作成者／編集する・削除
 */
type Props = {
	group: Group;
	pinId: string;
	// 一覧を取り直したときなどに増やすと、詳細も取り直す
	reloadKey?: number;
	onEdit?: (pin: Pin) => void;
	onDeleted: () => void;
	onGone: () => void;
	footer?: React.ReactNode;
};

export function PinDetail({ group, pinId, reloadKey = 0, onEdit, onDeleted, onGone, footer }: Props) {
	const toast = useToast();
	const [loaded, setLoaded] = useState<Pin | null>(null);
	// 別のピンに切り替えた直後は、前のピンの詳細を出さない（届くまで「読み込み中」）。
	// 同じピンを取り直しているあいだは、前の中身を出したまま
	const pin = loaded?.pin_id === pinId ? loaded : null;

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
		if (!confirm(`「${p.title}」を削除しますか？\nしばらくの間は「削除済み」から戻せます。`)) return;
		try {
			await api("DELETE", groupPath(group.group_id, "pins", p.pin_id));
			toast("削除しました");
			onDeleted();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	if (!pin) return <div className="pin-detail muted">読み込み中…</div>;
	return (
		<div className="pin-detail">
			{pin.thumbnail_url && <img className="pin-detail-thumb" src={pin.thumbnail_url} alt="" />}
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
				<br />
				{pin.latitude.toFixed(5)}, {pin.longitude.toFixed(5)}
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
