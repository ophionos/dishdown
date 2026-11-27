/**
 * The mode editor's draft rows (/settings, DESIGN.md §11 step 6). A filter row
 * keeps its value as the text of its inputs (`a`, and `b` for "between"), and
 * becomes a FieldFilter only on save. Pure: tested in mode-draft.spec.ts.
 */
import { OPERATORS, type FieldFilter, type FilterableType, type ScoringDirection, type ScoringRule } from '@dishdown/core';
import { parseFilter, type ModeField } from '#lib/suggest-types.ts';

export interface DraftFilter {
	field: string;
	operator: string;
	a: string;
	b: string;
}

export interface DraftRule {
	field: string;
	direction: ScoringDirection;
}

const NO_VALUE = new Set(['has', 'not-has', 'is-true', 'is-false']);

/** "tag" for "#name", the discovered type for a property, else "string". */
export function fieldType(field: string, fields: readonly ModeField[]): FilterableType {
	if (field.startsWith('#')) return 'tag';
	return fields.find((f) => f.key === field)?.type ?? 'string';
}

export function operatorsFor(type: FilterableType): readonly { id: string; label: string }[] {
	return OPERATORS[type];
}

export function needsValue(operator: string): boolean {
	return !NO_VALUE.has(operator);
}

/** The draft after the field changes: keeps the operator when the new type has it. */
export function withField(draft: DraftFilter, field: string, fields: readonly ModeField[]): DraftFilter {
	const ops = operatorsFor(fieldType(field, fields));
	const keep = ops.some((o) => o.id === draft.operator);
	return { field, operator: keep ? draft.operator : (ops[0]?.id ?? 'eq'), a: keep ? draft.a : '', b: keep ? draft.b : '' };
}

export function fromFilter(f: FieldFilter): DraftFilter {
	const v = f.value;
	if (Array.isArray(v)) {
		if (f.operator === 'between') return { field: f.field, operator: f.operator, a: String(v[0] ?? ''), b: String(v[1] ?? '') };
		return { field: f.field, operator: f.operator, a: v.map(String).join(', '), b: '' };
	}
	return { field: f.field, operator: f.operator, a: v === null || v === undefined ? '' : String(v), b: '' };
}

/** An empty box is not 0: NaN fails the check. */
// bind:value on <input type="number"> stores a number (null when empty), not
// text, although DraftFilter says string: read every input value through this.
function text(value: unknown): string {
	return value === null || value === undefined ? '' : String(value).trim();
}

function num(value: unknown): number {
	const t = text(value);
	return t === '' ? Number.NaN : Number(t);
}

function numberOrText(value: unknown, type: FilterableType): unknown {
	const t = text(value);
	if (type === 'number') return num(t);
	if (type === 'boolean') return t === 'true' ? true : t === 'false' ? false : t;
	return t;
}

/** The draft as a FieldFilter, or an error message (the server checks again). */
export function toFilter(d: DraftFilter, fields: readonly ModeField[]): FieldFilter | string {
	const type = fieldType(d.field, fields);
	let value: unknown = null;
	switch (d.operator) {
		case 'eq':
			value = numberOrText(d.a, type);
			break;
		case 'gt':
		case 'lt':
		case 'within-last':
		case 'not-within-last':
			value = num(d.a);
			break;
		case 'between':
			value = type === 'date' ? [text(d.a), text(d.b)] : [num(d.a), num(d.b)];
			break;
		case 'one-of':
			value = text(d.a)
				.split(',')
				.map((s) => s.trim())
				.filter((s) => s !== '');
			break;
		default:
			value = needsValue(d.operator) ? text(d.a) : null;
	}
	return parseFilter({ field: d.field, operator: d.operator, value });
}

export function toRule(d: DraftRule): ScoringRule {
	return { field: d.field.trim(), direction: d.direction };
}

/**
 * The "Prefer" label of a rule direction, as the plugin's editor phrases it:
 * dates are "more/less recent", booleans "has/doesn't have".
 */
export function directionPhrase(field: string, type: FilterableType | null, direction: ScoringDirection): string {
	const label = field || 'field';
	if (direction === 'favor-none') return `No ${label}`;
	if (type === 'boolean') return direction === 'favor-high' ? `Has ${label}` : `Doesn't have ${label}`;
	if (type === 'date') return direction === 'favor-high' ? `More recent ${label}` : `Less recent ${label}`;
	return direction === 'favor-high' ? `More ${label}` : `Less ${label}`;
}

/** Moves item `i` one place up (-1) or down (1); the same list when it cannot move. */
export function moveItem<T>(list: readonly T[], i: number, offset: -1 | 1): T[] {
	const j = i + offset;
	if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list];
	const next = [...list];
	[next[i], next[j]] = [next[j]!, next[i]!];
	return next;
}
