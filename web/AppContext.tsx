import { createContext, useContext } from "react";
import type { Group, Me } from "./api/types";

/**
 * 画面全体で共有する状態（自分・所属グループ・今いるグループ）。
 * 中身は App.tsx が持ち、各画面は useApp() で読む
 */
export type AppState = {
	me: Me;
	setMe: (me: Me) => void;
	groups: Group[];
	// 今いるグループ。所属がなければ null
	group: Group | null;
	switchGroup: (groupId: string) => void;
	// グループ一覧を取り直す。preferGroupId があればそこへ移る（作成・参加のあと）。
	// 今いるグループがなくなっていたら（外された・解散された）先頭のグループへ
	reloadGroups: (preferGroupId?: string) => Promise<void>;
};

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
	const v = useContext(AppContext);
	if (!v) throw new Error("useApp は App の中で使う");
	return v;
}

// 今いるグループがある画面だけで使う
export function useGroup(): Group {
	const { group } = useApp();
	if (!group) throw new Error("グループがない");
	return group;
}
