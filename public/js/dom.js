// DOM を組み立てる小物。ユーザーが入れた文字（表示名・ピン名など）は必ず textContent で入れる
// （innerHTML に混ぜると、名前に <script> などを入れられたときにそのまま動いてしまうため）

/**
 * h("button", { class: "x", onclick: fn }, "文字", 子要素...)
 *   属性の値が関数ならイベント（onclick → click）、true / false なら真偽の属性（disabled など）
 *   子は文字列（textContent になる）か Node。null / false は飛ばす
 */
export function h(tag, attrs = {}, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs ?? {})) {
		if (v === null || v === undefined || v === false) continue;
		if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
		else if (v === true) el.setAttribute(k, "");
		else if (k === "value") el.value = v;
		else el.setAttribute(k, String(v));
	}
	for (const c of children.flat()) {
		if (c === null || c === undefined || c === false) continue;
		el.append(c instanceof Node ? c : document.createTextNode(String(c)));
	}
	return el;
}

export const $ = (sel) => document.querySelector(sel);

// 画面下に数秒だけ出すメッセージ。モーダル（<dialog>）より上に出すため popover にしている
// （showModal した dialog は最前面の層に入るので、z-index では上に出せない。後から開いた popover はその上に乗る）
export function toast(message) {
	const box = $("#toast");
	box.textContent = message;
	if (box.matches(":popover-open")) box.hidePopover();
	box.showPopover();
	clearTimeout(toast.timer);
	toast.timer = setTimeout(() => box.hidePopover(), 3500);
}

/**
 * モーダル（<dialog id="modal">）を開く。中身は body（Node）で渡す。
 * 同時に開くのは 1 つだけ（開き直すと中身が入れ替わる）
 */
export function openModal(title, body) {
	const dialog = $("#modal");
	$("#modal-title").textContent = title;
	$("#modal-body").replaceChildren(body);
	if (!dialog.open) dialog.showModal();
}

export function closeModal() {
	const dialog = $("#modal");
	if (dialog.open) dialog.close();
}

// "2026-11-29T04:00:00.000Z" → "2026/11/29 13:00"（ブラウザのタイムゾーンで）
export function formatDateTime(iso) {
	if (!iso) return "";
	return new Date(iso).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" });
}

// ピンの訪問日時 "2026-11-01 09:05"（時刻なしなら日付だけ、どちらもなければ ""）。
// 時刻は現地の時刻のまま入っている（タイムゾーンは持たない）ので、変換せずにそのまま出す
export const visitText = (pin) => [pin.visit_date, pin.visit_time].filter(Boolean).join(" ");
