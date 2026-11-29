import { api, groupPath } from "./api.js";
import { renderCarousel, scrollToPin } from "./carousel.js";
import { closeModal, formatDateTime, h, openModal, toast, visitText } from "./dom.js";
import { renderMarkers } from "./map.js";
import { readExif, toUploadImage } from "./photo.js";
import { hooks, state } from "./state.js";

/**
 * ピン：一覧の取得、詳細、作成・編集（モーダル）、削除、削除済みからの復元
 */

const pinsPath = (...rest) => groupPath(state.group.group_id, "pins", ...rest);

// 今の絞り込み（state.filter）で一覧を取り直す。fit = true なら地図をピン全体に合わせる
export async function reloadPins({ fit = false } = {}) {
	const groupId = state.group.group_id;
	const params = new URLSearchParams();
	for (const id of state.filter.tagIds) params.append("tag", id);
	if (state.filter.q) params.set("q", state.filter.q);
	const { pins } = await api("GET", `${pinsPath()}?${params}`);
	if (state.group?.group_id !== groupId) return; // 取りに行っている間にグループが変わった
	state.pins = pins;
	renderMarkers(pins, { fit });
	renderCarousel(pins);
	const filtered = state.filter.tagIds.length > 0 || state.filter.q !== "";
	document.getElementById("pin-count").textContent =
		pins.length === 0
			? filtered
				? "当てはまるピンはありません"
				: state.group.me.can_edit
					? "まだピンがありません。地図をタップして立ててください"
					: "まだピンがありません"
			: `${pins.length} 件${filtered ? "（絞り込み中）" : ""}`;
}

export async function reloadTags() {
	state.tags = (await api("GET", groupPath(state.group.group_id, "tags"))).tags;
}

// 作成者・更新者の表示（退会済みユーザー・不明ユーザーは API が名前を入れて返す）
const who = (u) => (u ? u.name : "");

export async function openPin(pinId) {
	scrollToPin(pinId);
	let pin;
	try {
		pin = await api("GET", pinsPath(pinId));
	} catch (err) {
		toast(err.message);
		if (err.code === "pin_not_found") await reloadPins();
		return;
	}
	const me = state.group.me;
	openModal(
		pin.title,
		h(
			"div",
			{ class: "pin-detail" },
			pin.thumbnail_url ? h("img", { class: "thumb", src: pin.thumbnail_url, alt: "" }) : null,
			h("p", {}, pin.visit_date ? `訪問：${visitText(pin)}` : "訪問日なし"),
			pin.tags.length > 0 ? h("p", {}, pin.tags.map((t) => h("span", { class: "badge" }, t.tag_name))) : null,
			pin.description ? h("p", { class: "description" }, pin.description) : null,
			h("p", { class: "muted" }, `作成：${who(pin.created_by)}（${formatDateTime(pin.create_date)}）`),
			pin.updated_by
				? h("p", { class: "muted" }, `最終更新：${who(pin.updated_by)}（${formatDateTime(pin.update_date)}）`)
				: null,
			h("p", { class: "muted" }, `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}`),
			h(
				"div",
				{ class: "row" },
				me.can_edit ? h("button", { onclick: () => openPinForm({ mode: "edit", pin }) }, "編集") : null,
				me.can_delete ? h("button", { class: "danger", onclick: () => deletePin(pin) }, "削除") : null,
			),
		),
	);
}

/**
 * 入力画面（作成・編集共通）
 *   作成：{ mode: "create", lat, lng, title?, file? }   編集：{ mode: "edit", pin }
 *   title は地名検索から来たときの名前の候補、file は「写真から」で選んだ写真（サムネに入れる）
 *
 * サムネ：写真を選ぶと、EXIF から撮影日時（と、作成なら撮影場所）を読んで「候補」として出す。
 * 候補はボタンを押したときだけ入力欄に入る（勝手には入れない）。送るのは canvas で描き直した画像（EXIF なし）
 * 名前・日付・時刻・タグ・メモ
 */
