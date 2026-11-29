import { h, visitText } from "./dom.js";
import { focusPin } from "./map.js";
import { hooks } from "./state.js";

/**
 * 地図の下のカルーセル。横にスライドして止まったところ（真ん中に一番近いカード）のピンへ地図を動かす。
 * カードを押すと詳細を開く
 */

const strip = () => document.getElementById("carousel");
let pinsShown = [];
let focusedId = null;
let timer = null;

export function initCarousel() {
	// スクロールが止まって 150ms たったら、真ん中のカードを選ぶ（scrollend は古い Safari にないので使わない）
	strip().addEventListener("scroll", () => {
		clearTimeout(timer);
		timer = setTimeout(focusCenterCard, 150);
	});
}

export function renderCarousel(pins) {
	pinsShown = pins;
	focusedId = null;
	strip().replaceChildren(
		...pins.map((pin) =>
			h(
				"button",
				{ class: "card", "data-pin-id": pin.pin_id, onclick: () => hooks.openPin(pin.pin_id) },
				pin.thumbnail_url
					? h("img", { src: pin.thumbnail_url, alt: "", loading: "lazy" })
					: h("div", { class: "noimg" }, "📍"),
				h("div", { class: "card-title" }, pin.title),
				h("div", { class: "muted" }, visitText(pin) || "日付なし"),
				h("div", { class: "card-tags" }, pin.tags.map((t) => h("span", { class: "badge" }, t.tag_name))),
			),
		),
	);
	strip().scrollLeft = 0;
}

function focusCenterCard() {
	const box = strip().getBoundingClientRect();
	const center = box.left + box.width / 2;
	let best = null;
	let bestDist = Infinity;
	for (const card of strip().children) {
		const r = card.getBoundingClientRect();
		const dist = Math.abs(r.left + r.width / 2 - center);
		if (dist < bestDist) {
			best = card;
			bestDist = dist;
		}
	}
	const id = best?.dataset.pinId;
	if (!id || id === focusedId) return;
	focusedId = id;
	for (const card of strip().children) card.classList.toggle("active", card === best);
	focusPin(pinsShown.find((p) => p.pin_id === id));
}

// マーカーを押したときなど、カルーセルの方をそのピンに合わせる
export function scrollToPin(pinId) {
	const card = strip().querySelector(`[data-pin-id="${CSS.escape(pinId)}"]`);
	card?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
}
