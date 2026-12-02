import { type FormEvent, type ReactNode, useCallback, useState } from "react";
import { api, errorMessage, groupPath } from "../api/client";
import type { DeletedPin, Group, GroupInvite, Member, Tag } from "../api/types";
import { useApp } from "../AppContext";
import { formatDateTime, initial } from "../format";
import { useConfirm } from "../ui/ConfirmDialog";
import { useToast } from "../ui/Toast";
import { useLoad } from "../useLoad";
import { extraPermissions, roleLabel } from "./role";

/**
 * グループの設定の中身。どれも「表示しているグループ」（今いるグループとは限らない）について出す。
 * 招待（InviteSection）だけは「グループに招待」の画面（今いるグループ）で使う。
 * onChanged は、地図の画面にも関わる変更（名前・タグ・ピンの復元・メンバー）のあとに呼ぶ
 */
type SectionProps = { group: Group; onChanged: () => void };

// ---- グループ名 ----
export function GroupNameSection({ group, onChanged }: SectionProps) {
	const toast = useToast();
	const { reloadGroups } = useApp();
	const [name, setName] = useState(group.group_name);
	async function submit(e: FormEvent) {
		e.preventDefault();
		try {
			await api("PATCH", groupPath(group.group_id), { group_name: name });
			await reloadGroups();
			onChanged();
			toast("グループ名を変えました");
		} catch (err) {
			toast(errorMessage(err));
		}
	}
	return (
		<form className="settings-section" onSubmit={submit}>
			<label className="field">
				<span>グループ名（50 文字まで）</span>
				<span className="row nowrap">
					<input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} required disabled={!group.me.can_edit} />
					{group.me.can_edit && (
						<button type="submit" disabled={name.trim() === group.group_name}>
							名前を保存
						</button>
					)}
				</span>
			</label>
		</form>
	);
}

