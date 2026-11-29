// Dishdown (#44): converts a food composition table to Dishdown's normalised
// nutrition JSON. Run on a desktop, not in the image:
//
//   npm run nutrition:convert -- <insa|ciqual|usda-sr> <input> [--version <v>] [--out <file>]
//
//   insa     insa_tca.xlsx (--version is required: it goes into the attribution line)
//   ciqual   the CIQUAL English xlsx (--version defaults to 2025)
//   usda-sr  the SR Legacy CSV folder, or its .zip
//
// All parsing and normalising is in packages/core/src/nutrition/, so the tests
// cover the same code. This script only reads, unzips and writes. Node loads
// the core files with its built-in type stripping, which is why those files
// import each other with a `.ts` extension.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { convertCiqual, convertInsa, convertUsdaSr, countUnknown } from '../packages/core/src/nutrition/convert.ts';
import { parseCsv } from '../packages/core/src/nutrition/csv.ts';
import { readSharedStrings, readSheetRows } from '../packages/core/src/nutrition/xlsx.ts';

const USAGE = 'Usage: npm run nutrition:convert -- <insa|ciqual|usda-sr> <input file or folder> [--version <v>] [--out <file>]';

function fail(message) {
	console.error(message);
	process.exit(1);
}

function parseArgs(argv) {
	const positional = [];
	const options = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--version' || a === '--out') {
			const v = argv[++i];
			if (v === undefined) fail(`${a} needs a value.\n${USAGE}`);
			options[a.slice(2)] = v;
		} else if (a.startsWith('--')) fail(`Unknown option ${a}.\n${USAGE}`);
		else positional.push(a);
	}
	if (positional.length !== 2) fail(USAGE);
	return { source: positional[0], input: positional[1], ...options };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The rows of the first sheet of an xlsx file. */
function xlsxRows(bytes) {
	const zip = unzipSync(bytes, { filter: (f) => f.name === 'xl/sharedStrings.xml' || f.name === 'xl/worksheets/sheet1.xml' });
	const sheet = zip['xl/worksheets/sheet1.xml'];
	if (!sheet) fail('The xlsx file has no xl/worksheets/sheet1.xml.');
	const shared = zip['xl/sharedStrings.xml'] ? readSharedStrings(strFromU8(zip['xl/sharedStrings.xml'])) : [];
	return readSheetRows(strFromU8(sheet), shared);
}

/** The SR Legacy CSV files by base name, from a folder or a zip. */
function usdaFiles(input) {
	const names = ['food.csv', 'food_category.csv', 'food_nutrient.csv'];
	const texts = {};
	if (statSync(input).isDirectory()) {
		for (const n of names) texts[n] = readFileSync(join(input, n), 'utf8');
	} else {
		const base = (path) => path.slice(path.lastIndexOf('/') + 1);
		const zip = unzipSync(readFileSync(input), { filter: (f) => names.includes(base(f.name)) });
		for (const [path, bytes] of Object.entries(zip)) texts[base(path)] = strFromU8(bytes);
	}
	for (const n of names) if (texts[n] === undefined) fail(`${n} is missing in ${input}.`);
	return {
		food: parseCsv(texts['food.csv']),
		foodCategory: parseCsv(texts['food_category.csv']),
		foodNutrient: parseCsv(texts['food_nutrient.csv']),
	};
}

/** One food per line, so a diff of two conversions stays readable. */
function serialise(table) {
	const { foods, ...meta } = table;
	const head = JSON.stringify(meta).slice(0, -1);
	return `${head},"foods":[\n${foods.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
}

const args = parseArgs(process.argv.slice(2));
let table;
let inputHash = null;
if (args.source === 'insa') {
	if (!args.version) fail('insa needs --version (for example --version 7.0): INSA requires it in the attribution line.');
	const bytes = readFileSync(args.input);
	inputHash = sha256(bytes);
	table = convertInsa(xlsxRows(bytes), { version: args.version });
} else if (args.source === 'ciqual') {
	const bytes = readFileSync(args.input);
	inputHash = sha256(bytes);
	table = convertCiqual(xlsxRows(bytes), { version: args.version ?? '2025' });
} else if (args.source === 'usda-sr') {
	if (!statSync(args.input).isDirectory()) inputHash = sha256(readFileSync(args.input));
	table = convertUsdaSr(usdaFiles(args.input));
} else {
	fail(`Unknown source "${args.source}".\n${USAGE}`);
}

const out = args.out ?? `./${table.source}.json`;
const json = serialise(table);
writeFileSync(out, json);

console.log(`${table.title} (${table.source}, version ${table.version})`);
if (inputHash) console.log(`input sha256: ${inputHash}`);
console.log(`foods: ${table.foods.length}`);
console.log('unknown values per nutrient:');
for (const [k, n] of Object.entries(countUnknown(table))) console.log(`  ${k}: ${n}`);
console.log(`wrote ${out}: ${Buffer.byteLength(json)} bytes, sha256 ${sha256(json)}`);
