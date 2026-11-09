/**
 * Markdown to HTML for recipe bodies, on the server (DESIGN.md §9).
 *
 * - `html: false`: raw HTML in a recipe is escaped, never passed through.
 * - Obsidian syntax: `[[Recipe]]`, `[[Recipe|label]]`, `[[Recipe#Heading]]`
 *   become a recipe link when that recipe exists, else plain text.
 *   `![[photo.jpg]]` becomes an image served by /images. Both are inline rules,
 *   so `[[x]]` inside a code span or block stays literal.
 * - Durations: with `env.durations`, phrases such as "10 minutos" or
 *   "25-30 minutes" are wrapped in
 *   `<span class="dd-duration" data-min-seconds=".." data-max-seconds="..">`,
 *   found with core's findDurations. Text inside links is left alone.
 */
import markdownit, { type Env, type StateCore, type StateInline, type Token } from 'markdown-it';
import { findDurations } from '@dishdown/core';

export interface RenderEnv extends Env {
	/** The URL of the recipe a wikilink names, or null when there is none. */
	resolveRecipe?: (target: string) => string | null;
	/** The URL of an image a note references, or null when it does not resolve. */
	resolveImage?: (target: string) => string | null;
	/** Mark duration phrases for the client timers. */
	durations?: boolean;
}

const IMAGE_EXT_RE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;
const ABSOLUTE_URL_RE = /^https?:\/\//i;

const md = markdownit({ html: false, linkify: false, typographer: false, breaks: false });
const { escapeHtml } = md.utils;

function safeDecode(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/** "Name#Heading|Label" -> target "Name", label "Label" (or "Name"). */
export function splitWikilink(inner: string): { target: string; label: string; alias: string | null } {
	const bar = inner.indexOf('|');
	const linkPart = bar >= 0 ? inner.slice(0, bar) : inner;
	const alias = bar >= 0 ? inner.slice(bar + 1).trim() : null;
	const hash = linkPart.indexOf('#');
	const target = (hash >= 0 ? linkPart.slice(0, hash) : linkPart).trim();
	return { target, label: alias || target, alias };
}

function wikilinkRule(state: StateInline, silent: boolean): boolean {
	const src = state.src;
	let pos = state.pos;
	let embed = false;
	if (src.charCodeAt(pos) === 0x21 /* ! */) {
		if (!src.startsWith('[[', pos + 1)) return false;
		embed = true;
		pos += 1;
	}
	if (!src.startsWith('[[', pos)) return false;
	const close = src.indexOf(']]', pos + 2);
	if (close < 0) return false;
	const inner = src.slice(pos + 2, close);
	if (!inner.trim() || inner.includes('\n') || inner.includes('[')) return false;
	if (!silent) {
		const token = state.push(embed ? 'dd_embed' : 'dd_wikilink', '', 0);
		token.content = inner;
	}
	state.pos = close + 2;
	return true;
}

md.inline.ruler.before('link', 'dd_wikilink', wikilinkRule);

function renderWikilink(inner: string, env: RenderEnv): string {
	const { target, label } = splitWikilink(inner);
	const url = target ? (env.resolveRecipe?.(target) ?? null) : null;
	const text = escapeHtml(label);
	return url ? `<a href="${escapeHtml(url)}" class="dd-wikilink">${text}</a>` : text;
}

md.renderer.rules.dd_wikilink = (tokens, idx, _options, env?: RenderEnv) => renderWikilink(tokens[idx]!.content, env ?? {});

md.renderer.rules.dd_embed = (tokens, idx, _options, env?: RenderEnv) => {
	const inner = tokens[idx]!.content;
	const { target, alias } = splitWikilink(inner);
	if (!IMAGE_EXT_RE.test(target)) return renderWikilink(inner, env ?? {});
	const url = env?.resolveImage?.(target) ?? null;
	// Obsidian reads "|200" or "|200x100" as a size, anything else as alt text.
	const alt = alias && !/^\d+(?:x\d+)?$/.test(alias) ? alias : target.replace(/^.*\//, '').replace(IMAGE_EXT_RE, '');
	if (!url) return escapeHtml(alt);
	return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" loading="lazy">`;
};

const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env: RenderEnv = {}, self) => {
	const token = tokens[idx]!;
	const src = String(token.attrGet('src') ?? '');
	if (!ABSOLUTE_URL_RE.test(src) && !src.startsWith('/')) {
		const url = env.resolveImage?.(md.utils.unescapeAll(safeDecode(src))) ?? null;
		if (!url) return escapeHtml(self.renderInlineAsText(token.children ?? [], options, env));
		token.attrSet('src', url);
	}
	token.attrSet('loading', 'lazy');
	return defaultImage(tokens, idx, options, env, self);
};

md.renderer.rules.dd_duration = (tokens, idx) => {
	const token = tokens[idx]!;
	const { min, max } = token.meta as { min: number; max: number };
	return `<span class="dd-duration" data-min-seconds="${min}" data-max-seconds="${max}">${escapeHtml(token.content)}</span>`;
};

function markDurations(state: StateCore): void {
	if (!(state.env as RenderEnv | undefined)?.durations) return;
	for (const block of state.tokens) {
		if (block.type !== 'inline' || !block.children) continue;
		const out: Token[] = [];
		let linkDepth = 0;
		for (const child of block.children) {
			if (child.type === 'link_open') linkDepth++;
			if (child.type === 'link_close') linkDepth--;
			if (child.type !== 'text' || linkDepth > 0) {
				out.push(child);
				continue;
			}
			const found = findDurations(child.content);
			if (found.length === 0) {
				out.push(child);
				continue;
			}
			let cursor = 0;
			for (const d of found) {
				if (d.index > cursor) {
					const text = new state.Token('text', '', 0);
					text.content = child.content.slice(cursor, d.index);
					out.push(text);
				}
				const span = new state.Token('dd_duration', '', 0);
				span.content = d.text;
				span.meta = { min: d.minSeconds, max: d.maxSeconds };
				out.push(span);
				cursor = d.end;
			}
			if (cursor < child.content.length) {
				const text = new state.Token('text', '', 0);
				text.content = child.content.slice(cursor);
				out.push(text);
			}
		}
		block.children = out;
	}
}

md.core.ruler.push('dd_durations', markDurations);

/** Block Markdown (paragraphs, lists, headings) to HTML. */
export function renderMarkdown(source: string, env: RenderEnv = {}): string {
	return md.render(source, { ...env });
}

/** One line of inline Markdown (emphasis, links, wikilinks) to HTML, no <p>. */
export function renderInline(source: string, env: RenderEnv = {}): string {
	return md.renderInline(source, { ...env });
}