// ---- メールで招待（権限は選ばない：参加したときは閲覧のみ。本人の判断）＋ 招待中の人 ----
// 招待しても参加するまではメンバーは変わらないので、onChanged は受け取らない（招待中の人の一覧はここで取り直す）
export function InviteSection({ group }: { group: Group }) {
	const toast = useToast();
	const confirm = useConfirm();
	const [mail, setMail] = useState("");
	// 招待権限がないと API は 403 forbidden（＝グループ一覧の取り直しが走る）なので、権限があるときだけ読む
	const invites = useLoad(
		useCallback(
			() => (group.me.can_invite ? api<{ invites: GroupInvite[] }>("GET", groupPath(group.group_id, "invites")) : Promise.resolve(null)),
			[group.group_id, group.me.can_invite],
		),
	);
	if (!group.me.can_invite) return null;

	async function submit(e: FormEvent) {
		e.preventDefault();
		try {
			await api("POST", groupPath(group.group_id, "invites"), { mail_address: mail });
			setMail("");
			toast("招待を作りました");
			invites.reload();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	async function cancel(inv: GroupInvite) {
		if (!(await confirm({ message: `${inv.mail_address} への招待を取り消しますか？`, confirmLabel: "取り消す" }))) return;
		try {
			await api("DELETE", groupPath(group.group_id, "invites", inv.invite_id));
			toast("取り消しました");
			invites.reload();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	const list = invites.data?.invites ?? [];
	const pending = list.filter((i) => i.status === "pending");
	const done = list.filter((i) => i.status !== "pending");
	return (
		<section className="settings-section">
			<h2>メールアドレスで招待</h2>
			<form className="row nowrap" onSubmit={submit}>
				<input type="email" value={mail} onChange={(e) => setMail(e.target.value)} required maxLength={254} placeholder="招待する人のメールアドレス" />
				<button type="submit" className="primary">
					招待
				</button>
			</form>
			<p className="muted small">
				招待された人は参加すると閲覧のみになります（オーナーがあとから権限を変えられます）。メールは送られません。相手に伝えて、アプリを開いてもらってください（Cloudflare Access への追加は管理者が手でやります）。期限は 7 日です。
			</p>

			<h3>招待中（まだ参加していない人）</h3>
			{invites.error && <p className="small">{invites.error}</p>}
			{pending.length === 0 ? (
				<p className="muted small">いません</p>
			) : (
				<ul className="list">
					{pending.map((inv) => (
						<li key={inv.invite_id}>
							<span className="avatar pending" aria-hidden>
								✉
							</span>
							<span className="list-main">
								{inv.mail_address}
								<span className="badge">招待中・未参加</span>
								<br />
								<span className="muted small">
									招待した人：{inv.invited_by.name}／期限：{formatDateTime(inv.expire_date)}
								</span>
							</span>
							<button type="button" className="small danger" onClick={() => cancel(inv)}>
								取り消す
							</button>
						</li>
					))}
				</ul>
			)}
			{done.length > 0 && (
				<details>
					<summary className="small">参加済み・期限切れの招待（{done.length}）</summary>
					<ul className="list">
						{done.map((inv) => (
							<li key={inv.invite_id}>
								<span className="list-main">
									{inv.mail_address}
									<span className="badge">{inv.status === "accepted" ? "参加済み" : "期限切れ"}</span>
									<br />
									<span className="muted small">
										招待した人：{inv.invited_by.name}／期限：{formatDateTime(inv.expire_date)}
									</span>
								</span>
								{inv.status === "expired" && (
									<button type="button" className="small danger" onClick={() => cancel(inv)}>
										取り消す
									</button>
								)}
							</li>
						))}
					</ul>
				</details>
			)}
		</section>
	);
}

// ---- メンバー一覧（役割は オーナー / 編集できる / 閲覧のみ）、権限の編集・除外（オーナーのみ） ----
const PERMS = [
	["can_edit", "編集（ピン・タグの追加と変更）"],
	["can_delete", "削除（ピン・タグの削除、削除済みの復元）"],
	["can_invite", "招待"],
] as const;

export function MembersSection({ group, onChanged }: SectionProps) {
	const toast = useToast();
	const confirm = useConfirm();
	const { me } = useApp();
	const members = useLoad(useCallback(() => api<{ members: Member[] }>("GET", groupPath(group.group_id, "members")), [group.group_id]));
	const [openId, setOpenId] = useState<string | null>(null);

	async function setPerm(m: Member, key: (typeof PERMS)[number][0], value: boolean) {
		try {
			await api("PATCH", groupPath(group.group_id, "members", m.user_id), { [key]: value });
			toast(`${m.name} の権限を変えました`);
			members.reload();
			onChanged();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	async function remove(m: Member) {
		const ok = await confirm({
			message: `${m.name} をグループから外しますか？（ピンは残り、作成者は「不明ユーザー」になります）`,
			confirmLabel: "外す",
			wait: true,
		});
		if (!ok) return;
		try {
			await api("DELETE", groupPath(group.group_id, "members", m.user_id));
			toast(`${m.name} を外しました`);
			members.reload();
			onChanged();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	const list = members.data?.members ?? [];
	return (
		<section className="settings-section">
			<h2>メンバー（{list.length} 人）</h2>
			{members.error && <p className="small">{members.error}</p>}
			<ul className="list">
				{list.map((m) => {
					const editable = group.me.is_host && !m.is_host;
					const extra = extraPermissions(m);
					return (
						<li key={m.user_id} className="member-row">
							<span className={m.is_host ? "avatar host" : "avatar"} aria-hidden>
								{initial(m.name)}
							</span>
							<span className="list-main">
								{m.name}
								{m.user_id === me.user_id && <span className="muted">（自分）</span>}
								<br />
								<span className="role">{roleLabel(m)}</span>
								{extra.length > 0 && <span className="muted small">（{extra.join("・")}）</span>}
							</span>
							{editable && (
								<span className="row">
									<button type="button" className="small" aria-expanded={openId === m.user_id} onClick={() => setOpenId(openId === m.user_id ? null : m.user_id)}>
										権限
									</button>
									<button type="button" className="small danger" onClick={() => remove(m)}>
										外す
									</button>
								</span>
							)}
							{editable && openId === m.user_id && (
								<div className="perm-editor">
									{PERMS.map(([key, text]) => (
										<label key={key} className="inline small">
											<input type="checkbox" checked={m[key]} onChange={(e) => setPerm(m, key, e.target.checked)} />
											{text}
										</label>
									))}
								</div>
							)}
						</li>
					);
				})}
			</ul>
			<p className="muted tiny">オーナーは全部の権限を持ちます。「編集できる」はピン・タグの追加と変更ができる人、「閲覧のみ」は見るだけの人です。</p>
		</section>
	);
}

// ---- タグの管理（作成・名前変更：編集権限、削除：削除権限） ----
export function TagsSection({ group, onChanged }: SectionProps) {
	const toast = useToast();
	const confirm = useConfirm();
	const tags = useLoad(useCallback(() => api<{ tags: Tag[] }>("GET", groupPath(group.group_id, "tags")), [group.group_id]));
	const [newName, setNewName] = useState("");
	const [names, setNames] = useState<Record<string, string>>({});
	const me = group.me;

	async function run(fn: () => Promise<unknown>, message: string) {
		try {
			await fn();
			toast(message);
			await tags.reload();
			onChanged();
			return true;
		} catch (err) {
			toast(errorMessage(err));
			return false;
		}
	}

	const list = tags.data?.tags ?? [];
	return (
		<section className="settings-section">
			<h2>タグ</h2>
			<p className="muted small">グループの全員で共通のタグです（20 文字まで）。全角英数は半角にそろえて保存されます</p>
			{me.can_edit && (
				<form
					className="row nowrap"
					onSubmit={async (e) => {
						e.preventDefault();
						if (await run(() => api("POST", groupPath(group.group_id, "tags"), { tag_name: newName }), "タグを作りました")) setNewName("");
					}}
				>
					<input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={20} required placeholder="新しいタグ" />
					<button type="submit" className="primary">
						作る
					</button>
				</form>
			)}
			<ul className="list">
				{list.map((t) => {
					const value = names[t.tag_id] ?? t.tag_name;
					return (
						<li key={t.tag_id}>
							<form
								className="row nowrap list-main"
								onSubmit={async (e) => {
									e.preventDefault();
									if (await run(() => api("PATCH", groupPath(group.group_id, "tags", t.tag_id), { tag_name: value }), "タグの名前を変えました")) {
										setNames(({ [t.tag_id]: _, ...rest }) => rest);
									}
								}}
							>
								<input
									value={value}
									maxLength={20}
									required
									disabled={!me.can_edit}
									aria-label="タグ名"
									onChange={(e) => setNames((n) => ({ ...n, [t.tag_id]: e.target.value }))}
								/>
								{me.can_edit && (
									<button type="submit" className="small" disabled={value.trim() === t.tag_name}>
										保存
									</button>
								)}
							</form>
							{me.can_delete && (
								<button
									type="button"
									className="small danger"
									onClick={async () => {
										const message = `タグ「${t.tag_name}」を削除しますか？\n付いているピンからも外れます（ピンは消えません）。`;
										if (!(await confirm({ message, confirmLabel: "削除する" }))) return;
										run(() => api("DELETE", groupPath(group.group_id, "tags", t.tag_id)), "タグを削除しました");
									}}
								>
									削除
								</button>
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
}

// ---- 削除済みのピン（削除権限）。戻せる期限の中のものだけ API が返す ----
export function DeletedPinsSection({ group, onChanged }: SectionProps) {
	const toast = useToast();
	const deleted = useLoad(
		useCallback(
			() =>
				group.me.can_delete
					? api<{ pins: DeletedPin[]; restore_days: number }>("GET", groupPath(group.group_id, "pins", "deleted"))
					: Promise.resolve(null),
			[group.group_id, group.me.can_delete],
		),
	);
	if (!group.me.can_delete) return null;

	async function restore(p: DeletedPin) {
		try {
			await api("POST", groupPath(group.group_id, "pins", p.pin_id, "restore"));
			toast(`「${p.title}」を戻しました`);
			deleted.reload();
			onChanged();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	const pins = deleted.data?.pins ?? [];
	return (
		<section className="settings-section">
			<h2>削除済みのピン</h2>
			<p className="muted small">削除してから {deleted.data?.restore_days ?? 7} 日以内なら戻せます。過ぎたものは自動で完全に消えます。</p>
			{deleted.error && <p className="small">{deleted.error}</p>}
			{pins.length === 0 ? (
				<p className="muted small">ありません</p>
			) : (
				<ul className="list">
					{pins.map((p) => (
						<li key={p.pin_id}>
							<span className="list-main">
								{p.title}
								<br />
								<span className="muted small">
									削除：{formatDateTime(p.delete_date)}／期限：{formatDateTime(p.restore_deadline)}
								</span>
							</span>
							<button type="button" className="small" onClick={() => restore(p)}>
								戻す
							</button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

// ---- グループを抜ける ----
export function LeaveSection({ group, onLeft }: { group: Group; onLeft: () => void }) {
	const toast = useToast();
	const confirm = useConfirm();
	const { reloadGroups } = useApp();
	// 最後の 1 人のときは、解散と同じくグループ名を打ち込ませる確認を出す
	const [confirmingLast, setConfirmingLast] = useState(false);

	/**
	 * グループを抜ける。最後の 1 人ならサーバー側で自動で解散されるので、その前にここで確認する
	 * （本人の判断：自動解散のまま、抜ける前に確認させる）。
	 * 最後の 1 人なら解散と同じ確認（グループ名を打ち込む：仮決め、#40）、そうでなければ確認のダイアログ（決めるボタンは 3 秒押せない）。
	 * 人数はボタンを押した時点で取り直す（画面を開いたあとに誰かが抜けているかもしれないので）
	 */
	async function start() {
		let count: number;
		try {
			count = (await api<{ members: Member[] }>("GET", groupPath(group.group_id, "members"))).members.length;
		} catch (err) {
			return toast(errorMessage(err));
		}
		if (count <= 1) return setConfirmingLast(true);
		const message = group.me.is_host
			? `「${group.group_name}」から抜けますか？\nオーナーは、入った順で次の人に引き継がれます。`
			: `「${group.group_name}」から抜けますか？\n自分のピンは残り、作成者は「不明ユーザー」と表示されます。`;
		if (!(await confirm({ message, confirmLabel: "抜ける", wait: true }))) return;
		await leave();
	}

	async function leave() {
		try {
			const res = await api<{ dissolved: boolean }>("POST", groupPath(group.group_id, "leave"));
			toast(res.dissolved ? "グループを抜けました（グループは解散されました）" : "グループを抜けました");
			await reloadGroups();
			onLeft();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	return (
		<section className="settings-section">
			<h2>このグループから</h2>
			{confirmingLast ? (
				<ConfirmByGroupName group={group} confirmLabel="グループを抜ける" onConfirm={leave} onCancel={() => setConfirmingLast(false)}>
					<p className="small">
						あなたが最後の 1 人なので、抜けると「{group.group_name}」は解散されます。ピン・タグ・写真・招待も全部消え、元に戻せません。
					</p>
				</ConfirmByGroupName>
			) : (
				<div className="row">
					<button type="button" className="danger" onClick={start}>
						グループを抜ける
					</button>
				</div>
			)}
		</section>
	);
}

// ---- グループ名を打ち込ませる確認（#40）----
/**
 * 取り返しのつかない操作（グループの解散と、最後の 1 人が抜ける＝自動で解散されるとき）の前に、グループ名を打ち込ませる。
 * window.confirm ではなく画面の中に出す。
 * 前後の空白だけ除いて、グループ名とそのまま同じときだけ押せる
 * （仮決め：大文字小文字・全角半角はそろえない。サーバーはグループ名の前後の空白を除いて保存するので、必ず打ち込める）
 */
function ConfirmByGroupName({
	group,
	confirmLabel,
	onConfirm,
	onCancel,
	children,
}: {
	group: Group;
	confirmLabel: string;
	onConfirm: () => Promise<void>;
	onCancel: () => void;
	children: ReactNode;
}) {
	const [typed, setTyped] = useState("");
	const [busy, setBusy] = useState(false);
	const matched = typed.trim() === group.group_name;
	async function submit(e: FormEvent) {
		e.preventDefault();
		if (!matched || busy) return;
		setBusy(true);
		try {
			await onConfirm();
		} finally {
			setBusy(false);
		}
	}
	return (
		<form onSubmit={submit}>
			{children}
			<label className="field">
				<span>確認のため、グループ名「{group.group_name}」を入力してください</span>
				<input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
			</label>
			<div className="row">
				<button type="submit" className="danger" disabled={!matched || busy}>
					{confirmLabel}
				</button>
				<button type="button" onClick={onCancel} disabled={busy}>
					やめる
				</button>
			</div>
		</form>
	);
}

// ---- グループを解散する（ホストのみ）----
// 取り返しがつかないので、ほかの操作と離して設定画面のいちばん下に置く（本人の判断）。
// 押すと、その場に説明とグループ名の入力欄を出し、名前が合ったときだけ解散できる
export function DissolveSection({ group, onDissolved }: { group: Group; onDissolved: () => void }) {
	const toast = useToast();
	const { reloadGroups } = useApp();
	const [confirming, setConfirming] = useState(false);

	async function dissolve() {
		try {
			await api("DELETE", groupPath(group.group_id));
			toast("グループを解散しました");
			await reloadGroups();
			onDissolved();
		} catch (err) {
			toast(errorMessage(err));
		}
	}

	if (!group.me.is_host) return null;
	return (
		<section className="settings-section danger-zone">
			<h2>危険な操作</h2>
			{confirming ? (
				<ConfirmByGroupName group={group} confirmLabel="グループを解散する" onConfirm={dissolve} onCancel={() => setConfirming(false)}>
					<p className="small">
						「{group.group_name}」を解散すると、メンバー全員のピン・タグ・写真・招待が全部消えます。元に戻せません。
					</p>
				</ConfirmByGroupName>
			) : (
				<button type="button" className="danger" onClick={() => setConfirming(true)}>
					グループを解散する
				</button>
			)}
		</section>
	);
}
