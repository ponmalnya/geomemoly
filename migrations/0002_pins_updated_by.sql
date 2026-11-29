-- ピンの最終更新者・最終更新日時（2026-11-29 レビューで追加）
-- 0001 は remote に適用済みかもしれないので書き換えず、ここで列を足す。
--
--   updated_by  : 最後に更新した人（users への FK）。NULL = まだ誰も更新していない
--   update_date : 最後に更新した日時（TEXT, ISO 8601 UTC）。NULL = まだ誰も更新していない
--
-- 作るときは両方 NULL のまま。どの操作で更新するかはアプリ側（src/routes/pins.ts）。
-- pins.user_id と同じく ON DELETE は付けない（NO ACTION）。退会時は退会済みユーザーに
-- 付け替えてから users を消す（付け替え忘れは FK でエラーになる）。
-- SQLite の ADD COLUMN で REFERENCES を付けるときは DEFAULT が NULL である必要がある（ここは NULL）。

ALTER TABLE pins ADD COLUMN updated_by TEXT REFERENCES users (user_id);
ALTER TABLE pins ADD COLUMN update_date TEXT;
