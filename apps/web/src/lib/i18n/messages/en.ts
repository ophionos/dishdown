/**
 * The English UI text: the source of truth for every language. How to add or convert text:
 *
 * - Add the English text here, in the group of its area (`nav`, `common`,
 *   `recipes`, ...). Then add the same key to every other file in this folder:
 *   `pt-PT.ts` is typed `Messages`, so a missing or extra key is a type error,
 *   and `i18n.spec.ts` refuses an empty string.
 * - In a component: `import { t } from '#lib/i18n/use.svelte.ts'` and write
 *   `{t().recipes.title}`. Call `t()` in markup, `$derived` or a handler, never
 *   once at the top of the script (the language can change while the page is open).
 * - A value in the text is a function: `count: (n: number) => ...`. A plural
 *   uses `plural(lang, n, { one, other })`. There is no `{x}` template syntax.
 * - A key that ends in `Html` holds fixed markup (for example `<code>`) and is
 *   rendered with `{@html}`. Never put a value from a user or a note in one.
 * - Not UI text, never in here: recipe content, tag, folder and meal type
 *   names, grocery categories (core, per locale), the product name
 *   "Dishdown: Redom Kitchen", and the server's English `message`. An error
 *   a user can see has a code (`lib/error-codes.ts`): its text is in
 *   `en-errors.ts`, shown by `lib/client/error-text.ts`.
 */
import type { FilterableType, ScoringDirection } from '@dishdown/core';
import { plural } from '../plural.ts';
import editor from './en-editor.ts';
import errors from './en-errors.ts';
import nutrition from './en-nutrition.ts';
import planner from './en-planner.ts';
import recipe from './en-recipe.ts';

