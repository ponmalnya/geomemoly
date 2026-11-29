import { api, groupPath } from "./api.js";
import { $, closeModal, h, openModal, toast } from "./dom.js";
import { hooks, state } from "./state.js";

/**
 * グループまわりの画面
 *   - 上のバー：グループの切り替え（<select>）・作成・設定
 *   - 設定（モーダル）：名前変更、メンバー一覧、権限編集・除外（ホストのみ）、脱退、解散（ホストのみ）
 */

export function renderGroupBar() {
	const bar = $("#group-bar");
	const select = h(
		"select",
		{
			"aria-label": "グループ",
			onchange: () => hooks.switchGroup(select.value),
		},
		state.groups.map((g) =>
			h("option", { value: g.group_id, selected: g.group_id === state.group?.group_id }, g.group_name),
		),
	);
	bar.replaceChildren(
		state.groups.length > 0 ? select : h("span", { class: "muted" }, "グループなし"),
		h("button", { title: "グループを作る", onclick: openCreateGroup }, "＋"),
		state.group ? h("button", { title: "グループの設定", onclick: openGroupSettings }, "⚙") : null,
	);
}

export function openCreateGroup() {
	const input = h("input", { maxlength: 50, required: true, placeholder: "例：家族" });
	openModal(
		"グループを作る",
		h(
			"form",
			{
				onsubmit: async (e) => {
					e.preventDefault();
					try {
						const g = await api("POST", "/api/groups", { group_name: input.value });
						closeModal();
						await hooks.reloadGroups(g.group_id);
						toast(`「${g.group_name}」を作りました`);
					} catch (err) {
						toast(err.message);
					}
				},
			},
			h("label", {}, "グループ名（50 文字まで）", input),
			h("p", { class: "muted" }, "作った人がホストになります。タグのひな形（旅行・ごはん など）が入ります"),
			h("button", { type: "submit", class: "primary" }, "作る"),
		),
	);
	input.focus();
}

// 招待の欄（invites.js が中身を入れる）。設定画面を描くたびに呼ぶ
export const settingsSections = [];

export async function openGroupSettings() {
	const g = state.group;
	const { members } = await api("GET", groupPath(g.group_id, "members"));

	const nameInput = h("input", { value: g.group_name, maxlength: 50, required: true, disabled: !g.me.can_edit });
	const nameForm = h(
		"form",
		{
			onsubmit: async (e) => {
				e.preventDefault();
				try {
					await api("PATCH", groupPath(g.group_id), { group_name: nameInput.value });
					await hooks.reloadGroups(g.group_id);
					toast("グループ名を変えました");
				} catch (err) {
					toast(err.message);
				}
			},
		},
		h("label", {}, "グループ名", nameInput),
		g.me.can_edit ? h("button", { type: "submit" }, "名前を保存") : null,
	);

	const body = h(
		"div",
		{},
		nameForm,
		h("h3", {}, `メンバー（${members.length} 人）`),
		h("ul", { class: "list" }, members.map((m) => memberRow(g, m))),
		...settingsSections.map((render) => render(g)),
		h("h3", {}, "このグループから"),
		h(
			"div",
			{ class: "row" },
			h("button", { class: "danger", onclick: () => leave(g) }, "脱退する"),
			g.me.is_host ? h("button", { class: "danger", onclick: () => dissolve(g) }, "解散する") : null,
		),
	);
	openModal(`${g.group_name} の設定`, body);
}

const PERMS = [
	["can_edit", "編集"],
	["can_delete", "削除"],
	["can_invite", "招待"],
];

function memberRow(g, m) {
	const isSelf = m.user_id === state.me.user_id;
	const label = h("span", {}, m.name, m.is_host ? h("span", { class: "badge" }, "ホスト") : null, isSelf ? "（自分）" : "");

	// 権限はホストだけが変えられる。ホストの行は常に全権限なので触らせない
	const editable = g.me.is_host && !m.is_host;
	const perms = h(
		"span",
		{ class: "perms" },
		PERMS.map(([key, text]) => {
			const box = h("input", {
				type: "checkbox",
				checked: m[key],
				disabled: !editable,
				onchange: async () => {
					try {
						await api("PATCH", groupPath(g.group_id, "members", m.user_id), { [key]: box.checked });
						toast(`${m.name} の権限を変えました`);
					} catch (err) {
						box.checked = !box.checked;
						toast(err.message);
					}
				},
			});
			return h("label", { class: "inline" }, box, text);
		}),
	);

	const remove = editable
		? h(
				"button",
				{
					class: "small danger",
					onclick: async () => {
						if (!confirm(`${m.name} をグループから外しますか？（ピンは残り、作成者は「不明ユーザー」になります）`)) return;
						try {
							await api("DELETE", groupPath(g.group_id, "members", m.user_id));
							toast(`${m.name} を外しました`);
							await openGroupSettings();
						} catch (err) {
							toast(err.message);
						}
					},
				},
				"外す",
			)
		: null;

	return h("li", {}, label, perms, remove);
}

/**
 * 脱退。最後の 1 人ならサーバー側で自動で解散されるので、その前にここで確認する
 * （本人の判断：自動解散のまま、脱退前に確認させる。確認はフロントのダイアログでやる形に仮決め）。
 * 人数はボタンを押した時点で取り直す（設定を開いたあとに誰かが抜けているかもしれないので）
 */
async function leave(g) {
	let count;
	try {
		count = (await api("GET", groupPath(g.group_id, "members"))).members.length;
	} catch (err) {
		return toast(err.message);
	}
	let message;
	if (count <= 1) {
		message = `あなたが最後の 1 人なので、脱退すると「${g.group_name}」は解散されます。\nピン・タグ・写真も全部消え、元に戻せません。\n\n脱退しますか？`;
	} else if (g.me.is_host) {
		message = `「${g.group_name}」を脱退しますか？\nホストは、入った順で次の人に引き継がれます。`;
	} else {
		message = `「${g.group_name}」を脱退しますか？\n自分のピンは残り、作成者は「不明ユーザー」と表示されます。`;
	}
	if (!confirm(message)) return;
	try {
		const res = await api("POST", groupPath(g.group_id, "leave"));
		closeModal();
		toast(res.dissolved ? "脱退しました（グループは解散されました）" : "脱退しました");
		await hooks.reloadGroups();
	} catch (err) {
		toast(err.message);
	}
}

async function dissolve(g) {
	const ok = confirm(`「${g.group_name}」を解散しますか？\nメンバー全員のピン・タグ・写真・招待が全部消え、元に戻せません。`);
	if (!ok) return;
	try {
		await api("DELETE", groupPath(g.group_id));
		closeModal();
		toast("解散しました");
		await hooks.reloadGroups();
	} catch (err) {
		toast(err.message);
	}
}
