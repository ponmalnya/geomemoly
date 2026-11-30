import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, groupPath } from "../api/client";
import type { Group, Member, PinSummary, Tag } from "../api/types";
import { useToast } from "../ui/Toast";

/**
 * 今いるグループのタグ・ピン・メンバーを持つ。
 * ピンはタグの絞り込み（複数選ぶと OR：本人の判断、API の仕様のまま）をかけて API から取る。
 * fitKey は「地図をピン全体に合わせてほしい」ときに増える（グループを開いたとき・絞り込みを変えたとき）
 */
export function useGroupData(group: Group) {
	const toast = useToast();
	const groupId = group.group_id;
	const [tags, setTags] = useState<Tag[]>([]);
	const [members, setMembers] = useState<Member[]>([]);
	const [pins, setPins] = useState<PinSummary[]>([]);
	const [tagIds, setTagIdsState] = useState<string[]>([]);
	const [fitKey, setFitKey] = useState(0);
	const tagIdsRef = useRef<string[]>([]);
	// 何回目の読み込みか。グループを変えた直後に、前のグループの結果が遅れて届いても捨てるため
	const loadSeq = useRef(0);

	const reloadPins = useCallback(
		async (opts: { tagIds?: string[]; fit?: boolean } = {}) => {
			const ids = opts.tagIds ?? tagIdsRef.current;
			const seq = ++loadSeq.current;
			const params = new URLSearchParams();
			for (const id of ids) params.append("tag", id);
			const qs = params.toString();
			const res = await api<{ pins: PinSummary[] }>("GET", `${groupPath(groupId, "pins")}${qs ? `?${qs}` : ""}`);
			// あとから別の読み込みが走っていたら、この結果は使わない（null を返す）
			if (seq !== loadSeq.current) return null;
			setPins(res.pins);
			if (opts.fit) setFitKey((k) => k + 1);
			return res.pins;
		},
		[groupId],
	);

	const setTagIds = useCallback(
		(ids: string[], opts: { fit?: boolean } = { fit: true }) => {
			tagIdsRef.current = ids;
			setTagIdsState(ids);
			return reloadPins({ tagIds: ids, fit: opts.fit });
		},
		[reloadPins],
	);

	const reloadTags = useCallback(async () => {
		const res = await api<{ tags: Tag[] }>("GET", groupPath(groupId, "tags"));
		setTags(res.tags);
		// 消えたタグは絞り込みからも外す
		const alive = new Set(res.tags.map((t) => t.tag_id));
		const next = tagIdsRef.current.filter((id) => alive.has(id));
		if (next.length !== tagIdsRef.current.length) await setTagIds(next, { fit: false });
		return res.tags;
	}, [groupId, setTagIds]);

	const reloadMembers = useCallback(async () => {
		const res = await api<{ members: Member[] }>("GET", groupPath(groupId, "members"));
		setMembers(res.members);
		return res.members;
	}, [groupId]);

	// グループが変わったら、絞り込みを解いて全部取り直す
	useEffect(() => {
		tagIdsRef.current = [];
		setTagIdsState([]);
		setTags([]);
		setPins([]);
		setMembers([]);
		Promise.all([reloadTags(), reloadMembers(), reloadPins({ tagIds: [], fit: true })]).catch((err) =>
			toast(errorMessage(err)),
		);
	}, [reloadTags, reloadMembers, reloadPins, toast]);

	return { tags, members, pins, tagIds, fitKey, setTagIds, reloadPins, reloadTags, reloadMembers };
}

export type GroupData = ReturnType<typeof useGroupData>;
