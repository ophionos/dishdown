/**
 * English UI text of one area, spread into `en.ts`. The rules are in the header of `en.ts`.
 * `pt-PT-nutrition.ts` must have the same shape.
 *
 * Groups: `nutrition` (the estimate panel of the edit page, #44),
 * `nutritionSources` (the "Nutrition sources" section of /settings).
 */
import { plural } from '../plural.ts';

const area = {
	nutrition: {
		estimate: 'Estimate from ingredients',
		estimating: 'Estimating…',
		heading: 'Nutrition estimate',
		intro: 'An estimate from food composition tables, made from the ingredients as saved. Save the recipe first if you changed them.',
		perServing: (n: number) => `Per serving (the recipe makes ${n} ${plural('en', n, { one: 'serving', other: 'servings' })}).`,
		total: 'For the whole recipe: the note has no servings.',
		labels: { energyKcal: 'Energy', protein: 'Protein', fat: 'Fat', carbs: 'Carbohydrate', fibre: 'Fibre', salt: 'Salt' },
		incompleteMark: 'some ingredients have no value',
		incomplete: '* Some counted ingredients have no value for this nutrient, so the number reads low.',
		useValues: 'Use these values',
		useHint: 'Fills calories, protein, fat and carbohydrate in the form. Fibre and salt are only shown. Nothing is written until you save the recipe.',
		useNeedsServings: 'The nutrition fields are per serving. Add the servings to the recipe and save it, then estimate again.',
		used: 'The values are in the form. Save the recipe to keep them.',
		lines: 'Ingredients',
		counted: (grams: string) => `${grams} g, counted as`,
		noAmount: 'Not counted: no amount.',
		noGrams: 'Not counted: the weight is not known.',
		noMatch: 'Not counted: no food is chosen.',
		giveWeight: 'Give the weight',
		grams: 'Grams',
		perPiece: 'per piece',
		perUnit: (unit: string) => `per ${unit}`,
		perMl: 'per ml',
		saveWeight: 'Save',
		gramsInvalid: 'Enter a number of grams more than 0 and at most 10000.',
		proposals: 'Suggestions',
		choose: (food: string, source: string) => `Use ${food} (${source})`,
		search: 'Search',
		searchFood: 'Food to search',
		searchSource: 'Table',
		noResults: 'No food found.',
		close: 'Close',
		change: 'Change',
		removeMatch: 'Remove match',
		sources: 'Sources',
		mappingInvalid: 'nutrition/mapping.json in the data folder is not valid, so the estimate uses no chosen foods. Correct or remove the file.',
		noSources: 'No nutrition table is enabled. Enable one in Settings.',
		offline: 'The estimate needs a connection to the server.'
	},
	nutritionSources: {
		title: 'Nutrition sources',
		intro:
			'The food composition tables that the nutrition estimate of the recipe editor uses, in the order it tries them. An ingredient uses the first enabled table in which a food was chosen for it.',
		foods: (n: number) => `${n} ${plural('en', n, { one: 'food', other: 'foods' })}`,
		shipped: 'included with Dishdown',
		data: 'from the data folder',
		enable: (title: string) => `Use ${title}`,
		moveUp: (title: string) => `Move ${title} up`,
		moveDown: (title: string) => `Move ${title} down`,
		none: 'No nutrition table was found.',
		invalid: 'These files in the nutrition folder were not loaded:',
		reasons: { notJson: 'not JSON', badShape: 'wrong format at', tooLarge: 'too large', unreadable: 'cannot be read' },
		mappingInvalid: 'nutrition/mapping.json is not valid. Chosen foods and weights cannot change until you correct or remove it.',
		addHtml:
			'To add INSA (Portugal) or CIQUAL (France), download the table, run <code>npm run nutrition:convert -- insa &lt;file&gt; --version &lt;version&gt;</code> (or <code>ciqual</code>) in a copy of the repository, and copy the JSON file into <code>nutrition/</code> in the data folder.',
		offline: 'This change needs a connection to the server.'
	}
};

export default area;
