/**
 * Share links (DESIGN.md §11 step 6e, **Decided**): `/s/<token>` is a public,
 * read-only page of one recipe. Rows are in `share_link` (migration 5).
 *
 * Rules that the public routes depend on:
 * - The token is 128 bits from the system's random source.
 * - `resolve` gives a recipe only for a row that exists and has not expired.
 *   An unknown, revoked or expired token and a note that is gone all answer
 *   null, so the route gives the same 404 for each.
 * - Revoke deletes the row. An expired row is deleted on the next write or
 *   listing.
 * - The shared view (`sharedView`) is built for the public: no frontmatter
 *   beyond what the page shows, no cook history, no links into the app, and
 *   image URLs below `/s/<token>/images/`. `sharedImage` allows only the image
 *   paths that this view refers to.
 */
import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import {
	MAX_SHARES_PER_RECIPE,
	SHARE_EXPIRY_DAYS,
	SHARE_TOKEN,
	sharePath,
	type ShareExpiry,
	type ShareLinkView,
	type ShareOp
} from '#lib/share-types.ts';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { RecipeView } from '#lib/recipe-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { buildRecipeView } from './recipe-view.ts';
import { transaction } from './db.ts';

interface ShareRow {
	token: string;
	recipe_path: string;
	recipe_title: string;
	created_at: string;
	created_by: string | null;
	expires_at: string | null;
}

/** An operation the store refuses, with a message for the client. */
export class ShareError extends Error {
	override name = 'ShareError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 400 | 404 | 409,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

/** Frontmatter keys the shared page shows: the source link and the nutrition numbers. */
const SHARED_FRONTMATTER = ['source', 'calories', 'carbs', 'fat', 'protein'] as const;

const IMAGES_PREFIX = '/images/';

interface SharedView {
	generation: number;
	path: string;
	view: RecipeView;
	/** Decoded paths below `/images/` that the view refers to. */
	images: Set<string>;
}

export class ShareStore {
	private readonly views = new Map<string, SharedView>();

	constructor(
		private readonly db: DatabaseSync,
		private readonly index: RecipeIndex,
		private readonly locale: string,
		private readonly now: () => Date = () => new Date()
	) {}

	/** Applies one operation. `create` answers the new link. */
	apply(op: ShareOp, userId: string | null): ShareLinkView | null {
		switch (op.op) {
			case 'create':
				return this.create(op.slug, op.expiry, userId);
			case 'revoke':
				this.revoke(op.token);
				return null;
		}
	}

	create(slug: string, expiry: ShareExpiry, userId: string | null): ShareLinkView {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new ShareError('recipeNotFound', 'Recipe not found.', 404);
		const now = this.now();
		const days = SHARE_EXPIRY_DAYS[expiry];
		const expiresAt = days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString();
		const token = randomBytes(16).toString('base64url');
		transaction(this.db, () => {
			this.prune(now);
			const count = (this.db.prepare('SELECT COUNT(*) AS n FROM share_link WHERE recipe_path = ?').get(recipe.path) as { n: number }).n;
			if (count >= MAX_SHARES_PER_RECIPE) {
				throw new ShareError('tooManyShares', `A recipe can have at most ${MAX_SHARES_PER_RECIPE} share links. Revoke one first.`, 409, {
					max: MAX_SHARES_PER_RECIPE
				});
			}
			this.db
				.prepare('INSERT INTO share_link (token, recipe_path, recipe_title, created_at, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
				.run(token, recipe.path, recipe.title, now.toISOString(), userId, expiresAt);
		});
		return this.toView(this.row(token)!);
	}

	/** Deletes the link. A token that is already gone is not an error, so a repeated request is harmless. */
	revoke(token: string): void {
		this.db.prepare('DELETE FROM share_link WHERE token = ?').run(token);
		this.views.delete(token);
	}

	/** The active links of one recipe, newest first. */
	forRecipe(path: string): ShareLinkView[] {
		return this.rows('WHERE recipe_path = ?', path).map((r) => this.toView(r));
	}

	/** Every active link, newest first. */
	all(): ShareLinkView[] {
		return this.rows('').map((r) => this.toView(r));
	}

	/** The recipe an active link shares, or null. */
	resolve(token: string): IndexedRecipe | null {
		if (!SHARE_TOKEN.test(token)) return null;
		const row = this.row(token);
		if (!row || this.expired(row, this.now())) return null;
		return this.index.byFilePath(row.recipe_path) ?? null;
	}

	/** The public page data of an active link, or null. */
	sharedView(token: string): RecipeView | null {
		return this.shared(token)?.view ?? null;
	}

	/**
	 * True when `path` (decoded, below `/images/`) is an image that the shared
	 * recipe refers to. Any other image of the household stays private.
	 */
	sharedImage(token: string, path: string): boolean {
		return this.shared(token)?.images.has(path) ?? false;
	}

	private shared(token: string): SharedView | null {
		const recipe = this.resolve(token);
		if (!recipe) {
			this.views.delete(token);
			return null;
		}
		const cached = this.views.get(token);
		if (cached && cached.generation === this.index.generation && cached.path === recipe.path) return cached;
		// Old entries (other generations, revoked links) do not pile up.
		for (const [key, value] of this.views) if (value.generation !== this.index.generation) this.views.delete(key);
		const built = this.build(token, recipe);
		this.views.set(token, built);
		return built;
	}

	private build(token: string, recipe: IndexedRecipe): SharedView {
		const images = new Set<string>();
		const base = `${sharePath(token)}/images/`;
		const view = buildRecipeView(this.index, recipe, this.locale, {
			mapImage: (url) => {
				// An external URL stays as it is; a file of this app is served below the share.
				if (!url.startsWith(IMAGES_PREFIX)) return url;
				const rest = url.slice(IMAGES_PREFIX.length);
				images.add(rest.split('/').map((s) => decodeURIComponent(s)).join('/'));
				return base + rest;
			}
		});
		const frontmatter: Record<string, unknown> = {};
		for (const key of SHARED_FRONTMATTER) {
			const value = recipe.frontmatter[key];
			if (typeof value === 'string' || typeof value === 'number') frontmatter[key] = value;
		}
		return {
			generation: this.index.generation,
			path: recipe.path,
			images,
			view: {
				...view,
				// The token stands for the recipe: the slug and the path stay private.
				slug: token,
				path: '',
				frontmatter,
				meta: { ...view.meta, favorite: false, cookedCount: 0, lastMade: null },
				warnings: [],
				history: [],
				modified: 0
			}
		};
	}

	private row(token: string): ShareRow | undefined {
		return this.db.prepare('SELECT * FROM share_link WHERE token = ?').get(token) as ShareRow | undefined;
	}

	private rows(where: string, ...params: string[]): ShareRow[] {
		const now = this.now();
		this.prune(now);
		return this.db.prepare(`SELECT * FROM share_link ${where} ORDER BY created_at DESC, token`).all(...params) as unknown as ShareRow[];
	}

	private expired(row: ShareRow, now: Date): boolean {
		return row.expires_at !== null && row.expires_at <= now.toISOString();
	}

	/** Deletes the expired rows. ISO timestamps in UTC sort as text. */
	private prune(now: Date): void {
		this.db.prepare('DELETE FROM share_link WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now.toISOString());
	}

	private toView(row: ShareRow): ShareLinkView {
		return {
			token: row.token,
			recipeTitle: row.recipe_title,
			recipeSlug: this.index.byFilePath(row.recipe_path)?.slug ?? null,
			createdAt: row.created_at,
			expiresAt: row.expires_at,
			createdBy: row.created_by
		};
	}
}
