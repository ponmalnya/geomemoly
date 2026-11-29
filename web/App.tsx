import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, errorMessage, setOnForbidden } from "./api/client";
import type { Group, Me } from "./api/types";
import { AppContext, type AppState } from "./AppContext";
import { MainScreen } from "./MainScreen";
import { RegisterScreen } from "./RegisterScreen";
import { CURRENT_GROUP_KEY, loadString, saveString } from "./storage";
import { useToast } from "./ui/Toast";

/**
 * 起動の流れ
 *   1. GET /api/me。404 not_registered なら表示名の登録画面へ（登録が済むまで先に進まない）
 *   2. GET /api/groups。端末に覚えているグループがあればそこ、なければ先頭のグループを開く
 */
type Boot = { kind: "loading" } | { kind: "error"; message: string } | { kind: "register" } | { kind: "ready"; me: Me };

export function App() {
	const toast = useToast();
	const [boot, setBoot] = useState<Boot>({ kind: "loading" });
	const [groups, setGroups] = useState<Group[]>([]);
	const [groupId, setGroupId] = useState<string | null>(null);
	// reloadGroups の中で「今のグループ」を見るため（state だと古い値を掴むことがある）
	const groupIdRef = useRef<string | null>(null);

	const selectGroup = useCallback((id: string | null) => {
		groupIdRef.current = id;
		setGroupId(id);
		saveString(CURRENT_GROUP_KEY, id);
	}, []);

	const reloadGroups = useCallback(
		async (preferGroupId?: string) => {
			const res = await api<{ groups: Group[] }>("GET", "/api/groups");
			setGroups(res.groups);
			const wanted = preferGroupId ?? groupIdRef.current ?? loadString(CURRENT_GROUP_KEY);
			const next = res.groups.find((g) => g.group_id === wanted) ?? res.groups[0] ?? null;
			selectGroup(next?.group_id ?? null);
		},
		[selectGroup],
	);

	useEffect(() => {
		(async () => {
			try {
				const me = await api<Me>("GET", "/api/me");
				await reloadGroups();
				setBoot({ kind: "ready", me });
			} catch (err) {
				if (err instanceof ApiError && err.code === "not_registered") setBoot({ kind: "register" });
				else setBoot({ kind: "error", message: errorMessage(err) });
			}
		})();
	}, [reloadGroups]);

	// どこでも拾っていないエラーは画面に出す（旧フロントと同じ）
	useEffect(() => {
		const onRejection = (e: PromiseRejectionEvent) => toast(errorMessage(e.reason));
		window.addEventListener("unhandledrejection", onRejection);
		return () => window.removeEventListener("unhandledrejection", onRejection);
	}, [toast]);

	// どこかで forbidden が出たら（外された・解散された・権限を外された）一覧と権限を取り直す
	useEffect(() => {
		setOnForbidden(() => {
			reloadGroups().catch((err) => toast(errorMessage(err)));
		});
	}, [reloadGroups, toast]);

	const onRegistered = useCallback(
		async (me: Me) => {
			await reloadGroups();
			setBoot({ kind: "ready", me });
		},
		[reloadGroups],
	);

	const value = useMemo<AppState | null>(() => {
		if (boot.kind !== "ready") return null;
		return {
			me: boot.me,
			setMe: (me) => setBoot({ kind: "ready", me }),
			groups,
			group: groups.find((g) => g.group_id === groupId) ?? null,
			switchGroup: (id) => selectGroup(id),
			reloadGroups,
		};
	}, [boot, groups, groupId, selectGroup, reloadGroups]);

	if (boot.kind === "loading") return <div className="center-screen muted">読み込み中…</div>;
	if (boot.kind === "error")
		return (
			<div className="center-screen">
				<p>読み込めませんでした：{boot.message}</p>
				<button type="button" onClick={() => location.reload()}>
					もう一度
				</button>
			</div>
		);
	if (boot.kind === "register") return <RegisterScreen onRegistered={onRegistered} />;

	return (
		<AppContext.Provider value={value}>
			<MainScreen />
		</AppContext.Provider>
	);
}
