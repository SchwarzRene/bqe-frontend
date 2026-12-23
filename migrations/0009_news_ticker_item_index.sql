-- Deleting a row from news_items makes SQLite look for its rows in
-- news_item_tickers (ON DELETE CASCADE). The primary key starts with `ticker`,
-- so without this index each deleted headline scans the whole table, and the
-- daily clean-up alone can use up most of D1's 5 million free row reads a day.
CREATE INDEX news_item_tickers_item ON news_item_tickers (item_id);
