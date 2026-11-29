import { api } from "./api.js";
import { $, closeModal, h, openModal, toast } from "./dom.js";
import { state } from "./state.js";

// 右上の自分の名前ボタン
export function renderAccountButton() {
	$("#account-btn").textContent = state.me.name;
}

/**
 * 初回の表示名登録（GET /api/me が 404 のとき）。登録が済むまで閉じられない。
 * 済んだら resolve する
 */
export function askRegistration() {
	return new Promise((resolve) => {
		const input = h("input", { name: "name", maxlength: 30, required: true, autocomplete: "nickname" });
		const form = h(
			"form",
			{
				onsubmit: async (e) => {
					e.preventDefault();
					try {
						state.me = await api("POST", "/api/me", { name: input.value });
					} catch (err) {
						// 別のタブで先に登録していたら 409。そのときは取り直して先に進む
						if (err.code !== "already_registered") return toast(err.message);
						state.me = await api("GET", "/api/me");
					}
					$("#modal").removeEventListener("cancel", preventClose);
					$("#modal-close").hidden = false;
					closeModal();
					resolve();
				},
			},
			h("p", {}, "はじめに、グループの人に見える表示名を入れてください（30 文字まで。あとで変えられます）"),
			h("label", {}, "表示名", input),
			h("button", { type: "submit", class: "primary" }, "はじめる"),
		);
		const preventClose = (e) => e.preventDefault();
		$("#modal").addEventListener("cancel", preventClose); // Esc で閉じさせない
		$("#modal-close").hidden = true;
		openModal("ようこそ", form);
		input.focus();
	});
}

// 表示名の変更と退会
export function openAccount() {
	const input = h("input", { value: state.me.name, maxlength: 30, required: true });
	const nameForm = h(
		"form",
		{
			onsubmit: async (e) => {
				e.preventDefault();
				try {
					state.me = await api("PATCH", "/api/me", { name: input.value });
					renderAccountButton();
					toast("表示名を変えました");
					closeModal();
				} catch (err) {
					toast(err.message);
				}
			},
		},
		h("label", {}, "表示名", input),
		h("button", { type: "submit", class: "primary" }, "保存"),
	);

	const withdraw = h(
		"button",
		{
			class: "danger",
			onclick: async () => {
				const ok = confirm(
					"退会しますか？\n\n" +
						"・入っているグループを全部抜けます（ホストのグループは入った順で次の人に引き継ぎ、最後の 1 人のグループは解散されて中身が全部消えます）\n" +
						"・残るピンの作成者は「退会済みユーザー」になります\n" +
						"・元には戻せません",
				);
				if (!ok) return;
				try {
					await api("DELETE", "/api/me");
					location.reload(); // 表示名の入力画面に戻る
				} catch (err) {
					toast(err.message);
				}
			},
		},
		"退会する",
	);

	openModal(
		"アカウント",
		h("div", {}, h("p", { class: "muted" }, state.me.mail_address), nameForm, h("hr"), withdraw),
	);
}
