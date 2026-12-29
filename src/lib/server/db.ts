import { DatabaseSync } from 'node:sqlite';
import { ALL, META } from '#lib/panels/index.ts';

export const db = new DatabaseSync(process.env.DB_PATH ?? 'dash.db', { timeout: 5000 });

/* fn in one transaction: all of its writes land, or none if it throws. */
export function tx<T>(fn: () => T): T {
	db.exec('BEGIN');
	try {
		const out = fn();
		db.exec('COMMIT');
		return out;
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}

db.exec(`
	CREATE TABLE IF NOT EXISTS uptime (service TEXT NOT NULL, ts INTEGER NOT NULL, up INTEGER NOT NULL);
	CREATE INDEX IF NOT EXISTS uptime_ts ON uptime (ts);
	CREATE TABLE IF NOT EXISTS sessions (project TEXT NOT NULL, start INTEGER NOT NULL, "end" INTEGER);
	CREATE TABLE IF NOT EXISTS presets (name TEXT PRIMARY KEY, pos INTEGER NOT NULL, layout TEXT NOT NULL);
	CREATE TABLE IF NOT EXISTS panels (id TEXT PRIMARY KEY, kind TEXT NOT NULL, settings TEXT NOT NULL);
	CREATE TABLE IF NOT EXISTS speedtest (ts INTEGER PRIMARY KEY, down REAL, up REAL, ping REAL);
	CREATE TABLE IF NOT EXISTS limits (name TEXT PRIMARY KEY, amount INTEGER NOT NULL);
	CREATE TABLE IF NOT EXISTS bills (name TEXT PRIMARY KEY, amount INTEGER NOT NULL, due INTEGER NOT NULL, since INTEGER);
	CREATE TABLE IF NOT EXISTS shares (name TEXT PRIMARY KEY, pct INTEGER NOT NULL, goal INTEGER);
	CREATE TABLE IF NOT EXISTS shops (shop TEXT PRIMARY KEY, kind TEXT NOT NULL);
	CREATE TABLE IF NOT EXISTS statements (account TEXT NOT NULL, month TEXT NOT NULL, name TEXT NOT NULL, balance INTEGER NOT NULL, PRIMARY KEY (account, month));
	CREATE TABLE IF NOT EXISTS transactions (account TEXT NOT NULL, month TEXT NOT NULL, day TEXT NOT NULL, text TEXT NOT NULL, shop TEXT NOT NULL, cents INTEGER NOT NULL);
`);

/* Glance, the preset every load opens on: the panels for a look in passing (all but the kinds whose meta says
   glance: false), at their homes. */
const glance = Object.fromEntries(Object.entries(ALL).filter(([id]) => META[id].glance !== false));
db.prepare("INSERT OR IGNORE INTO presets VALUES ('glance', 0, ?)").run(JSON.stringify(glance));
