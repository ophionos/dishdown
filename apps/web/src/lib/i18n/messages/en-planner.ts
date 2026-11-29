/**
 * English UI text of one area, spread into `en.ts`. The rules are in the header of `en.ts`. Put each group of this
 * area here as a top-level key; `pt-PT-planner.ts` must have the same shape.
 */
import { plural } from '../plural.ts';

const area = {
	plan: {
		pageTitle: 'Meal plan',
		weeks: 'Weeks',
		previousWeek: 'Previous week',
		nextWeek: 'Next week',
		thisWeek: 'This week',
		liveHint: 'Changes from other devices appear here automatically.',
		live: 'Live',
		connecting: 'Connecting…',
		offline: 'Offline',
		offlineAction: 'You are offline, or the server did not answer. Changes to the plan need a connection.',
		openList: 'Open the list',
		noMealTypesHtml: 'There are no meal types. Add one under <strong>Meal types</strong> below.',
		today: 'Today',
		earlierDays: (days: number, meals: number) =>
			`Earlier this week: ${plural('en', days, { one: '1 day', other: `${days} days` })}, ${plural('en', meals, { one: '1 meal', other: `${meals} meals` })}`,
		other: 'Other',
		otherMeals: (date: string) => `Other meals, ${date}`,
		slotLabel: (type: string, date: string) => `${type}, ${date}`,
		// Time window
		windowHint: 'Time at home for this meal',
		notAtHome: 'Not at home',
		setTime: 'Set time',
		from: 'From',
		to: 'to',
		dateFrom: 'From',
		dateTo: 'to',
		clear: 'Clear',
		windowInvalid: 'Give a start and an end time. The end must be after the start.',
		// Adding a meal
		addMeal: 'Add a meal',
		addMealFor: (type: string, date: string) => `Add a meal: ${type}, ${date}`,
		recipeOrMeal: 'Recipe or meal',
		recipeOrMealPlaceholder: 'A recipe, or any meal',
		add: 'Add',
		suggest: 'Suggest',
		// Entries
		missingNote: '(no longer in the recipes folder)',
		leftovers: 'Leftovers',
		leftoversFrom: (date: string) => `Leftovers from ${date}`,
		redomHint: 'Extra portions for leftovers',
		onList: 'On the list',
		change: 'Change',
		changeEntry: (title: string) => `Change ${title}`,
		closeEditor: (title: string) => `Close the changes for ${title}`,
		closeEditorShort: 'Close',
		serves: (n: string) => `The recipe serves ${n}.`,
		servesScaled: (n: string, scaled: string) => `The recipe serves ${n}. At this scale: ${scaled}.`,
		tooLong: (recipe: string, window: string) => `This recipe takes ${recipe}. The window is ${window}.`,
		nobodyHome: 'Nobody is at home for this meal.',
		scale: 'Scale',
		setScale: 'Set scale',
		scaleRange: (min: number, max: number) => `The scale must be from ${min} to ${max}.`,
		redomCheck: 'Redom: make extra for leftovers',
		redomHelp:
			'The leftovers go to the next free meal, up to the end of the next day, in a meal type that takes leftovers. If no meal is free, they go to the queue.',
		extraPortions: 'Extra portions',
		extraPortionsRange: 'The extra portions must be above 0 and at most 100.',
		save: 'Save',
		date: 'Date',
		meal: 'Meal',
		move: 'Move',
		toQueue: 'To the queue',
		chooseDate: 'Choose a date, or move the meal to the queue.',
		removeFromPlan: 'Remove from the plan',
		removeEntry: (title: string) => `Remove ${title} from the plan`,
		removeEntryAndLeftovers: (title: string) => `Remove ${title} and its leftovers from the plan`,
		andLeftovers: '(and its leftovers)',
		// Queue
		queue: 'Queue',
		queueHelp: 'Meals without a date. Leftovers go here when no meal is free for them.',
		// Shopping list
		toListTitle: 'Add days to the shopping list',
		toListHelp:
			'Puts the ingredients of every planned recipe in these days on the list, with Redom portions included. Leftovers add nothing. Meals already on the list are updated, not doubled.',
		addToList: 'Add to list',
		listRangeInvalid: 'The last day must not be before the first day.',
		addedToList: (range: string) => `The meals from ${range} are on the shopping list.`,
		addedToListExcept: (range: string, names: string, n: number) =>
			`The meals from ${range} are on the shopping list, except ${names}. The recipe note is missing for ${plural('en', n, { one: 'this meal', other: 'these meals' })}.`,
		rangeText: (from: string, to: string) => `${from} to ${to}`,
		// Meal types
		mealTypes: 'Meal types',
		name: 'Name',
		moveTypeUp: (name: string) => `Move ${name} up`,
		moveTypeDown: (name: string) => `Move ${name} down`,
		removeType: (name: string) => `Remove ${name}`,
		takesLeftovers: 'Takes leftovers',
		leftoversTypeHelp:
			'Redom leftovers go to the next free meal after the Redom meal, up to the end of the next day, and only to meal types marked “Takes leftovers”. A free meal has nothing planned and is not marked “Not at home”.',
		newMealType: 'New meal type'
	},
	list: {
		pageTitle: 'Shopping list',
		empty: 'The list is empty.',
		summary: (remaining: number, checked: number) =>
			`${remaining} to buy${checked > 0 ? `, ${checked} in the basket` : ''}.`,
		live: 'Live',
		connecting: 'Connecting…',
		offline: 'Offline',
		liveHint: 'Changes from other devices appear here automatically.',
		copy: 'Copy',
		copied: 'Copied',
		addItem: 'Add an item',
		addItemPlaceholder: 'E.g. 2 kg potatoes',
		itemSuggestions: 'Items added before',
		add: 'Add',
		offlineAction:
			'You are offline, or the server did not answer. Check-offs are saved on this device; other changes need a connection.',
		refusedCheck: 'The server refused a saved check-off. It was dropped.',
		copyBlocked: 'The browser did not allow copying. Copying needs HTTPS or localhost.',
		pending: (n: number) =>
			`${n} ${plural('en', n, { one: 'check-off is', other: 'check-offs are' })} saved on this device. They are sent when the connection returns.`,
		groupBy: 'Group by',
		byAisle: 'By aisle',
		byRecipe: 'By recipe',
		removeChecked: 'Remove checked',
		uncheckAll: 'Uncheck all',
		clearConfirm: 'Click again to clear the list',
		clear: 'Clear list',
		addedByHand: 'Added by hand',
		addedByHandLower: 'added by hand',
		removeItem: (name: string) => `Remove ${name}`,
		removeFromList: 'Remove from the list',
		emptyHelpHtml: 'Add items above, or open a recipe and choose <strong>Add to list</strong>.',
		browse: 'Browse recipes',
		fromPlan: 'From the meal plan',
		plannedMeals: (n: number) => `${n} ${plural('en', n, { one: 'planned meal', other: 'planned meals' })}`,
		remove: 'Remove',
		recipesOnList: 'Recipes on this list',
		missingNote: '(no longer in the recipes folder)',
		items: (n: number) => `${n} ${plural('en', n, { one: 'item', other: 'items' })}`,
		removeRecipe: (title: string) => `Remove ${title} from the list`,
		undo: 'Undo',
		removedItem: (name: string) => `Removed “${name}”.`,
		removedItems: (n: number) => `Removed ${n} ${plural('en', n, { one: 'item', other: 'items' })}.`,
		removedRecipe: (title: string) => `Removed the recipe “${title}”.`,
		removedPlan: (n: number) => `Removed ${n} ${plural('en', n, { one: 'planned meal', other: 'planned meals' })}.`
	},
	suggest: {
		title: 'Suggestions',
		mode: 'Mode',
		closeLabel: 'Close the suggestions',
		close: 'Close',
		loading: 'Loading…',
		offline: 'You are offline. Suggestions need a connection.',
		refused: (status: number) => `The server refused the request (HTTP ${status}).`,
		away: 'Not at home for this meal: there are no suggestions.',
		noModes: 'There are no suggester modes.',
		noMatch: 'No recipe matches this mode.',
		add: 'Add',
		more: 'More',
		hidden: (n: number, window: string) =>
			`${n} ${plural('en', n, { one: 'recipe is', other: 'recipes are' })} hidden: longer than ${window}.`,
		/** The info line under each suggestion (lib/client/suggest-facts.ts). */
		facts: {
			neverMade: 'Never made',
			madeToday: 'Made today',
			madeYesterday: 'Made yesterday',
			madeDaysAgo: (n: number) => `Last made ${n} ${plural('en', n, { one: 'day', other: 'days' })} ago`,
			favorite: 'Favorite',
			neverCooked: 'Never cooked',
			madeTimes: (n: number) => `Made ${n} ${plural('en', n, { one: 'time', other: 'times' })}`,
			prep: (time: string) => `Prep ${time}`,
			cook: (time: string) => `Cook ${time}`
		}
	}
};

export default area;
