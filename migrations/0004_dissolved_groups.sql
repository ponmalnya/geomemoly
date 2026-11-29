-- 解散したグループの記録（R2 の画像をあとで消すため。#8）
--
-- グループを解散すると pins などは CASCADE で消えるが、R2 のサムネは DB の外なので残る。
-- 解散と同じ batch でここに group_id を入れておき、定期処理（scheduled）が
-- R2 の接頭辞 groups/<group_id>/ を list して消し終わったら行を消す。
-- groups の行はもうないので FK は付けない。

CREATE TABLE dissolved_groups (
  group_id      TEXT PRIMARY KEY,
  dissolve_date TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