export function openPinForm(opts) {
	const pin = opts.mode === "edit" ? opts.pin : null;
	const title = h("input", { value: pin?.title ?? opts.title ?? "", maxlength: 50, required: true, placeholder: "例：鎌倉の大仏" });
	const date = h("input", { type: "date", value: pin?.visit_date ?? "" });
	const time = h("input", { type: "time", step: 60, value: pin?.visit_time ?? "" });
	const description = h("textarea", { rows: 4, maxlength: 1000 }, pin?.description ?? "");

	// 場所（作成のときだけ。写真の撮影場所の候補で変えられる）
	let place = pin ? null : { lat: opts.lat, lng: opts.lng };
	const placeText = h("p", { class: "muted" }, place ? `場所：${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}` : "");

	// サムネ
	let upload = null; // 送る画像（描き直したもの）。null なら変えない
	const preview = h("img", { class: "preview", alt: "", src: pin?.thumbnail_url ?? null, hidden: !pin?.thumbnail_url });
	const removeBox = pin?.thumbnail_url
		? h("input", { type: "checkbox", onchange: () => (preview.hidden = removeBox.checked && !upload) })
		: null;
	const candidates = h("div", { class: "candidates" });
	const fileInput = h("input", {
		type: "file",
		accept: "image/jpeg,image/png,image/webp,image/*",
		onchange: () => fileInput.files[0] && usePhoto(fileInput.files[0]),
	});

	const candidate = (text, label, apply) => {
		const row = h(
			"div",
			{ class: "candidate" },
			h("span", {}, text),
			h(
				"button",
				{
					type: "button",
					class: "small",
					onclick: () => {
						apply();
						row.remove();
					},
				},
				label,
			),
		);
		return row;
	};

	async function usePhoto(file) {
		candidates.replaceChildren(h("span", { class: "muted" }, "写真を読み込み中…"));
		try {
			const exif = await readExif(file); // 描き直す前の元の写真から読む
			upload = await toUploadImage(file);
			preview.src = URL.createObjectURL(upload);
			preview.hidden = false;
			if (removeBox) removeBox.checked = false;
			const items = [];
			const t = exif.taken;
			if (t && (t.date !== date.value || t.time !== time.value)) {
				items.push(
					candidate(`写真の撮影日時：${t.date} ${t.time}`, "訪問日・時刻にする", () => {
						date.value = t.date;
						time.value = t.time;
					}),
				);
			}
			const g = exif.gps;
			if (place && g && (g.lat !== place.lat || g.lng !== place.lng)) {
				items.push(
					candidate(`写真の撮影場所：${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}`, "この場所にする", () => {
						place = { lat: g.lat, lng: g.lng };
						placeText.textContent = `場所：${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}（写真の撮影場所）`;
					}),
				);
			}
			candidates.replaceChildren(...items);
		} catch (err) {
			upload = null;
			fileInput.value = "";
			candidates.replaceChildren();
			toast(err.message);
		}
	}
	const checked = new Set((pin?.tags ?? []).map((t) => t.tag_id));
	const tagBoxes = state.tags.map((t) => ({
		tag: t,
		box: h("input", { type: "checkbox", value: t.tag_id, checked: checked.has(t.tag_id) }),
	}));

	const form = h(
		"form",
		{
			onsubmit: async (e) => {
				e.preventDefault();
				// 時刻だけで日付がない状態はサーバーも 400 にする。送る前に止める
				if (time.value && !date.value) return toast("時刻を入れるときは日付も入れてください");
				const button = form.querySelector("button[type=submit]");
				button.disabled = true;
				try {
					const tagIds = tagBoxes.filter((x) => x.box.checked).map((x) => x.tag.tag_id);
					const fields = {
						title: title.value,
						visit_date: date.value || null,
						visit_time: time.value || null,
						description: description.value,
					};
					const saved = pin ? await updatePin(pin, fields, tagIds) : await createPin(place, fields, tagIds);
					// サムネはピンを保存したあとで別に送る。失敗してもピンは保存済みなので、そう伝えて閉じる
					let message = pin ? "保存しました" : "ピンを立てました";
					try {
						if (upload) await api("PUT", pinsPath(saved.pin_id, "thumbnail"), upload);
						else if (removeBox?.checked) await api("DELETE", pinsPath(saved.pin_id, "thumbnail"));
					} catch (err) {
						message += `。ただしサムネは変えられませんでした：${err.message}`;
					}
					closeModal();
					toast(message);
					await reloadPins();
				} catch (err) {
					toast(err.message);
				} finally {
					button.disabled = false;
				}
			},
		},
		h("label", {}, "名前（50 文字まで）", title),
		h("div", { class: "row" }, h("label", {}, "訪問日", date), h("label", {}, "時刻（なくてもいい）", time)),
		h(
			"fieldset",
			{ class: "tags" },
			h("legend", {}, "タグ"),
			tagBoxes.length > 0
				? tagBoxes.map((x) => h("label", { class: "inline" }, x.box, x.tag.tag_name))
				: h("span", { class: "muted" }, "タグがありません"),
		),
		h("label", {}, "メモ（1000 文字まで）", description),
		h(
			"fieldset",
			{ class: "thumb-field" },
			h("legend", {}, "サムネ（写真）"),
			preview,
			fileInput,
			removeBox ? h("label", { class: "inline" }, removeBox, "サムネを外す") : null,
			h("p", { class: "muted" }, "位置情報などは消して、縮小してから送ります"),
			candidates,
		),
		placeText,
		h("button", { type: "submit", class: "primary" }, pin ? "保存" : "ピンを立てる"),
	);
	openModal(pin ? "ピンを編集" : "ピンを立てる", form);
	title.focus();
	if (opts.file) usePhoto(opts.file);
}