const en = {
	// Phase B areas, each in its own file (one agent per area).
	...recipe,
	...planner,
	...editor,
	// Nutrition estimates (#44).
	...nutrition,
	// Phase C: the text of the server's and the client's error codes.
	...errors,
	nav: {
		skip: 'Skip to content',
		main: 'Main',
		recipes: 'Recipes',
		plan: 'Plan',
		list: 'List',
		pantry: 'Pantry',
		settings: 'Settings'
	},
	/** The notice that a new version of the app is waiting (routes/+layout.svelte). */
	update: { ready: 'A new version is ready', reload: 'Reload' },
	/** The time picker of the plan windows (lib/components/ClockInput.svelte). */
	clockInput: { hour: 'Hour', minute: 'Minutes', meridiem: 'AM/PM' },
	common: {
		/** The file picker (lib/components/FilePicker.svelte), in place of the browser's own text. */
		chooseFile: 'Choose a file',
		chooseFiles: 'Choose files',
		noFile: 'No file chosen',
		filesChosen: (n: number) => `${n} ${plural('en', n, { one: 'file', other: 'files' })}`,
		dropFiles: 'or drop the files here',
		save: 'Save',
		saving: 'Saving…',
		cancel: 'Cancel',
		edit: 'Edit',
		delete: 'Delete',
		reset: 'Reset',
		remove: 'Remove',
		moveUp: 'Move up',
		moveDown: 'Move down'
	},
	error: {
		notFound: 'Not found',
		notFoundHint: 'There is no page at this address.',
		offline: 'You are offline',
		failed: 'Something went wrong',
		notLoaded: 'The page could not be loaded.',
		back: 'Back to all recipes'
	},
	// The plain-text 401 and 403 answers (`lib/server/auth-answer.ts`).
	auth: {
		signIn: 'Sign in to use Dishdown.',
		notThroughProxy: 'Open Dishdown through its proxy.',
		noUser: 'The proxy did not send a user.'
	},
	recipes: {
		title: 'Recipes',
		description: 'Recipes in Dishdown: Redom Kitchen.',
		count: (n: number) => `${n} ${plural('en', n, { one: 'recipe', other: 'recipes' })}`,
		showing: (shown: number, total: number) => `Showing ${shown} of ${total} ${plural('en', total, { one: 'recipe', other: 'recipes' })}`,
		newRecipe: 'New recipe',
		emptyTitle: 'No recipes yet',
		emptyIntroHtml:
			'Dishdown reads recipes from Markdown files. Put your <code>.md</code> files in the <code>recipes</code> folder inside the data directory:',
		emptyHintHtml:
			'The default data directory is <code>./data</code> next to where the server starts, so the default folder is <code>./data/recipes/</code>. Subfolders are fine. Images go in <code>$DISHDOWN_DATA_DIR/images/</code> or next to the notes. Restart the server once after you create the folder. After that, new and changed files show up when you reload the page.',
		filter: 'Filter recipes',
		search: 'Search recipes',
		searchHint: 'Titles, tags, folders and ingredients. ing:chickpeas searches only the ingredients.',
		sort: 'Sort',
		sorts: {
			title: 'Title A–Z',
			'title-desc': 'Title Z–A',
			newest: 'Newest first',
			oldest: 'Oldest first',
			modified: 'Recently changed',
			rating: 'Highest rated'
		},
		folder: 'Folder',
		allFolders: 'All folders',
		view: 'View',
		grid: 'Grid',
		list: 'List',
		byTag: 'Filter by tag',
		allTags: 'All',
		totalTime: 'Total time',
		prepTime: 'Prep time',
		cookTime: 'Cook time',
		servings: 'Servings',
		rating: 'Rating',
		favourite: 'Favourite',
		tags: 'Tags',
		noMatch: 'No recipes match',
		noMatchHint: 'Try another search word or tag.',
		clearFilters: 'Clear filters'
	},
	timers: {
		title: 'Timers',
		done: 'Done',
		paused: 'Paused',
		running: 'Running',
		clearFinished: 'Clear finished',
		show: 'Show timers',
		hide: 'Hide timers',
		timeLeft: (time: string, status: string) => `${time} left, ${status}`,
		progress: (label: string) => `Progress of ${label}`,
		pause: (label: string) => `Pause ${label}`,
		resume: (label: string) => `Resume ${label}`,
		addMinute: '+1 min',
		addMinuteFor: (label: string) => ` for ${label}`,
		reset: (label: string) => `Reset ${label}`,
		dismiss: (label: string) => `Dismiss ${label}`,
		started: (label: string) => `Timer started: ${label}`,
		finished: (timers: readonly { recipeTitle: string; label: string }[]) =>
			`Timer done: ${timers.map((t) => `${t.recipeTitle}, ${t.label}`).join('; ')}`
	},
	settings: {
		readOnlyNote: 'You are signed in as read-only. The household settings are hidden; the choices above are saved on this device only.',
		title: 'Settings',
		appearance: 'Appearance',
		theme: 'Theme',
		themeIntro: 'Kept on this device. System follows the setting of your device.',
		themes: {
			system: 'System',
			light: 'Light',
			dark: 'Dark',
			amoled: 'AMOLED',
			eink: 'eInk'
		},
		amoledHint: 'pure black',
		einkHint: 'high contrast, no motion',
		language: 'Language',
		languageIntro:
			'Kept on this device. The recipe text and the shopping list categories follow the language of the server, not this setting.',
		units: 'Units',
		unitsIntro:
			'Kept on this device. Shows amounts and temperatures in metric or US units on recipes, cook mode, shared recipes and the shopping list. The note itself never changes.',
		unitSystems: { 'as-written': 'As written', metric: 'Metric', us: 'US' },
		clock: 'Clock',
		clockIntro: 'Applies to everyone in the household, on every device.',
		clockFormats: { '24h': '24-hour (13h30)', '12h': '12-hour (1:30 PM)' },
		features: 'Features',
		featuresIntro:
			'Turn off what your household does not use. Recipes are always on. Turning a feature off hides it and keeps its data: turn it on again to get everything back. Applies to everyone in the household, on every device.',
		featureLabels: {
			plan: 'Meal plan',
			list: 'Shopping list',
			pantry: 'Pantry',
			nutrition: 'Nutrition',
			cookHistory: 'Cook history',
			suggest: 'Suggestions',
			share: 'Share links',
			aiImport: 'AI import'
		},
		featureHints: {
			plan: 'Planned meals, leftovers and the calendar feed.',
			list: 'The shopping list, and "Add to list" on recipes and the plan.',
			pantry: 'What you already have at home, taken off the shopping list.',
			nutrition: 'Nutrition estimates in the recipe editor.',
			cookHistory: 'Notes, ratings and photos of each time you cooked a recipe.',
			suggest: 'Suggested recipes when you plan a meal.',
			share: 'Public links to a recipe, the shopping list or this week\'s plan.',
			aiImport: 'Read a recipe from a photo or a text with the AI server.'
		},
		featureNeeds: (name: string) => `Needs the ${name.toLowerCase()}.`,
		featureNoAi: 'AI import is not set up on this server.',
		modes: 'Suggester modes',
		modesIntro:
			'"Suggest" on the meal plan ranks recipes with a mode. Filters narrow the recipes; scoring rules rank what is left, and the top rule matters most. Built-in modes can be changed and reset, but not deleted.',
		offline: 'You are offline. Settings need a connection.',
		defaultMode: 'Default',
		builtIn: 'Built-in',
		moveModeUp: (name: string) => `Move ${name} up`,
		moveModeDown: (name: string) => `Move ${name} down`,
		confirmReset: 'Click again to reset',
		confirmDelete: 'Click again to delete',
		noRules: 'No scoring rules',
		filterCount: (n: number) => `${n} ${plural('en', n, { one: 'filter', other: 'filters' })}`,
		newModeName: 'New mode name',
		addMode: 'Add a mode',
		shares: 'Share links',
		sharesIntro:
			'Anyone with an active link can open what it shares: a recipe (without the cook history), the shopping list (and check items off) or this week\'s meal plan. Create a link on the recipe, list or plan page.',
		feed: 'Calendar feed',
		feedIntro:
			'Subscribe to the meal plan in a calendar app. The address shows the last 4 weeks and all planned meals. Anyone with the address can read the plan, so revoke an address you no longer use.',
		feedName: 'Name of the address',
		feedNameDefault: 'Phone calendar',
		feedCreate: 'Create an address',
		feedNone: 'No calendar addresses yet.',
		feedSubscribe: 'Subscribe',
		feedAddress: (name: string) => `Calendar address: ${name}`,
		feedRevoke: (name: string) => `Revoke ${name}`,
		api: 'API tokens',
		apiIntro:
			'A token lets another program, such as Home Assistant or an AI assistant through MCP, read and change the shopping list, the meal plan and the pantry, and search and read recipes. A read-only token cannot change anything. Revoke a token you no longer use.',
		apiName: 'Name of the token',
		apiAccess: 'Access',
		apiRead: 'Read only',
		apiWrite: 'Read and write',
		apiNameDefault: 'API token',
		apiCreate: 'Create token',
		apiNone: 'No API tokens yet.',
		apiNewTitle: 'New token',
		apiShownOnce: 'Copy this token now. It is not shown again.',
		apiTokenLabel: 'The new token',
		apiUsage: 'API address',
		apiHeader: 'Header',
		apiMcp: 'MCP address',
		apiDone: 'Done',
		apiCreated: (date: string) => `Created ${date}`,
		apiRevoke: (name: string) => `Revoke ${name}`
	},
	/** The trash on /settings (#129). */
	trash: {
		title: 'Trash',
		intro:
			'A deleted recipe moves to the trash folder in the data folder. Restore it to the folder it came from, or delete it for good. Delete for good also erases the images that only that recipe used.',
		none: 'The trash is empty.',
		deleted: (date: string) => `Deleted ${date}`,
		topFolder: 'Recipes folder',
		restore: 'Restore',
		restoreLabel: (title: string) => `Restore ${title}`,
		deleteForever: 'Delete forever',
		deleteForeverLabel: (title: string) => `Delete ${title} forever`,
		confirmDelete: 'Erase for good?',
		empty: 'Empty trash',
		confirmEmpty: (n: number) => `Erase ${n} ${plural('en', n, { one: 'recipe', other: 'recipes' })} for good?`,
		restored: 'Restored:',
		restoredAs: 'A recipe with this name exists, so it came back as:',
		erased: (n: number) =>
			n === 0 ? 'Deleted for good.' : `Deleted for good, with ${n} ${plural('en', n, { one: 'image', other: 'images' })} that only it used.`,
		emptied: (n: number) =>
			n === 0 ? 'The trash is empty.' : `The trash is empty. ${n} ${plural('en', n, { one: 'image', other: 'images' })} that only those recipes used went too.`,
		offline: 'You are offline. The trash needs a connection.'
	},
	modes: {
		name: 'Name',
		useAsDefault: 'Use as the default mode',
		filters: 'Filters',
		filtersHint: 'Narrow the recipes before scoring. All must match.',
		field: 'Field',
		chooseField: 'Choose a field',
		properties: 'Properties',
		tags: 'Tags',
		condition: 'Condition',
		operators: {
			number: { eq: 'equals', gt: 'greater than', lt: 'less than', between: 'between' },
			date: {
				eq: 'is on',
				before: 'before',
				after: 'after',
				'within-last': 'within last N days',
				'not-within-last': 'not within last N days',
				between: 'between'
			},
			boolean: { 'is-true': 'is true', 'is-false': 'is false' },
			string: { eq: 'equals', contains: 'contains', 'one-of': 'is one of' },
			tag: { has: 'has tag', 'not-has': "doesn't have tag" }
		},
		from: 'From',
		to: 'To',
		and: 'and',
		days: 'Days',
		daysUnit: 'days',
		date: 'Date',
		number: 'Number',
		value: 'Value',
		yes: 'true',
		no: 'false',
		values: 'Values, separated by commas',
		text: 'Text',
		removeFilter: 'Remove this filter',
		addFilter: '+ Add a filter',
		rules: 'Scoring rules',
		rulesHint: 'The top rule matters most.',
		property: 'Property',
		chooseProperty: 'Choose a property',
		prefer: 'Prefer',
		/** The label of the pantry scoring rule (the field `@pantry`). */
		pantryCoverage: 'Pantry coverage',
		removeRule: 'Remove this rule',
		addRule: '+ Add a rule',
		/** `detail` is the check's own (English) message; a language can show it or its own text. */
		filterInvalid: (_field: string, detail: string) => detail,
		/** Names of the built-in modes, by mode id, while the reader has not renamed them (`lib/client/mode-name.ts`). */
		builtinNames: {
			'builtin-rediscover': 'Rediscover favorite recipes',
			'builtin-go-to': 'My go-to recipes',
			'builtin-find-new': 'Find new recipes',
			'builtin-use-what-i-have': 'Use what I have'
		} as Record<string, string>,
		/**
		 * The "Prefer" label of a rule direction, as the plugin's editor phrases it.
		 * The three fields the cook history writes have their own phrases.
		 */
		direction: (field: string, type: FilterableType | null, direction: ScoringDirection) => {
			const known: Record<string, Record<ScoringDirection, string>> = {
				lastMade: { 'favor-low': 'Made longest ago', 'favor-high': 'Made most recently', 'favor-none': 'Never made' },
				favorite: { 'favor-high': 'Favorite', 'favor-low': 'Not a favorite', 'favor-none': 'No favorite mark' },
				cookedCount: { 'favor-high': 'Made most often', 'favor-low': 'Made least often', 'favor-none': 'No cook count' },
				'@pantry': { 'favor-high': 'Most ingredients in the pantry', 'favor-low': 'Fewest ingredients in the pantry', 'favor-none': 'No pantry coverage' }
			};
			const phrase = known[field]?.[direction];
			if (phrase) return phrase;
			const label = field || 'field';
			if (direction === 'favor-none') return `No ${label}`;
			if (type === 'boolean') return direction === 'favor-high' ? `Has ${label}` : `Doesn't have ${label}`;
			if (type === 'date') return direction === 'favor-high' ? `More recent ${label}` : `Less recent ${label}`;
			return direction === 'favor-high' ? `More ${label}` : `Less ${label}`;
		}
	}
};

/**
 * The shape every language fills. `en` is not `as const`, so its string leaves
 * are already `string` and functions keep their signatures.
 */
export type Messages = typeof en;

export default en;
