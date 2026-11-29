import { api } from "./api.js";
import { closeModal, h, openModal, toast } from "./dom.js";
import { flyTo, proposeLocation } from "./map.js";
import { state } from "./state.js";

/**
 * 地名検索（GET /api/geocode。中身は Nominatim）。
 * 検索ボタンを押したときだけ呼ぶ（打つたびに呼ぶオートコンプリートは Nominatim の規約で禁止）。
 * 結果を選ぶと地図をそこへ動かし、編集権限があれば「ここにピンを立てる」を出す
 */
export async function searchPlace(q) {
	q = q.trim();
	if (!q) return;
	let results;
	try {
		({ results } = await api("GET", `/api/geocode?q=${encodeURIComponent(q)}`));
	} catch (err) {
		return toast(err.message);
	}
	const list = h(
		"ul",
		{ class: "list" },
		results.map((r) =>
			h(
				"li",
				{},
				h(
					"button",
					{
						class: "place",
						onclick: () => {
							closeModal();
							flyTo(r.latitude, r.longitude);
							if (state.group?.me.can_edit) proposeLocation(r.latitude, r.longitude, { label: r.name, title: r.name });
						},
					},
					h("strong", {}, r.name),
					h("br"),
					h("span", { class: "muted" }, r.display_name),
				),
			),
		),
	);
	openModal(
		`「${q}」の地名検索`,
		h(
			"div",
			{},
			results.length > 0 ? list : h("p", {}, "見つかりませんでした（住所より、名所や店の名前のほうが当たりやすいです）"),
			h(
				"p",
				{ class: "muted" },
				"検索：Nominatim／データ © ",
				h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" }, "OpenStreetMap contributors"),
			),
		),
	);
}
