import { askRegistration, openAccount, renderAccountButton } from "./account.js";
import { api, setOnGroupGone } from "./api.js";
import { initCarousel } from "./carousel.js";
import { $, closeModal, toast } from "./dom.js";
import { searchPlace } from "./geocode.js";
import { openCreateGroup, renderGroupBar } from "./groups.js";
import { openMyInvites, refreshMyInvites } from "./invites.js";
import { clearProposal, flyTo, initMap, proposeLocation, refreshMapSize } from "./map.js";
import { readExif } from "./photo.js";
import { openDeletedPins, openPin, openPinForm, reloadPins, reloadTags } from "./pins.js";
import { openTagManager, renderTagFilter, searchPins } from "./tags.js";
import { groupChangeListeners, hooks, loadCurrentGroupId, saveCurrentGroupId, state } from "./state.js";

/**
 * 起動の流れ
 *   1. GET /api/me。404 なら表示名の入力画面を出して、登録が済むまで待つ
 *   2. GET /api/groups。localStorage に覚えているグループがあればそこ、なければ先頭のグループを開く
 *   3. グループが変わるたびに groupChangeListeners（地図・タグなど）を呼ぶ
 */

async function reloadGroups(preferGroupId) {
	const { groups } = await api("GET", "/api/groups");
	state.groups = groups;
	const wanted = preferGroupId ?? state.group?.group_id ?? loadCurrentGroupId();
	await setGroup(groups.find((g) => g.group_id === wanted) ?? groups[0] ?? null);
}

async function setGroup(group) {
	state.group = group;
	saveCurrentGroupId(group?.group_id ?? null);
	renderGroupBar();
	$("#no-group").hidden = group !== null;
	document.body.classList.toggle("has-group", group !== null);
	for (const listener of groupChangeListeners) await listener(group);
}

hooks.reloadGroups = reloadGroups;
hooks.switchGroup = (groupId) => setGroup(state.groups.find((g) => g.group_id === groupId) ?? null);
hooks.reloadPins = reloadPins;
hooks.openPin = openPin;
hooks.newPinAt = (lat, lng, options) => openPinForm({ mode: "create", lat, lng, ...options });

// グループが変わったら、絞り込みを解いて、タグとピンを取り直す
groupChangeListeners.push(async (group) => {
	clearProposal();
	state.filter = { tagIds: [], q: "" };
	state.tags = [];
	state.pins = [];
	$("#search-q").value = "";
	if (!group) return;
	refreshMapSize();
	$("#deleted-btn").hidden = !group.me.can_delete;
	$("#photo-btn").hidden = !group.me.can_edit;
	await reloadTags();
	renderTagFilter();
	await reloadPins({ fit: true });
});

/**
 * 「写真から」：写真の GPS を場所の候補として地図に出す → 吹き出しで確認してからピンの入力画面へ
 * （入力画面でも撮影日時を候補に出し、写真はサムネに入る）。GPS がなければ地図をタップしてもらう
 */
async function pinFromPhoto() {
	const input = $("#photo-input");
	const file = input.files[0];
	input.value = ""; // 同じ写真を選び直しても change が来るように
	if (!file) return;
	const { gps } = await readExif(file);
	if (!gps) {
		toast("この写真には位置情報がありません。地図をタップしてピンを立て、入力画面で写真を選んでください");
		return;
	}
	flyTo(gps.lat, gps.lng);
	proposeLocation(gps.lat, gps.lng, { label: "写真の撮影場所", file });
}

async function boot() {
	$("#modal-close").addEventListener("click", closeModal);
	$("#account-btn").addEventListener("click", openAccount);
	$("#invites-btn").addEventListener("click", openMyInvites);
	$("#no-group-invites").addEventListener("click", openMyInvites);
	$("#no-group-create").addEventListener("click", openCreateGroup);
	$("#deleted-btn").addEventListener("click", openDeletedPins);
	$("#tags-btn").addEventListener("click", openTagManager);
	$("#photo-btn").addEventListener("click", () => $("#photo-input").click());
	$("#photo-input").addEventListener("change", pinFromPhoto);
	$("#search-form").addEventListener("submit", (e) => {
		e.preventDefault();
		const q = $("#search-q").value;
		if ($("#search-mode").value === "place") searchPlace(q);
		else searchPins(q);
	});
	initMap();
	initCarousel();

	try {
		state.me = await api("GET", "/api/me");
	} catch (err) {
		if (err.code !== "not_registered") throw err;
		await askRegistration();
	}
	renderAccountButton();
	await reloadGroups();
	await refreshMyInvites();
}

// 外されたグループを開いていたときなど、どこかで group_not_found が出たら一覧を取り直す
setOnGroupGone(() => {
	closeModal();
	reloadGroups().catch((err) => toast(err.message));
});

// どこでも拾っていないエラーは画面に出す
window.addEventListener("unhandledrejection", (e) => toast(e.reason?.message ?? String(e.reason)));

boot();
