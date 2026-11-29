import { type FormEvent, useState } from "react";
import { api, errorMessage } from "../api/client";
import type { Group } from "../api/types";
import { useApp } from "../AppContext";
import { useToast } from "../ui/Toast";

// グループを作る（作った人がオーナー）。作ったらそのグループに移る
export function CreateGroupForm({ onCreated, autoFocus = false }: { onCreated?: (g: Group) => void; autoFocus?: boolean }) {
	const toast = useToast();
	const { reloadGroups } = useApp();
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		try {
			const g = await api<Group>("POST", "/api/groups", { group_name: name });
			setName("");
			await reloadGroups(g.group_id);
			toast(`「${g.group_name}」を作りました`);
			onCreated?.(g);
		} catch (err) {
			toast(errorMessage(err));
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className="create-group" onSubmit={submit}>
			<label className="field">
				<span>新しいグループの名前（50 文字まで）</span>
				<span className="row nowrap">
					<input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} required placeholder="例：家族" autoFocus={autoFocus} />
					<button type="submit" className="primary" disabled={busy}>
						作る
					</button>
				</span>
			</label>
			<p className="muted tiny">作った人がオーナーになります。タグのひな形（旅行・ごはん など）が入ります</p>
		</form>
	);
}
