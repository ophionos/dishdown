/**
 * Runtime configuration from environment variables. A pure function of the
 * env object, so tests pass their own.
 *
 * - DISHDOWN_DATA_DIR: the data folder (default "./data", resolved from the
 *   process's working directory). Recipes are `<data>/recipes/**\/*.md`,
 *   images `<data>/images/`.
 * - DISHDOWN_LOCALE: the recipe locale for ingredient parsing (default "en";
 *   "pt-PT" for Portuguese). An unknown id is a startup error, never a silent
 *   fallback to English (CLAUDE.md trap "Silent English").
 * - DISHDOWN_LANGUAGE: the default UI language (default "en"; "pt-PT"). Separate
 *   from the locale: a device can pick another on
 *   /settings. An unknown id is a startup error too.
 * - DISHDOWN_AI_URL, DISHDOWN_AI_MODEL, DISHDOWN_AI_KEY: AI import (#43) through
 *   an OpenAI-compatible endpoint (the base URL that ends in `/v1`). Off without
 *   the URL. A URL that is not http(s), or a URL without a model, is a startup
 *   error. The key is optional and secret: it is sent only to that endpoint,
 *   never to the browser, a log or an error message.
 */
import { resolve } from 'node:path';
import { BASE_LOCALE_ID, localeOptions } from '@dishdown/core';
import { DEFAULT_LANGUAGE, LANGUAGES, parseLanguage, type Language } from '#lib/i18n/languages.ts';

export interface DishdownConfig {
	/** Absolute path of the data folder. */
	dataDir: string;
	/** Absolute path of `<data>/recipes`. */
	recipesDir: string;
	/** Absolute path of `<data>/images`. */
	imagesDir: string;
	/** Absolute path of `<data>/dishdown.db` (SQLite: the shopping list; later the meal plan). */
	dbPath: string;
	/** A locale id that core knows, for example "en" or "pt-PT". */
	locale: string;
	/** The default UI language, for a device without a language cookie. */
	language: Language;
	/** AI import (#43), or null when DISHDOWN_AI_URL is not set. Server only: page data gets a boolean. */
	ai: AiConfig | null;
}

export interface AiConfig {
	/** The OpenAI-compatible base URL without a trailing slash, for example "http://192.168.1.20:1234/v1". */
	url: string;
	model: string;
	/** Sent as `Authorization: Bearer`; null when not set (Ollama, LM Studio need none). */
	key: string | null;
}

function parseAiConfig(env: Readonly<Record<string, string | undefined>>): AiConfig | null {
	const raw = env.DISHDOWN_AI_URL?.trim();
	if (!raw) return null;
	let url: URL | null = null;
	try {
		url = new URL(raw);
	} catch {
		// Reported below.
	}
	// The value is not repeated in the message: a URL can hold a password.
	if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
		throw new ConfigError('DISHDOWN_AI_URL must be an http or https address, for example http://192.168.1.20:1234/v1.');
	}
	const model = env.DISHDOWN_AI_MODEL?.trim();
	if (!model) throw new ConfigError('DISHDOWN_AI_URL is set, so DISHDOWN_AI_MODEL must name the model to use.');
	return { url: raw.replace(/\/+$/, ''), model, key: env.DISHDOWN_AI_KEY?.trim() || null };
}

export class ConfigError extends Error {
	override name = 'ConfigError';
}

export const DEFAULT_DATA_DIR = './data';

export function parseConfig(
	env: Readonly<Record<string, string | undefined>>,
	cwd: string = process.cwd()
): DishdownConfig {
	const dataDir = resolve(cwd, env.DISHDOWN_DATA_DIR?.trim() || DEFAULT_DATA_DIR);

	const locale = env.DISHDOWN_LOCALE?.trim() || BASE_LOCALE_ID;
	const known = Object.keys(localeOptions());
	if (!known.includes(locale)) {
		throw new ConfigError(
			`DISHDOWN_LOCALE="${locale}" is not a known recipe locale. Use one of: ${known.join(', ')}.`
		);
	}

	const languageId = env.DISHDOWN_LANGUAGE?.trim() || DEFAULT_LANGUAGE;
	const language = parseLanguage(languageId);
	if (!language) {
		throw new ConfigError(
			`DISHDOWN_LANGUAGE="${languageId}" is not a known UI language. Use one of: ${LANGUAGES.join(', ')}.`
		);
	}

	return {
		dataDir,
		recipesDir: resolve(dataDir, 'recipes'),
		imagesDir: resolve(dataDir, 'images'),
		dbPath: resolve(dataDir, 'dishdown.db'),
		locale,
		language,
		ai: parseAiConfig(env)
	};
}
