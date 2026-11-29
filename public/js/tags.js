import { api, groupPath } from "./api.js";
import { $, h, openModal, toast } from "./dom.js";
import { reloadPins, reloadTags } from "./pins.js";
import { state } from "./state.js";

/**
 * タグ：絞り込み（ツールバーのチップ）、管理（作成・名前変更・削除のモーダル）、
 * それと登録した場所の検索（ツールバーの検索欄。タグとは AND で組み合わさる）
 */

const tagsPath = (...rest) => groupPath(state.group.group_id, "tags", ...rest);

// 絞り込みのチップ。押すたびに付け外し。複数選ぶと「どれかが付いている」ピン（OR。API の仕様）
export function renderTagFilter() {
	const box = $("#tag-filter");
	const selected = new Set(state.filter.tagIds);
	box.replaceChildren(
		...state.tags.map((t) =>
			h(
				"button",
				{
					class: selected.has(t.tag_id) ? "chip on" : "chip",
					"aria-pressed": selected.has(t.tag_id) ? "true" : "false",
					onclick: async () => {
						if (selected.has(t.tag_id)) selected.delete(t.tag_id);
						else selected.add(t.tag_id);
						state.filter.tagIds = [...selected];
						renderTagFilter();
						await reloadPins({ fit: true });
					},
				},
				t.tag_name,
			),
		),
	);
}

// 登録した場所の検索（タイトルかメモの部分一致）。空にして検索すると解除
export async function searchPins(q) {
	state.filter.q = q.trim();
	await reloadPins({ fit: true });
}

async function afterTagChange() {
	await reloadTags();
	// 消えたタグは絞り込みからも外す
	state.filter.tagIds = state.filter.tagIds.filter((id) => state.tags.some((t) => t.tag_id === id));
	renderTagFilter();
	await reloadPins();
}

export function openTagManager() {
	const me = state.group.me;
	const rows = state.tags.map((t) => {
		const input = h("input", { value: t.tag_name, maxlength: 20, required: true, disabled: !me.can_edit });
		return h(
			"li",
			{},
			h(
				"form",
				{
					class: "row grow",
					onsubmit: async (e) => {
						e.preventDefault();
						try {
							await api("PATCH", tagsPath(t.tag_id), { tag_name: input.value });
							toast("タグの名前を変えました");
							await afterTagChange();
							openTagManager();
						} catch (err) {
							toast(err.message);
						}
					},
				},
				input,
				me.can_edit ? h("button", { type: "submit", class: "small" }, "保存") : null,
			),
			me.can_delete
				? h(
						"button",
						{
							class: "small danger",
							onclick: async () => {
								if (!confirm(`タグ「${t.tag_name}」を削除しますか？\n付いているピンからも外れます（ピンは消えません）。`)) return;
								try {
									await api("DELETE", tagsPath(t.tag_id));
									toast("タグを削除しました");
									await afterTagChange();
									openTagManager();
								} catch (err) {
									toast(err.message);
								}
							},
						},
						"削除",
					)
				: null,
		);
	});

	const newName = h("input", { maxlength: 20, required: true, placeholder: "新しいタグ" });
	const addForm = me.can_edit
		? h(
				"form",
				{
					class: "row",
					onsubmit: async (e) => {
						e.preventDefault();
						try {
							await api("POST", tagsPath(), { tag_name: newName.value });
							toast("タグを作りました");
							await afterTagChange();
							openTagManager();
						} catch (err) {
							toast(err.message);
						}
					},
				},
				newName,
				h("button", { type: "submit", class: "primary" }, "作る"),
			)
		: null;

	openModal(
		"タグ",
		h(
			"div",
			{},
			h("p", { class: "muted" }, "グループの全員で共通のタグです（20 文字まで）。全角英数は半角にそろえて保存されます"),
			addForm,
			h("ul", { class: "list" }, rows),
		),
	);
}
