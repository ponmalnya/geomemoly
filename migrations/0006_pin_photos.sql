-- ピンに写真を複数枚登録できるようにする（docs/adr/0001-pin-photos.md）
--
--   pin_photos.content_hash : 届いた画像の SHA-256（16 進）。同じピンへの二重登録を防ぐ。
--                             NULL = この migration でコピーした行（SQL では画像の中身を読めない）
--   pin_photos.taken_at     : 撮影日時 'YYYY-MM-DDTHH:MM:SS'。visit_time と同じくタイムゾーンなしの現地時刻。NULL = 不明
--   pins.cover_photo_id     : 表紙。NULL = 写真が 1 枚もない。別のピンの写真を入れないことはアプリ側で確かめる
--
-- pins.thumbnail_key はこの migration のあとは読み書きしない。列は別の migration で消す。

CREATE TABLE pin_photos (
  photo_id     TEXT PRIMARY KEY,
  pin_id       TEXT NOT NULL REFERENCES pins (pin_id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL UNIQUE,
  content_hash TEXT,
  taken_at     TEXT,
  create_date  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (pin_id, content_hash)
);

ALTER TABLE pins ADD COLUMN cover_photo_id TEXT REFERENCES pin_photos (photo_id) ON DELETE SET NULL;
-- 写真を消すたびに「この写真を表紙にしているピン」を探す（SET NULL）ので付ける
CREATE INDEX idx_pins_cover_photo_id ON pins (cover_photo_id);

-- 今のサムネを 1 枚目の写真としてコピーして、表紙にする（論理削除中のピンも。復元で戻るように）
INSERT INTO pin_photos (photo_id, pin_id, r2_key, create_date)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
       pin_id, thumbnail_key, create_date
  FROM pins WHERE thumbnail_key IS NOT NULL;

UPDATE pins SET cover_photo_id = (SELECT photo_id FROM pin_photos WHERE pin_photos.pin_id = pins.pin_id)
 WHERE thumbnail_key IS NOT NULL;
