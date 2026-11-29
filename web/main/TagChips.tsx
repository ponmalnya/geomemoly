import type { Tag } from "../api/types";

/**
 * 地図の上のタグのチップ。「すべて」＋タグ。
 * 押すたびに付け外しで、複数選ぶと「どれかが付いている」ピン（OR：本人の判断）。「すべて」で解除
 */
export function TagChips({ tags, selected, onChange }: { tags: Tag[]; selected: string[]; onChange: (ids: string[]) => void }) {
	const set = new Set(selected);
	const toggle = (id: string) => {
		const next = new Set(set);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		onChange(tags.filter((t) => next.has(t.tag_id)).map((t) => t.tag_id));
	};
	return (
		<div className="chips" role="group" aria-label="タグで絞り込み">
			<button type="button" className={set.size === 0 ? "chip on" : "chip"} aria-pressed={set.size === 0} onClick={() => onChange([])}>
				すべて
			</button>
			{tags.map((t) => (
				<button
					key={t.tag_id}
					type="button"
					className={set.has(t.tag_id) ? "chip on" : "chip"}
					aria-pressed={set.has(t.tag_id)}
					onClick={() => toggle(t.tag_id)}
				>
					{t.tag_name}
				</button>
			))}
		</div>
	);
}