async function createPin(place, fields, tagIds) {
	return api("POST", pinsPath(), { ...fields, latitude: place.lat, longitude: place.lng, tag_ids: tagIds });
}

// 変わったところだけ送る（タグの付け替えは別の API。変えていなければ呼ばない）
async function updatePin(pin, fields, tagIds) {
	let saved = await api("PATCH", pinsPath(pin.pin_id), fields);
	const before = pin.tags.map((t) => t.tag_id).sort().join();
	if ([...tagIds].sort().join() !== before) {
		saved = await api("PUT", pinsPath(pin.pin_id, "tags"), { tag_ids: tagIds });
	}
	return saved;
}

async function deletePin(pin) {
	if (!confirm(`「${pin.title}」を削除しますか？\nしばらくの間は「削除済み」から戻せます。`)) return;
	try {
		await api("DELETE", pinsPath(pin.pin_id));
		closeModal();
		toast("削除しました");
		await reloadPins();
	} catch (err) {
		toast(err.message);
	}
}

// 削除済み一覧（削除権限）。戻せる期限の中のものだけ API が返す
export async function openDeletedPins() {
	const { pins, restore_days } = await api("GET", pinsPath("deleted"));
	const list = h(
		"ul",
		{ class: "list" },
		pins.map((p) =>
			h(
				"li",
				{},
				h("span", {}, p.title, h("br"), h("span", { class: "muted" }, `削除：${formatDateTime(p.delete_date)}／期限：${formatDateTime(p.restore_deadline)}`)),
				h(
					"button",
					{
						onclick: async () => {
							try {
								await api("POST", pinsPath(p.pin_id, "restore"));
								toast(`「${p.title}」を戻しました`);
								await reloadPins();
								await openDeletedPins();
							} catch (err) {
								toast(err.message);
							}
						},
					},
					"戻す",
				),
			),
		),
	);
	openModal(
		"削除済みのピン",
		h(
			"div",
			{},
			h("p", { class: "muted" }, `削除してから ${restore_days} 日以内なら戻せます。過ぎたものは自動で完全に消えます。`),
			pins.length > 0 ? list : h("p", {}, "ありません"),
		),
	);
}
