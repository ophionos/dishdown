/**
 * Share links: `/s/<token>` is a public page of one recipe, of the shopping
 * list or of this week's plan (#140). Rows are in `share_link` (migration 5,
 * kinds from migration 15).
 *
 * Rules that the public routes depend on:
 * - The token is 128 bits from the system's random source.
 * - `link` gives a row only when it exists and has not expired; `resolve`
 *   gives the recipe of a recipe link.
 *   An unknown, revoked or expired token and a note that is gone all answer
 *   null, so the route gives the same 404 for each.
 * - Revoke deletes the row. An expired row is deleted on the next write or
 *   listing.
 * - The shared view (`sharedView`) is built for the public: no frontmatter
 *   beyond what the page shows, no cook history, no links into the app, and
 *   image URLs below `/s/<token>/images/`. `sharedImage` allows only the image
 *   paths that this view refers to.
 * - A plan link (#140) grants the recipes of the meals of this week only, by
 *   the server's date: `sharedPlanRecipe` answers a recipe by its id under the
 *   link (`planRecipeId`, a hash of the token and the path, so the path stays
 *   private), and `sharedImage` allows the images of those recipes.
 * - A list link carries no recipe: its page and its check-offs are in
 *   `shared-pages.ts`.
 */
import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import {
	MAX_SHARES_PER_KIND,
	MAX_SHARES_PER_RECIPE,
	SHARE_EXPIRY_DAYS,
	SHARE_TOKEN,
	sharePath,
	type ShareExpiry,
	type ShareKind,
	type ShareLinkView,
	type ShareOp
} from '#lib/share-types.ts';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { RecipeView } from '#lib/recipe-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { buildRecipeView } from './recipe-view.ts';
import { StatementCache, transaction } from './db.ts';

