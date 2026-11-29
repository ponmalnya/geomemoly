-- invites.is_approved → is_accepted に名前を変える（HANDOFF §5「まだ決まっていないもの」1 の仮決め）
--
-- 中身は「招待された人がグループに参加済みか」。「承認」はユースケースでは
-- 「システム管理者が Access にメールを追加する」ことを指していて別物なので、名前をそろえる。
-- API（#5）が列を使い始める前に変えておく（あとで変えるとコードとデータの両方を直すことになる）。
-- SQLite 3.25 以降の RENAME COLUMN は CHECK 制約の中の列名も一緒に書き換える。

ALTER TABLE invites RENAME COLUMN is_approved TO is_accepted;
