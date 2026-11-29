import { api, groupPath } from "./api.js";
import { $, closeModal, formatDateTime, h, openModal, toast } from "./dom.js";
import { openGroupSettings, settingsSections } from "./groups.js";
import { hooks } from "./state.js";

/**
 * 招待
 *   - 招待する側（招待権限）：グループの設定画面の「招待」欄で、作成・一覧・取り消し
 *   - 招待された側：右上の「招待」ボタン（自分宛てがあるときだけ出る）で一覧を見て、受諾する
 * メールは送らない。相手がアプリを開けるように、Cloudflare Access への追加は管理者が手でやる（決定事項）
 */

const STATUS = { pending: "未参加", accepted: "参加済み", expired: "期限切れ" };

// グループの設定画面に足す欄
settingsSections.push((g) => {
	if (!g.me.can_invite) return null;
	const box = h("div", {}, h("h3", {}, "招待"), h("p", { class: "muted" }, "読み込み中…"));
	renderGroupInvites(g, box);
	return box;
});

async function renderGroupInvites(g, box) {
	let invites;
	try {
		({ invites } = await api("GET", groupPath(g.group_id, "invites")));
	} catch (err) {
		box.replaceChildren(h("h3", {}, "招待"), h("p", {}, err.message));
		return;
	}
	const mail = h("input", { type: "email", required: true, maxlength: 254, placeholder: "招待する人のメールアドレス" });
	const form = h(
		"form",
		{
			class: "row grow",
			onsubmit: async (e) => {
				e.preventDefault();
				try {
					await api("POST", groupPath(g.group_id, "invites"), { mail_address: mail.value });
					toast("招待を作りました");
					await openGroupSettings();
				} catch (err) {
					toast(err.message);
				}
			},
		},
		mail,
		h("button", { type: "submit", class: "primary" }, "招待"),
	);
	const rows = invites.map((inv) =>
		h(
			"li",
			{},
			h(
				"span",
				{},
				inv.mail_address,
				h("span", { class: "badge" }, STATUS[inv.status] ?? inv.status),
				h("br"),
				h("span", { class: "muted" }, `招待した人：${inv.invited_by.name}／期限：${formatDateTime(inv.expire_date)}`),
			),
			inv.status !== "accepted"
				? h(
						"button",
						{
							class: "small danger",
							onclick: async () => {
								if (!confirm(`${inv.mail_address} への招待を取り消しますか？`)) return;
								try {
									await api("DELETE", groupPath(g.group_id, "invites", inv.invite_id));
									toast("取り消しました");
									await openGroupSettings();
								} catch (err) {
									toast(err.message);
								}
							},
						},
						"取り消す",
					)
				: null,
		),
	);
	box.replaceChildren(
		h("h3", {}, "招待"),
		form,
		h(
			"p",
			{ class: "muted" },
			"メールは送られません。相手に伝えて、アプリを開いてもらってください（Cloudflare Access への追加は管理者が手でやります）。期限は 7 日です",
		),
		invites.length > 0 ? h("ul", { class: "list" }, rows) : null,
	);
}

// 自分宛ての招待の数を右上のボタンに出す（0 なら隠す）
export async function refreshMyInvites() {
	const { invites } = await api("GET", "/api/invites");
	const button = $("#invites-btn");
	button.hidden = invites.length === 0;
	button.textContent = `招待 ${invites.length}`;
	return invites;
}

export async function openMyInvites() {
	const invites = await refreshMyInvites();
	openModal(
		"自分宛ての招待",
		invites.length === 0
			? h("p", {}, "招待はありません")
			: h(
					"ul",
					{ class: "list" },
					invites.map((inv) =>
						h(
							"li",
							{},
							h(
								"span",
								{},
								inv.group_name,
								h("br"),
								h("span", { class: "muted" }, `招待した人：${inv.invited_by.name}／期限：${formatDateTime(inv.expire_date)}`),
							),
							h(
								"button",
								{
									class: "primary",
									onclick: async () => {
										try {
											const g = await api("POST", `/api/invites/${encodeURIComponent(inv.invite_id)}/accept`);
											closeModal();
											toast(`「${g.group_name}」に参加しました`);
											await refreshMyInvites();
											await hooks.reloadGroups(g.group_id);
										} catch (err) {
											toast(err.message);
										}
									},
								},
								"参加する",
							),
						),
					),
				),
	);
}
