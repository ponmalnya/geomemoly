import { type FormEvent, useState } from "react";
import { api, errorMessage } from "../api/client";
import type { Me } from "../api/types";
import { useApp } from "../AppContext";
import { useConfirm } from "../ui/ConfirmDialog";
import { Overlay } from "../ui/Overlay";
import { useToast } from "../ui/Toast";

// 表示名の変更と退会
export function AccountScreen({ onClose }: { onClose: () => void }) {
	const toast = useToast();
	const confirm = useConfirm();
	const { me, setMe } = useApp();
	const [name, setName] = useState(me.name);

	async function submit(e: FormEvent) {
		e.preventDefault();
		try {
			setMe(await api<Me>("PATCH", "/api/me", { name }));
			toast("表示名を変えました");
			onClose();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	async function withdraw() {
		const ok = await confirm({
			message:
				"退会しますか？\n\n" +
				"・入っているグループを全部抜けます（オーナーのグループは入った順で次の人に引き継ぎ、最後の 1 人のグループは解散されて中身が全部消えます）\n" +
				"・残るピンの作成者は「退会済みユーザー」になります\n" +
				"・元には戻せません",
			confirmLabel: "退会する",
			wait: true,
		});
		if (!ok) return;
		try {
			await api("DELETE", "/api/me");
			location.reload(); // 表示名の登録画面に戻る
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	return (
		<Overlay title="アカウント" onClose={onClose}>
			<p className="muted small">{me.mail_address}</p>
			<form className="settings-section" onSubmit={submit}>
				<label className="field">
					<span>表示名（30 文字まで）</span>
					<span className="row nowrap">
						<input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required autoComplete="nickname" />
						<button type="submit" className="primary" disabled={name.trim() === me.name}>
							保存
						</button>
					</span>
				</label>
			</form>
			<section className="settings-section">
				<h2>退会</h2>
				<button type="button" className="danger" onClick={withdraw}>
					退会する
				</button>
			</section>
		</Overlay>
	);
}