interface ShareRow {
	token: string;
	kind: ShareKind;
	recipe_path: string | null;
	recipe_title: string | null;
	shop: string | null;
	label: string | null;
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

/** An active link, as the public routes need it (#140). */
export interface ActiveShare {
	token: string;
	kind: ShareKind;
	/** A list link's shop, or null for all shops. */
	shop: string | null;
	label: string | null;
}

/**
 * The id of a recipe under a plan link (#140): 16 base64url characters of
 * the SHA-256 of the token and the path. Stable while the link and the path
 * stay, and it does not show the path.
 */
export function planRecipeId(token: string, path: string): string {
	return createHash('sha256').update(`${token}\0${path}`).digest('base64url').slice(0, 16);
}

export const PLAN_RECIPE_ID = /^[A-Za-z0-9_-]{16}$/;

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
		private readonly now: () => Date = () => new Date(),
		/** The paths of the recipes of this week's meals (#140), for plan links. */
		private readonly weekRecipePaths: () => readonly string[] = () => []
	) {
		this.statements = new StatementCache(db);
	}

	private readonly statements: StatementCache;

	/** Applies one operation. `create` answers the new link. */
	apply(op: ShareOp, userId: string | null): ShareLinkView | null {
		switch (op.op) {
			case 'create':
				if (op.kind === 'recipe') return this.create(op.slug, op.expiry, userId, op.label);
				return this.createOther(op.kind, op.kind === 'list' ? op.shop : null, op.expiry, userId, op.label);
			case 'revoke':
				this.revoke(op.token);
				return null;
		}
	}

	create(slug: string, expiry: ShareExpiry, userId: string | null, label: string | null = null): ShareLinkView {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new ShareError('recipeNotFound', 'Recipe not found.', 404);
		return this.insert({ kind: 'recipe', recipe_path: recipe.path, recipe_title: recipe.title, shop: null, label }, expiry, userId, () => {
			const count = (this.statements.prepare('SELECT COUNT(*) AS n FROM share_link WHERE recipe_path = ?').get(recipe.path) as { n: number }).n;
			if (count >= MAX_SHARES_PER_RECIPE) {
				throw new ShareError('tooManyShares', `A recipe can have at most ${MAX_SHARES_PER_RECIPE} share links. Revoke one first.`, 409, {
					max: MAX_SHARES_PER_RECIPE
				});
			}
		});
	}

	/** A link of the shopping list (one shop, or null for all) or of this week's plan (#140). */
	createOther(kind: 'list' | 'plan', shop: string | null, expiry: ShareExpiry, userId: string | null, label: string | null = null): ShareLinkView {
		return this.insert({ kind, recipe_path: null, recipe_title: null, shop: kind === 'list' ? shop : null, label }, expiry, userId, () => {
			const count = (this.statements.prepare('SELECT COUNT(*) AS n FROM share_link WHERE kind = ?').get(kind) as { n: number }).n;
			if (count >= MAX_SHARES_PER_KIND) {
				throw new ShareError('tooManyShares', `There can be at most ${MAX_SHARES_PER_KIND} links of this kind. Revoke one first.`, 409, {
					max: MAX_SHARES_PER_KIND
				});
			}
		});
	}

	private insert(
		fields: Pick<ShareRow, 'kind' | 'recipe_path' | 'recipe_title' | 'shop' | 'label'>,
		expiry: ShareExpiry,
		userId: string | null,
		checkLimit: () => void
	): ShareLinkView {
		const now = this.now();
		const days = SHARE_EXPIRY_DAYS[expiry];
		const expiresAt = days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString();
		const token = randomBytes(16).toString('base64url');
		transaction(this.db, () => {
			this.prune(now);
			checkLimit();
			this.statements
				.prepare(
					'INSERT INTO share_link (token, kind, recipe_path, recipe_title, shop, label, created_at, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
				)
				.run(token, fields.kind, fields.recipe_path, fields.recipe_title, fields.shop, fields.label, now.toISOString(), userId, expiresAt);
		});
		return this.toView(this.row(token)!);
	}

	/** Deletes the link. A token that is already gone is not an error, so a repeated request is harmless. */
	revoke(token: string): void {
		this.statements.prepare('DELETE FROM share_link WHERE token = ?').run(token);
		for (const key of this.views.keys()) if (key.startsWith(`${token}\0`)) this.views.delete(key);
	}

	/** The active links of one recipe, newest first. */
	forRecipe(path: string): ShareLinkView[] {
		return this.rows('WHERE recipe_path = ?', path).map((r) => this.toView(r));
	}

	/** Every active link, newest first. */
	all(): ShareLinkView[] {
		return this.rows('').map((r) => this.toView(r));
	}

	/** An active link of any kind, or null (unknown, revoked or expired). */
	link(token: string): ActiveShare | null {
		const row = this.activeRow(token);
		return row ? { token: row.token, kind: row.kind, shop: row.shop, label: row.label } : null;
	}

	/** The recipe an active recipe link shares, or null. */
	resolve(token: string): IndexedRecipe | null {
		const row = this.activeRow(token);
		if (!row || row.kind !== 'recipe' || row.recipe_path === null) return null;
		return this.index.byFilePath(row.recipe_path) ?? null;
	}

	/** The recipes a plan link grants now (#140): those of this week's meals that are in the index. */
	private planRecipes(token: string): IndexedRecipe[] {
		const row = this.activeRow(token);
		if (!row || row.kind !== 'plan') return [];
		const out = new Map<string, IndexedRecipe>();
		for (const path of this.weekRecipePaths()) {
			const recipe = this.index.byFilePath(path);
			if (recipe) out.set(recipe.path, recipe);
		}
		return [...out.values()];
	}

	/** The public view of a recipe of this week's plan under a plan link (#140), by its id, or null. */
	sharedPlanRecipe(token: string, id: string): RecipeView | null {
		if (!PLAN_RECIPE_ID.test(id)) return null;
		const recipe = this.planRecipes(token).find((r) => planRecipeId(token, r.path) === id);
		return recipe ? this.cachedView(token, recipe).view : null;
	}

	private activeRow(token: string): ShareRow | null {
		if (!SHARE_TOKEN.test(token)) return null;
		const row = this.row(token);
		if (!row || this.expired(row, this.now())) return null;
		return row;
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
		if (this.shared(token)?.images.has(path)) return true;
		// A plan link (#140): the images of this week's recipes.
		return this.planRecipes(token).some((r) => this.cachedView(token, r).images.has(path));
	}

	private shared(token: string): SharedView | null {
		const recipe = this.resolve(token);
		if (!recipe) {
			this.views.delete(token);
			return null;
		}
		return this.cachedView(token, recipe);
	}

	/** The view of `recipe` under `token`, kept per link and path until the index changes. */
	private cachedView(token: string, recipe: IndexedRecipe): SharedView {
		const key = `${token}\0${recipe.path}`;
		const cached = this.views.get(key);
		if (cached && cached.generation === this.index.generation && cached.path === recipe.path) return cached;
		// Old entries (other generations, revoked links) do not pile up.
		for (const [k, value] of this.views) if (value.generation !== this.index.generation) this.views.delete(k);
		const built = this.build(token, recipe);
		this.views.set(key, built);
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
		return this.statements.prepare('SELECT * FROM share_link WHERE token = ?').get(token) as ShareRow | undefined;
	}

	private rows(where: string, ...params: string[]): ShareRow[] {
		const now = this.now();
		this.prune(now);
		return this.statements.prepare(`SELECT * FROM share_link ${where} ORDER BY created_at DESC, token`).all(...params) as unknown as ShareRow[];
	}

	private expired(row: ShareRow, now: Date): boolean {
		return row.expires_at !== null && row.expires_at <= now.toISOString();
	}

	/** Deletes the expired rows. ISO timestamps in UTC sort as text. */
	private prune(now: Date): void {
		this.statements.prepare('DELETE FROM share_link WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now.toISOString());
	}

	private toView(row: ShareRow): ShareLinkView {
		return {
			token: row.token,
			kind: row.kind,
			recipeTitle: row.recipe_title,
			recipeSlug: row.recipe_path === null ? null : (this.index.byFilePath(row.recipe_path)?.slug ?? null),
			shop: row.shop,
			label: row.label,
			createdAt: row.created_at,
			expiresAt: row.expires_at,
			createdBy: row.created_by
		};
	}
}
