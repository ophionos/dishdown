/**
 * English text for the error codes (`lib/error-codes.ts`), spread into `en.ts`
 *. The rules are in the header of `en.ts`.
 * The server sends a code and its params; `lib/client/error-text.ts` picks the
 * text here. A code without params is a string; a code with params is a
 * function of one object, named as the server names them. `detail` is English
 * text from a parser (YAML, the network). It is never translated: the sentence
 * around it is translated, and the detail follows as it is (a plain string, last
 * in the text, after a colon or in parentheses).
 */
import type { ErrorCode } from '../../error-codes.ts';
import { plural } from '../plural.ts';

type What = { what: string };
const what = (p: What): string => (p.what === 'photo' ? 'photo' : 'image');

const area = {
	errors: {
		badRequest: 'The request was not valid. Reload the page and try again.',
		recipeNotFound: 'Recipe not found.',
		conflict: 'This recipe changed since you opened it. Reload the page to edit the new version.',
		nameTaken: 'A recipe with this name already exists in that folder. Nothing was saved.',
		nameTakenOthersSaved: 'A recipe with this name already exists in that folder. The other changes were saved.',
		readBack: (p: { action: string }) =>
			`The recipe was ${p.action === 'created' ? 'created' : p.action === 'restored' ? 'restored' : 'saved'}, but it could not be read back. Check the file.`,
		badFileName: 'The folder or the title has characters that a file name cannot have.',
		frontmatterFields: 'The frontmatter is not valid YAML, so the fields cannot be changed. Use "Edit as Markdown".',
		frontmatterInvalid: (p: { detail: string }) => `The frontmatter is not valid YAML, so the note was not changed: ${p.detail}`,
		noteNotChanged: (p: { detail: string }) => `The note was not changed: ${p.detail}`,
		frontmatterUnreadable: (p: { detail: string }) => `The frontmatter is not valid YAML, so its fields are not used: ${p.detail}`,
		uploadEmpty: (p: What) => `The ${what(p)} is empty.`,
		uploadTooLarge: (p: What & { kb: number }) => `The ${what(p)} is larger than ${p.kb} KB.`,
		uploadType: (p: What) => `The ${what(p)} must be a JPEG, WebP or PNG image.`,
		uploadMissing: (p: What) => `The ${what(p)} is not on the server. Upload it again.`,
		historyEntryGone: 'That entry is no longer in the history.',
		mealGone: 'That meal is no longer on the plan.',
		mealTypeUnknown: 'Unknown meal type.',
		mealTypeInUse: (p: { count: number }) =>
			p.count === 1 ? 'One meal uses this meal type. Move or remove it first.' : `${p.count} meals use this meal type. Move or remove them first.`,
		planRecipeMissing:
			'The recipe file of this meal is missing (deleted or renamed outside Dishdown). Nothing was changed: its shopping list items cannot be computed again.',
		itemNameMissing: 'Write an item name, for example "2 kg potatoes".',
		undoExpired: 'It is too late to undo this.',
		pantryFenced: 'pantry.md has this line inside a code block, or ends inside one. Change it in a text editor.',
		pantryUndoChanged: 'The pantry changed after this, so it was not undone. Change the amounts on the Pantry page.',
		unknownShop: (p: { shop: string }) => `There is no shop named "${p.shop}". Add it in "Arrange aisles".`,
		aislesFenced: 'aisles.md has this line inside a code block, or ends inside one. Change it in a text editor.',
		modeUnknown: 'Unknown suggester mode.',
		builtInModeDelete: 'A built-in mode cannot be deleted. Reset it instead.',
		notBuiltInMode: 'Only a built-in mode can be reset.',
		tooManyShares: (p: { max: number }) =>
			`A recipe can have at most ${p.max} share ${plural('en', p.max, { one: 'link', other: 'links' })}. Revoke one first.`,
		shareGone: 'This share link does not exist or is no longer active.',
		tooManyTokens: (p: { max: number }) => `There can be at most ${p.max} of these. Revoke one first.`,
		tokenGone: 'This address does not exist any more.',
		readOnlyUser: 'You are signed in as read-only. Only check-offs on the list are saved.',
		trashEntryGone: 'This note is no longer in the trash.',
		trashNotErased: (p: { count: number }) =>
			p.count === 1
				? 'One note could not be deleted and is still in the trash. Check the permissions of the file.'
				: `${p.count} notes could not be deleted and are still in the trash. Check the permissions of the files.`,
		trashNotRestored: 'The note could not be read, so it was not restored. Check the permissions of the file.',
		nutritionSourceUnknown: (p: { source: string }) => `There is no nutrition table "${p.source}". Reload the page.`,
		nutritionFoodUnknown: (p: { source: string; id: string }) => `The table "${p.source}" has no food ${p.id}. Reload the page.`,
		nutritionMappingInvalid: 'nutrition/mapping.json in the data folder is not valid, so it was not changed. Correct or remove it.',
		importUrlMissing: 'Enter a web address.',
		importTextMissing: 'Paste the recipe text first.',
		importTextTooLong: 'The text is too long.',
		importInstagram: 'Instagram pages cannot be read. Copy the caption and use "Read text".',
		importNotWebPage: 'That address is not a web page.',
		importNoMeta: 'The page has no title or description to read.',
		importTooComplex: 'This page or text is too complex to read. Copy only the recipe text and use "Read text".',
		importNoRecipe: 'Dishdown could not find a recipe on this page. Copy the recipe text and use "Read text".',
		fetchNotUrl: 'That is not a web address.',
		fetchHttpOnly: 'Import reads only http and https addresses.',
		fetchNotPublic: 'Import only reads public web addresses.',
		fetchRedirects: 'The page redirects too many times.',
		fetchStatus: (p: { status: number }) => `The site answered ${p.status}.`,
		fetchTooLarge: (p: { mb: number }) => `The download is over ${p.mb} MB.`,
		fetchTimeout: 'The site took too long to answer.',
		fetchFailed: (p: { detail: string }) => `Could not read the page (${p.detail}).`,
		featureOff: 'This feature is turned off in Settings.',
		aiOff: 'AI import is not set up on this server.',
		aiUnavailable: (p: { host: string }) => `The AI server (${p.host}) did not answer. Check that it runs, then try again.`,
		aiTimeout: (p: { host: string }) => `The AI server (${p.host}) took too long to answer.`,
		aiInvalid: 'The answer of the AI server was not a recipe. Try again, or use "Read text".',
		importEmpty: (p: { missing: string }) =>
			`${p.missing === 'ingredients' ? 'No ingredients were' : p.missing === 'steps' ? 'No steps were' : 'No ingredients or steps were'} found. Add them before you save.`,
		importTiktokShort: 'TikTok can shorten the caption in the page data. Check that every ingredient is there.',
		importTextFallback: 'This page has no recipe data, so Dishdown read its text. Check every field before you save.',
		aiCheck: 'An AI model read this recipe. It can make mistakes: check every field before you save.',
		offline: 'This page is not saved on this device. Pages you opened before are saved.',
		noAnswer: 'No answer from the server. The change may not be saved.',
		refused: (p: { status: number }) => `The server refused the change (HTTP ${p.status}).`,
		cannotResize: 'This browser cannot resize images.',
		photoTooLarge: 'The photo is still too large after resizing.'
	} satisfies Record<ErrorCode, string | ((p: never) => string)>
};

export default area;
