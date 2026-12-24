import { describe, it, expect } from "vitest";
import { stripTags } from "../../src/importer/strip-tags";

describe("stripTags", () => {
	it("replaces each tag, also one over two CRLF lines", () => {
		expect(stripTags("a<br>b<p\r\nclass='x'>c</p>", " ")).toBe("a b c ");
	});

	it("keeps a < that starts no tag", () => {
		expect(stripTags("<b>5</b> < 6", "")).toBe("5 < 6");
	});
});
