/**
 * 端末（ブラウザ）に覚えておくもの。localStorage は使えない環境（プライベートモード・ブロック）もあるので、
 * 読み書きは全部 try で包み、使えなければ「覚えていない」扱いにする
 */

const PREFIX = "geomemoly.";

export function loadString(key: string): string | null {
	try {
		return localStorage.getItem(PREFIX + key);
	} catch {
		return null;
	}
}

export function saveString(key: string, value: string | null) {
	try {
		if (value === null) localStorage.removeItem(PREFIX + key);
		else localStorage.setItem(PREFIX + key, value);
	} catch {
		// 保存できなくても、次に開いたとき覚えていないだけ
	}
}

export function loadJson<T>(key: string, fallback: T): T {
	const raw = loadString(key);
	if (raw === null) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export const saveJson = (key: string, value: unknown) => saveString(key, JSON.stringify(value));

// 今いるグループ（決定事項：DB ではなくブラウザ側で持つ）。旧フロントと同じキー
export const CURRENT_GROUP_KEY = "currentGroupId";

// グループごとに、最後に選んだピン（そのグループを開き直したとき、そのピンから始める）
const lastPinKey = (groupId: string) => `lastPin.${groupId}`;
export const loadLastPin = (groupId: string) => loadString(lastPinKey(groupId));
export const saveLastPin = (groupId: string, pinId: string | null) => saveString(lastPinKey(groupId), pinId);

// 使い方の説明を見たか（端末ごと。初めて地図の画面に入ったときだけ出す）
export const GUIDE_SEEN_KEY = "guideSeen";
