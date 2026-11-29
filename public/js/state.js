// 画面全体で共有する状態。書き換えたら、呼んだ側が描き直しを呼ぶ（自動では描き直さない）
export const state = {
	me: null, // { user_id, name, mail_address }
	groups: [], // GET /api/groups の groups
	group: null, // 今いるグループ（groups の中の 1 つ）。me.can_edit などで画面のボタンを出し分ける
	tags: [], // 今いるグループのタグ
	pins: [], // 今の絞り込みで出しているピン（一覧 API の pins）
	filter: { tagIds: [], q: "" }, // タグ（OR）と、登録した場所の検索語
};

// 今いるグループはブラウザ側で持つ（決定事項）。localStorage が使えない環境でも動くように try で包む
const KEY = "geomemoly.currentGroupId";

export function loadCurrentGroupId() {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null;
	}
}

export function saveCurrentGroupId(groupId) {
	try {
		if (groupId) localStorage.setItem(KEY, groupId);
		else localStorage.removeItem(KEY);
	} catch {
		// 保存できなくても、開き直したときに先頭のグループになるだけ
	}
}

// 中身は app.js が入れる（モジュール同士が import し合わないように、ここを経由して呼ぶ）
export const hooks = {
	reloadGroups: async (_preferGroupId) => {}, // グループ一覧を取り直す。preferGroupId があればそこに移る
	switchGroup: async (_groupId) => {}, // 今いるグループを変える
	reloadPins: async () => {}, // 今の絞り込みでピンを取り直して、地図とカルーセルを描き直す
	openPin: async (_pinId) => {}, // ピンの詳細を開く
	newPinAt: (_lat, _lng, _options) => {}, // その場所でピンの入力画面を開く
};

// 今いるグループが変わったとき（切り替え・作成・脱退など）に呼ばれる関数。地図やタグの画面が登録する
export const groupChangeListeners = [];
