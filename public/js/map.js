import { h } from "./dom.js";
import { hooks, state } from "./state.js";

/**
 * 地図（Leaflet。index.html で読み込んだ window.L を使う）
 *   - ピンの一覧をマーカーで出す。タップで詳細
 *   - 地図をタップすると「ここにピンを立てる」の吹き出しを出す（編集権限があるときだけ）
 *   - 写真の GPS や地名検索の結果も、同じ吹き出し（proposeLocation）で「確認してから立てる」
 */

const L = window.L;
const JAPAN = { center: [36.5, 137.5], zoom: 5 };

let map;
let markerLayer;
let proposal = null; // 「ここに立てる？」の仮マーカー
const markers = new Map(); // pin_id → マーカー

export function initMap() {
	map = L.map("map", { zoomControl: true }).setView(JAPAN.center, JAPAN.zoom);
	// OSM 公式タイル。帰属表記（© OpenStreetMap contributors）は右下に常に出す（タイル利用規約）
	L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
		maxZoom: 19,
		attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
	}).addTo(map);
	markerLayer = L.layerGroup().addTo(map);

	map.on("click", (e) => {
		if (!state.group?.me.can_edit) return;
		const { lat, lng } = e.latlng.wrap(); // 地図を横に回したときの 180 度を超えた経度を戻す
		proposeLocation(lat, lng);
	});
}

// 非表示から表示に切り替えたあとに呼ぶ（Leaflet は表示されていない間の大きさを測れない）
export function refreshMapSize() {
	map.invalidateSize();
}

/**
 * ピンを描き直す。fit = true ならピンが全部入るように寄せる（グループを開いたとき）
 */
export function renderMarkers(pins, { fit = false } = {}) {
	markerLayer.clearLayers();
	markers.clear();
	for (const pin of pins) {
		const marker = L.marker([pin.latitude, pin.longitude], { title: pin.title })
			// 文字列で渡すと Leaflet は innerHTML に入れるので、要素で渡す
			.bindTooltip(h("span", {}, pin.title))
			.on("click", () => hooks.openPin(pin.pin_id));
		marker.addTo(markerLayer);
		markers.set(pin.pin_id, marker);
	}
	if (!fit) return;
	if (pins.length === 0) map.setView(JAPAN.center, JAPAN.zoom);
	else map.fitBounds(L.latLngBounds(pins.map((p) => [p.latitude, p.longitude])), { padding: [40, 40], maxZoom: 15 });
}

// カルーセルで選んだピンへ移動する
export function focusPin(pin) {
	map.flyTo([pin.latitude, pin.longitude], Math.max(map.getZoom(), 13), { duration: 0.6 });
	for (const [id, marker] of markers) {
		if (id === pin.pin_id) marker.openTooltip();
		else marker.closeTooltip();
	}
}

export function flyTo(lat, lng, zoom = 15) {
	map.flyTo([lat, lng], zoom, { duration: 0.6 });
}

/**
 * 「ここにピンを立てる？」の仮マーカーを出す。押したらピンの入力画面へ。
 * options.label：吹き出しに出す説明（「写真の位置」など）
 * options.file：写真から来たとき、その写真（入力画面でサムネに入れる）
 */
export function proposeLocation(lat, lng, options = {}) {
	clearProposal();
	const content = h(
		"div",
		{ class: "proposal" },
		options.label ? h("div", {}, options.label) : null,
		h("div", { class: "muted" }, `${lat.toFixed(5)}, ${lng.toFixed(5)}`),
		h(
			"button",
			{
				class: "primary small",
				onclick: () => {
					clearProposal();
					hooks.newPinAt(lat, lng, options);
				},
			},
			"ここにピンを立てる",
		),
	);
	proposal = L.marker([lat, lng], { opacity: 0.6 }).addTo(map).bindPopup(content).openPopup();
	proposal.on("popupclose", clearProposal);
}

export function clearProposal() {
	if (!proposal) return;
	const p = proposal;
	proposal = null;
	p.off("popupclose");
	p.remove();
}
