import { useCallback, useRef, useState } from "react";
import { api, groupPath } from "../api/client";
import type { Group, Member, PinSummary, Tag } from "../api/types";

/**
 * 今いるグループのタグ・ピン・メンバーを持つ。グループごとに作り直す前提（MapScreen の key）。
 * ピンはタグの絞り込み（複数選ぶと OR：本人の判断、API の仕様のまま）をかけて API から取る。
 * 最初の読み込みと、地図を合わせる（ピン全体が入るように）のは呼ぶ側（MapScreen）。
 * reloadPins・setTagIds は届いたピンを返す（あとの読み込みに抜かれたら null）
 */
export function useGroupData(group: Group) {
	const groupId = group.group_id;
	const [tags, setTags] = useState<Tag[]>([]);
	const [members, setMembers] = useState<Member[]>([]);
	const [pins, setPins] = useState<PinSummary[]>([]);
	const [tagIds, setTagIdsState] = useState<string[]>([]);
	const tagIdsRef = useRef<string[]>([]);
	// 何回目の読み込みか。絞り込みを続けて変えたときに、前の結果が遅れて届いても捨てるため
	const loadSeq = useRef(0);

	const reloadPins = useCallback(
		async (opts: { tagIds?: string[] } = {}) => {
			const ids = opts.tagIds ?? tagIdsRef.current;
			const seq = ++loadSeq.current;
			const params = new URLSearchParams();
			for (const id of ids) params.append("tag", id);
			const qs = params.toString();
			const res = await api<{ pins: PinSummary[] }>("GET", `${groupPath(groupId, "pins")}${qs ? `?${qs}` : ""}`);
			// あとから別の読み込みが走っていたら、この結果は使わない（null を返す）
			if (seq !== loadSeq.current) return null;
			setPins(res.pins);
			return res.pins;
		},
		[groupId],
	);

	const setTagIds = useCallback(
		(ids: string[]) => {
			tagIdsRef.current = ids;
			setTagIdsState(ids);
			return reloadPins({ tagIds: ids });
		},
		[reloadPins],
	);

	const reloadTags = useCallback(async () => {
		const res = await api<{ tags: Tag[] }>("GET", groupPath(groupId, "tags"));
		setTags(res.tags);
		// 消えたタグは絞り込みからも外す
		const alive = new Set(res.tags.map((t) => t.tag_id));
		const next = tagIdsRef.current.filter((id) => alive.has(id));
		if (next.length !== tagIdsRef.current.length) await setTagIds(next);
		return res.tags;
	}, [groupId, setTagIds]);

	const reloadMembers = useCallback(async () => {
		const res = await api<{ members: Member[] }>("GET", groupPath(groupId, "members"));
		setMembers(res.members);
		return res.members;
	}, [groupId]);

	return { tags, members, pins, tagIds, setTagIds, reloadPins, reloadTags, reloadMembers };
}

export type GroupData = ReturnType<typeof useGroupData>;
