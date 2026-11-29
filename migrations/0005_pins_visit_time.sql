-- ピンの訪問時刻（#18。将来のスケジュール機能で使う）
-- 0001〜0004 は remote に適用済みかもしれないので書き換えず、ここで列を足す。
--
--   visit_time : 訪問した時刻。TEXT の 'HH:MM'（24 時間、秒は持たない）。NULL = 時刻なし
--
-- 時刻は「その場所での現地の時計の時刻」をそのまま入れる。タイムゾーンは持たない・変換しない
-- （visit_date も同じ考え方の YYYY-MM-DD。写真の EXIF の DateTimeOriginal もタイムゾーンなしの現地時刻）。
-- 日付と時刻は別の列のまま（visit_date を日時の 1 列にまとめると、既存の行と API の形が変わるため）。
--
-- 時刻だけあって日付がない状態は作らせない（CHECK）。PATCH で日付だけ消そうとしたときもここで止まる。
-- 制約に名前を付けているのは、アプリ側でエラーメッセージから見分けるため（src/routes/pins.ts）

ALTER TABLE pins ADD COLUMN visit_time TEXT
  CONSTRAINT pins_visit_time_needs_date CHECK (visit_time IS NULL OR visit_date IS NOT NULL);
