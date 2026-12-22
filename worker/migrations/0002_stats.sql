-- Single row for the website's footer, updated every 15 minutes. Counts rewinds, not visitors.
CREATE TABLE stats (id INTEGER PRIMARY KEY CHECK (id = 1), rewinds INTEGER NOT NULL, people INTEGER NOT NULL);
INSERT INTO stats (id, rewinds, people) SELECT 1, count(*), count(DISTINCT login) FROM rewinds;
