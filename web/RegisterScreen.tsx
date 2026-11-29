import { type FormEvent, useState } from "react";
import { ApiError, api, errorMessage } from "./api/client";
import type { Me } from "./api/types";
import { useToast } from "./ui/Toast";

/**
 * 初回の表示名登録（GET /api/me が 404 not_registered のとき）。
 * API はステータスを返すだけで、画面をここに移すのはフロント（本人の判断）
 */
export function RegisterScreen({ onRegistered }: { onRegistered: (me: Me) => Promise<void> }) {
	const toast = useToast();
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		try {
			let me: Me;
			try {
				me = await api<Me>("POST", "/api/me", { name });
			} catch (err) {
				// 別のタブで先に登録していたら 409。そのときは取り直して先に進む
				if (!(err instanceof ApiError && err.code === "already_registered")) throw err;
				me = await api<Me>("GET", "/api/me");
			}
			await onRegistered(me);
		} catch (err) {
			toast(errorMessage(err));
			setBusy(false);
		}
	}

	return (
		<div className="center-screen">
			<form className="card-panel" onSubmit={submit}>
				<h1>ようこそ</h1>
				<p>はじめに、グループの人に見える表示名を入れてください（30 文字まで。あとで変えられます）</p>
				<label className="field">
					<span>表示名</span>
					<input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required autoComplete="nickname" autoFocus />
				</label>
				<button type="submit" className="primary" disabled={busy}>
					はじめる
				</button>
			</form>
		</div>
	);
}
