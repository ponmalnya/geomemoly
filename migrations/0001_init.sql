-- geomemoly 初期スキーマ
-- もと：Googleスプレッドシート「テーブル設計」（2026-11-29時点）
--
-- 型のルール（D1 = SQLite なので専用の型がない）
--   ID       : TEXT（UUID。アプリ側で crypto.randomUUID() を使う）
--   日時     : TEXT（ISO 8601, UTC。例 2026-11-29T04:00:00.000Z）
--   日付のみ : TEXT（YYYY-MM-DD）
--   真偽値   : INTEGER（0 / 1）
--
-- D1 は外部キー制約が常に有効（PRAGMA foreign_keys = ON 相当）。
-- ON DELETE は 決定事項.md に合わせている：
--   members / pin_tags            → 親が消えたら一緒に消す（CASCADE）
--   pins / tags / invites の group → 解散したら一緒に消す（CASCADE）
--   pins.user_id / invites.invited_by / groups.host_user_id
--                                 → 付け替えはアプリ側でやる。付け替え忘れで
--                                   users を消そうとしたらエラーになる（NO ACTION）

CREATE TABLE users (
  user_id         TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  mail_address    TEXT UNIQUE,                 -- 退会済みユーザーの行だけ NULL
  is_deleted_user INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted_user IN (0, 1)),
  create_date     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- 普通のユーザーはメール必須、退会済みユーザーの行はメールなし
  CHECK (
    (is_deleted_user = 0 AND mail_address IS NOT NULL) OR
    (is_deleted_user = 1 AND mail_address IS NULL)
  )
);

-- 退会済みユーザー用の特別な1行（IDは固定値。アプリ側でも同じ値を定数で持つ）
INSERT INTO users (user_id, name, mail_address, is_deleted_user)
VALUES ('00000000-0000-0000-0000-000000000000', '退会済みユーザー', NULL, 1);

CREATE TABLE groups (
  group_id     TEXT PRIMARY KEY,
  group_name   TEXT NOT NULL,
  host_user_id TEXT NOT NULL REFERENCES users (user_id),
  create_date  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE members (
  group_id   TEXT NOT NULL REFERENCES groups (group_id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  can_edit   INTEGER NOT NULL DEFAULT 0 CHECK (can_edit IN (0, 1)),
  can_delete INTEGER NOT NULL DEFAULT 0 CHECK (can_delete IN (0, 1)),
  can_invite INTEGER NOT NULL DEFAULT 0 CHECK (can_invite IN (0, 1)),
  join_date  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (group_id, user_id)
);
-- 「自分が入っているグループ一覧」用（PKは group_id が先頭なので user_id 単体では効かない）
CREATE INDEX idx_members_user_id ON members (user_id);

CREATE TABLE pins (
  pin_id        TEXT PRIMARY KEY,
  group_id      TEXT NOT NULL REFERENCES groups (group_id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users (user_id),
  title         TEXT NOT NULL,
  visit_date    TEXT,                          -- YYYY-MM-DD
  description   TEXT,
  thumbnail_key TEXT,                          -- R2 のオブジェクトキー
  latitude      REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude     REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  delete_date   TEXT,                          -- NULL なら削除されていない
  create_date   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_pins_group_id ON pins (group_id);

CREATE TABLE tags (
  tag_id      TEXT PRIMARY KEY,
  group_id    TEXT NOT NULL REFERENCES groups (group_id) ON DELETE CASCADE,
  tag_name    TEXT NOT NULL,
  create_date TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (group_id, tag_name)                  -- 同じグループに同名タグを作らせない
);

CREATE TABLE pin_tags (
  pin_id TEXT NOT NULL REFERENCES pins (pin_id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (tag_id) ON DELETE CASCADE,
  PRIMARY KEY (pin_id, tag_id)
);

CREATE TABLE invites (
  invite_id    TEXT PRIMARY KEY,
  group_id     TEXT NOT NULL REFERENCES groups (group_id) ON DELETE CASCADE,
  mail_address TEXT NOT NULL,                  -- 招待された人はまだ users にいないので FK にしない
  invited_by   TEXT NOT NULL REFERENCES users (user_id),
  expire_date  TEXT NOT NULL,
  is_approved  INTEGER NOT NULL DEFAULT 0 CHECK (is_approved IN (0, 1)),
  create_date  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- ログイン時に「自分宛ての招待」を探す用
CREATE INDEX idx_invites_mail_address ON invites (mail_address);
