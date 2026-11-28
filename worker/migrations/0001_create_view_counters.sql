CREATE TABLE site_stats (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pv INTEGER NOT NULL CHECK (pv >= 0),
    uv INTEGER NOT NULL CHECK (uv >= 0)
) STRICT;

INSERT INTO site_stats (id, pv, uv) VALUES (1, 0, 0);

CREATE TABLE article_views (
    slug TEXT PRIMARY KEY,
    pv INTEGER NOT NULL CHECK (pv >= 0)
) STRICT, WITHOUT ROWID;

CREATE TABLE daily_visitors (
    day TEXT NOT NULL CHECK (length(day) = 8 AND day NOT GLOB '*[^0-9]*'),
    visitor_hash TEXT NOT NULL CHECK (length(visitor_hash) = 64 AND visitor_hash NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (day, visitor_hash)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER count_new_visitor
AFTER INSERT ON daily_visitors
BEGIN
    UPDATE site_stats SET uv = uv + 1 WHERE id = 1;
END;
