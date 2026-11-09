import { describe, expect, it } from 'vitest';
import { durationSpansToButtons, secondsFromDataset, stepSnippet } from './duration-buttons.ts';

const span = (min: number, max: number, text: string) =>
	`<span class="dd-duration" data-min-seconds="${min}" data-max-seconds="${max}">${text}</span>`;

describe('durationSpansToButtons', () => {
	it('turns every server duration span into a button and leaves other HTML alone', () => {
		const html = `<p>Cozer ${span(900, 1200, '15 a 20 minutos')} e depois ${span(300, 300, '5 minutos')}.</p><span class="x">a</span>`;
		const out = durationSpansToButtons(html);
		expect(out).toBe(
			'<p>Cozer <button type="button" class="dd-duration" data-min-seconds="900" data-max-seconds="1200">' +
				'<span class="visually-hidden">Start a timer for </span>15 a 20 minutos</button> e depois ' +
				'<button type="button" class="dd-duration" data-min-seconds="300" data-max-seconds="300">' +
				'<span class="visually-hidden">Start a timer for </span>5 minutos</button>.</p><span class="x">a</span>'
		);
	});

	it('keeps escaped text as is', () => {
		expect(durationSpansToButtons(span(60, 60, '1 min &amp; more'))).toContain('1 min &amp; more</button>');
	});

	it('keeps CRLF text around the span (the server sends LF, but nothing breaks on CR)', () => {
		const out = durationSpansToButtons(`<p>Bake\r\nfor ${span(1500, 1800, '25-30 minutes')}</p>\r\n`);
		expect(out).toContain('<button type="button" class="dd-duration"');
		expect(out.startsWith('<p>Bake\r\nfor ')).toBe(true);
		expect(out.endsWith('</p>\r\n')).toBe(true);
	});

	it('does nothing without spans', () => {
		expect(durationSpansToButtons('<p>No time here.</p>')).toBe('<p>No time here.</p>');
	});
});

describe('secondsFromDataset', () => {
	it('uses the upper bound by default, as the plugin did', () => {
		expect(secondsFromDataset({ minSeconds: '900', maxSeconds: '1200' })).toBe(1200);
		expect(secondsFromDataset({ minSeconds: '900', maxSeconds: '1200' }, 'min')).toBe(900);
	});

	it('gives null for missing or zero values', () => {
		expect(secondsFromDataset({})).toBeNull();
		expect(secondsFromDataset({ minSeconds: '0', maxSeconds: '0' })).toBeNull();
		expect(secondsFromDataset({ minSeconds: 'x', maxSeconds: '60' }, 'min')).toBe(60);
	});
});

describe('stepSnippet', () => {
	it('returns a short step whole', () => {
		expect(stepSnippet('Cozer 10 minutos.', '10 minutos')).toBe('Cozer 10 minutos.');
	});

	it('keeps the phrase and the words before it in a long step', () => {
		const text = 'Junte o arroz, mexa bem e deixe cozer em lume brando durante 15 a 18 minutos, até a água ser absorvida.';
		const s = stepSnippet(text, '15 a 18 minutos');
		expect(s.length).toBeLessThanOrEqual(50);
		expect(s).toContain('15 a 18 minutos');
		expect(s.startsWith('…')).toBe(true);
		expect(s.endsWith('…')).toBe(true);
	});

	it('keeps closing punctuation after the phrase instead of an ellipsis', () => {
		const s = stepSnippet('Aqueça o azeite e aloure a cebola e o alho durante 5 minutos.', '5 minutos');
		expect(s.endsWith('5 minutos.')).toBe(true);
		expect(s.startsWith('…')).toBe(true);
	});

	it('collapses CRLF, LF and tabs', () => {
		expect(stepSnippet('Bake\r\nfor\t25-30 minutes', '25-30 minutes')).toBe('Bake for 25-30 minutes');
	});

	it('cuts the end at a word when the phrase is not found', () => {
		const s = stepSnippet('a'.repeat(10) + ' ' + 'b'.repeat(30) + ' ' + 'c'.repeat(30), 'zzz');
		expect(s.endsWith('…')).toBe(true);
		expect(s.length).toBeLessThanOrEqual(49);
	});
});
