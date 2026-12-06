/**
 * English UI text of one area, spread into `en.ts`. The rules are in the header of `en.ts`. Area: the recipe page, its
 * cook history, "Add to list" and share links.
 */
import { plural } from '../plural.ts';
import type { Language } from '../languages.ts';

const area = {
	recipe: {
		allRecipes: 'All recipes',
		tags: 'Tags',
		favourite: 'Favourite',
		favouriteHidden: '(favourite)',
		prep: 'Prep',
		cook: 'Cook',
		total: 'Total',
		serves: 'Serves',
		rating: 'Rating',
		cooked: 'Cooked',
		lastMade: 'Last made',
		diet: 'Diet',
		allergens: 'Allergens',
		nutrition: { calories: 'Calories', carbs: 'Carbs', fat: 'Fat', protein: 'Protein' },
		source: 'Source',
		opensInNewTab: ' (opens in a new tab)',
		problemsLabel: 'Problems in this note',
		problemsTitle: 'This note has problems:',
		servings: 'Servings',
		scale: 'Scale',
		fewerServings: 'Fewer servings',
		smaller: 'Smaller',
		moreServings: 'More servings',
		larger: 'Larger',
		servingsUnit: ' servings',
		scalePreset: 'Scale ',
		cookMode: 'Cook mode',
		print: 'Print',
		allSteps: 'All steps',
		stepByStep: 'Step by step',
		stepOf: (n: number, total: number) => `Step ${n} of ${total}`,
		previousStep: 'Previous',
		nextStep: 'Next',
		forThisStep: 'For this step',
		/** Hidden text before a step's duration button: "Start a timer for 5 minutes". */
		startTimerFor: 'Start a timer for',
		wakeOn: 'The screen stays on.',
		wakePending: 'Keeping the screen on…',
		wakeUnsupported: 'This browser cannot keep the screen on here (it needs HTTPS).',
		wakeFailed: 'The screen could not be kept on.',
		sections: 'Recipe sections',
		ingredients: 'Ingredients',
		method: 'Method',
		notes: 'Notes',
		history: 'History',
		usedIn: 'Used in',
		uncheckAll: 'Uncheck all'
	},
	history: {
		title: 'Cook history',
		markCooked: 'Mark as cooked',
		notCooked: 'Not cooked yet.',
		date: 'Date',
		photo: 'Photo',
		replacePhoto: 'Replace photo',
		note: 'Note',
		notePlaceholder: 'How did it go?',
		removePhoto: 'Remove the photo',
		addToHistory: 'Add to history',
		photoFrom: (date: string) => `Photo from ${date}`,
		confirmDelete: 'Click again to delete',
		unreadableImage: 'This file could not be read as an image.',
		noConnectionPhoto: 'No connection to the server. Nothing was saved.',
		photoRefused: (status: number) => `The server refused the photo (HTTP ${status}).`,
		offlineSave: 'You are offline, or the server did not answer. The cook history needs a connection.',
		offlinePhoto: 'You are offline. The cook history needs a connection.'
	},
	pantryUse: {
		title: 'Take from the pantry',
		intro: 'These ingredients are in the pantry. Take the amounts used?',
		take: 'Take',
		skip: 'Skip',
		removed: 'removed',
		unitsDiffer: 'units do not match',
		taken: 'Taken from the pantry'
	},
	addToList: {
		onList: 'On the list',
		add: 'Add to list',
		viewList: 'View list',
		/** Badge on salt, pepper, water and "to taste" lines, which start not selected. */
		staple: 'Staple',
		/** Badge on a row that comes from a linked recipe (`- [[Hollandaise]]`). */
		fromRecipe: (title: string) => `from ${title}`,
		updateTitle: 'Update the shopping list',
		addTitle: 'Add to the shopping list',
		scaleNote: (listScale: string) => `It is on the list at ${listScale}. Saving uses the amounts shown here.`,
		selectAll: 'Select all',
		selectNone: 'Select none',
		removeFromList: 'Remove from list',
		addCount: (n: number) => `Add ${n}`,
		/** "Add to list" without a connection (#135): the add waits on the device. */
		savedOffline: 'Saved on this device. It goes to the list when you are online.'
	},
	share: {
		share: 'Share',
		title: 'Share this recipe',
		intro: 'Anyone with the link can read this recipe, without the cook history, until it expires or you revoke it.',
		linkWorksFor: 'Link works for',
		createLink: 'Create link',
		close: 'Close',
		revoke: 'Revoke',
		/** Opens the device's share sheet (shown only where the browser has one). */
		shareVia: 'Send',
		copy: 'Copy',
		copied: 'Copied',
		copyHint: 'Press Ctrl+C to copy',
		address: 'Share link address',
		noLinksAll: 'No active share links.',
		noLinksRecipe: 'No active links for this recipe.',
		noLinksList: 'No active links to the shopping list.',
		noLinksPlan: 'No active links to the meal plan.',
		listTitle: 'Share the shopping list',
		listIntro:
			'Anyone with the link sees the shopping list as it changes and can check items off and on. They cannot add, change or remove items. A check-off shows the name you give the link, until it expires or you revoke it.',
		planTitle: 'Share this week\'s plan',
		planIntro:
			'Anyone with the link sees this week\'s meals, from Monday to Sunday, and can open the recipes of those meals. The link follows the current week until it expires or you revoke it.',
		shopField: 'Shop',
		allShops: 'All shops',
		labelField: 'Name (optional)',
		labelHelp: 'Shown as who checked items',
		linkList: 'Shopping list',
		linkListShop: (shop: string) => `Shopping list: ${shop}`,
		linkPlan: 'Meal plan: this week',
		linkLabel: (label: string) => `Name: ${label}`,
		gone: '(no longer in the recipes folder)',
		offline: 'You are offline. Share links need a connection.',
		expiryChoices: { '1d': '1 day', '7d': '7 days', '30d': '30 days', never: 'Never' },
		neverExpires: 'Never expires',
		expiryUnknown: 'Expiry unknown',
		expiresOn: (date: string) => `Expires ${date}`,
		expired: 'Expired',
		expiresSoon: 'Expires in less than an hour',
		expiresInHours: (lang: Language, n: number) =>
			`Expires in ${n} ${plural(lang, n, { one: 'hour', other: 'hours' })}`,
		expiresInDays: (lang: Language, n: number) => `Expires in ${n} ${plural(lang, n, { one: 'day', other: 'days' })}`
	},
	/** The public pages of list and plan links (#140). */
	sharedPage: {
		listTitle: 'Shopping list',
		listShopTitle: (shop: string) => `Shopping list: ${shop}`,
		listEmpty: 'There is nothing to buy.',
		listLeft: (n: number) => `${n} to buy`,
		listLive: 'Live',
		listConnecting: 'Connecting…',
		listOffline: 'Offline',
		listItems: 'Items',
		planTitle: 'This week',
		planWeek: (from: string, to: string) => `${from} to ${to}`,
		planNothing: 'Nothing planned',
		planOther: 'Other',
		planNotAtHome: 'Not at home',
		planLeftovers: 'Leftovers',
		backToWeek: 'Back to the week'
	}
};

export default area;
