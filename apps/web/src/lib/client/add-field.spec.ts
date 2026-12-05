import { describe, expect, it } from 'vitest';
import { fieldAfterRefusal, queueAdd } from './add-field.ts';

describe('queueAdd (#118)', () => {
	it('adds each submit to the end of the queue, trimmed', () => {
		expect(queueAdd([], ' sal ')).toEqual(['sal']);
		expect(queueAdd(['sal'], '2 kg arroz')).toEqual(['sal', '2 kg arroz']);
	});

	it('ignores an empty submit', () => {
		expect(queueAdd(['sal'], '   ')).toEqual(['sal']);
	});
});

describe('fieldAfterRefusal (#118)', () => {
	it('puts the refused text back in an empty field', () => {
		expect(fieldAfterRefusal('2 kg', '')).toBe('2 kg');
		expect(fieldAfterRefusal('2 kg', '  ')).toBe('2 kg');
	});

	it('keeps what the reader typed since', () => {
		expect(fieldAfterRefusal('2 kg', 'pimenta')).toBe('pimenta');
	});
});
