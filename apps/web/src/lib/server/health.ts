import { DatabaseSync } from 'node:sqlite';
import { CORE_VERSION } from '@dishdown/core';

export interface Health {
	status: 'ok';
	/** Version constant imported from @dishdown/core: proves the workspace link. */
	core: string;
	/** SQLite version from the built-in node:sqlite module. */
	sqlite: string;
	/** Number of recipes in the index. */
	recipes: number;
}

export function getHealth(recipes: number): Health {
	const db = new DatabaseSync(':memory:');
	try {
		const row = db.prepare('SELECT sqlite_version() AS version').get() as
			| { version: string }
			| undefined;
		if (!row) throw new Error('sqlite_version() returned no row');
		return { status: 'ok', core: CORE_VERSION, sqlite: row.version, recipes };
	} finally {
		db.close();
	}
}
