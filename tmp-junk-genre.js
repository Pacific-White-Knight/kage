const Database = require('better-sqlite3');
const db = new Database(process.env.APPDATA + '\\media-ninja\\media-ninja.sqlite', {
  fileMustExist: true,
});
const junk = /^(other|unknown(\s+genre)?|genre|various(\s+artists)?|none|n\/a)$/i;
const rows = db.prepare(`
  SELECT id, genre FROM tracks WHERE genre IS NOT NULL AND genre <> ''
`).all();
const ids = rows.filter((row) => {
  const stripped = String(row.genre).replace(/^[\s<[({]+/, '').replace(/[\s>\])}]+$/, '').trim();
  return junk.test(stripped);
}).map((row) => row.id);
console.log('clearing', ids.length, 'from', [...new Set(rows.filter((r) => ids.includes(r.id)).map((r) => r.genre))]);
const upd = db.prepare(`UPDATE tracks SET genre = '' WHERE id = ?`);
const tx = db.transaction((list) => {
  for (const id of list) upd.run(id);
});
tx(ids);
const leftover = db.prepare(`
  SELECT genre, COUNT(*) AS n FROM tracks
  WHERE genre IS NOT NULL AND genre <> ''
    AND (lower(genre) LIKE '%unknown%' OR lower(genre) LIKE '%various%')
  GROUP BY genre
`).all();
console.log('leftover', leftover);
const empty = db.prepare(`SELECT COUNT(*) AS n FROM tracks WHERE genre IS NULL OR genre = ''`).get();
console.log('no genre', empty);
db.close();
