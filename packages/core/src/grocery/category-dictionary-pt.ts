/**
 * pt-PT grocery categories: category names as a Portuguese supermarket labels
 * its aisles, and the keywords that put an ingredient name into each one.
 *
 * Written for Dishdown (the plugin had an English table only, which put 326 of
 * the 364 distinct keys of the real pt-PT corpus into "Other"). The keywords
 * come from that corpus plus common pt-PT grocery words.
 *
 * Matching rules (see category-match.ts):
 * - Whole words, never substrings: "sal" does not match "salsa" or "salmão".
 * - Accents, case and hyphens are folded on both sides, so "brocolos" matches
 *   "brócolos" and "couve flor" matches "couve-flor".
 * - Regular plurals match the singular keyword ("tomates", "limões", "pães").
 * - The longest matching keyword wins. On a tie, the category listed first wins.
 * - A marker (PT_PT_CATEGORY_MARKERS) wins over every keyword: "ervilhas
 *   congeladas" is in Congelados, "cogumelos enlatados" in Conservas.
 *
 * Add a multi-word keyword when two words of one name pull towards different
 * categories, for example "feijão manteiga" (not Laticínios) or "caldo de
 * legumes" (not Frutas e legumes). Ambiguous words stay out entirely, as in the
 * parser vocabulary: plain "molho" (a bunch or a sauce) is not a keyword.
 */

export const PT_PT_OTHER_CATEGORY = "Outros";

/** Aisle order of a typical walk through the shop. Also the order of ties. */
export const PT_PT_CATEGORY_KEYWORDS: Record<string, string[]> = {
	"Frutas e legumes": [
		"alho", "alho francês", "cebola", "cebolinha", "chalota", "batata", "batata doce",
		"cenoura", "abóbora", "courgette", "curgete", "beringela", "tomate", "tomate cherry",
		"tomate cereja", "pimento", "alface", "rúcula", "agrião", "espinafre", "couve",
		"couve flor", "couve coração", "couve portuguesa", "couve galega", "couve roxa",
		"couve kale", "repolho", "brócolos", "bróculos", "nabo", "nabiça", "grelos", "espargo",
		"cogumelo", "champignon", "aipo", "pepino", "abacate", "limão", "lima", "laranja",
		"maçã", "banana", "pera", "pêra", "ananás", "manga", "morango", "uva", "kiwi",
		"gengibre", "malagueta", "legumes", "vegetais", "fruta", "feijão verde", "ervilha",
		"alcachofra", "beterraba", "rabanete", "endívia", "sumo de limão", "raspa de limão",
		"frutos vermelhos", "mirtilo", "framboesa", "pêssego", "melão", "melancia", "figo",
	],
	"Ervas aromáticas": [
		"salsa", "coentros", "manjericão", "manjerico", "hortelã", "cebolinho", "alecrim",
		"tomilho", "salva", "endro", "aneto", "estragão", "orégão fresco", "ervas aromáticas",
		"ervas frescas",
	],
	Talho: [
		"carne", "carne picada", "frango", "galinha", "peru", "porco", "vaca", "vitela",
		"novilho", "borrego", "cabrito", "coelho", "pato", "entrecosto", "bife", "bifana",
		"bifinho", "lombo", "costeleta", "febra", "almôndega", "hambúrguer", "peito de frango",
		"peito de peru", "perna de frango", "coxa de frango", "asa de frango", "rojões",
	],
	Charcutaria: [
		"bacon", "chouriço", "chouriça", "fiambre", "presunto", "pancetta", "salsicha",
		"alheira", "farinheira", "morcela", "toucinho", "salpicão", "linguiça", "paio",
		"mortadela", "salame", "pepperoni",
	],
	Peixaria: [
		"peixe", "marisco", "bacalhau", "pescada", "salmão", "cavala", "sardinha", "dourada",
		"robalo", "carapau", "polvo", "lula", "choco", "camarão", "amêijoa", "mexilhão",
		"tamboril", "linguado", "perca", "atum fresco", "gambas", "delícias do mar",
	],
	"Laticínios e ovos": [
		"leite", "natas", "nata", "manteiga", "margarina", "iogurte", "kefir", "ovo", "gema",
		"clara", "bebida vegetal", "leite magro", "leite meio gordo",
	],
	Queijos: [
		"queijo", "mozzarella", "mozarela", "parmesão", "parmigiano", "pecorino", "cheddar",
		"feta", "ricotta", "requeijão", "mascarpone", "quark", "gouda", "flamengo", "brie",
		"camembert", "emmental", "gruyère", "queijo fresco", "queijo ralado",
	],
	Padaria: [
		"pão", "broa", "tortilha", "tortilla", "wrap", "baguete", "pão de forma", "tosta",
		"croissant", "regueifa", "bolo do caco", "massa folhada", "massa filo", "massa filó",
		"massa quebrada", "massa de pizza",
	],
	"Massas e arroz": [
		"massa", "esparguete", "macarrão", "macarronete", "cotovelo", "fusilli", "penne",
		"tagliatelle", "rigatoni", "lasanha", "espirais", "trottole", "farfalle", "noodles",
		"arroz", "risoto", "risotto", "cuscuz", "couscous", "aletria", "massa integral",
	],
	Leguminosas: [
		"grão", "grão de bico", "feijão", "feijão frade", "feijão manteiga", "feijão vermelho",
		"feijão preto", "lentilha", "fava",
	],
	Conservas: [
		"atum", "conserva", "polpa de tomate", "polpa tomate", "tomate pelado",
		"concentrado de tomate", "puré de tomate", "tomate de conserva", "leite de coco",
		"milho", "azeitona", "alcaparra", "pickles", "filetes de cavala", "filetes de sardinha",
	],
	"Cereais e farinhas": [
		"farinha", "aveia", "flocos de aveia", "farinha de aveia", "corn flakes", "cereais",
		"granola", "muesli", "pão ralado", "amido de milho", "maizena", "fermento", "sêmola",
		"polenta", "quinoa", "bulgur",
	],
	"Açúcar e doces": [
		"açúcar", "mel", "stevia", "adoçante", "chocolate", "cacau", "compota", "doce de",
		"leite condensado", "baunilha", "gelatina", "bolacha", "xarope", "açúcar mascavado",
	],
	"Frutos secos e sementes": [
		"noz", "amêndoa", "miolo de amêndoa", "avelã", "caju", "pinhão", "pistácio", "amendoim",
		"linhaça", "semente", "chia", "sésamo", "girassol", "passas", "uvas passas", "tâmara",
		"figo seco", "coco ralado", "frutos secos",
	],
	"Azeite, óleo e vinagre": [
		"azeite", "óleo", "vinagre", "vinagre balsâmico", "óleo de coco",
	],
	"Molhos e caldos": [
		"caldo", "caldo de carne", "caldo de galinha", "caldo de legumes", "caldo de peixe",
		"caldo de marisco", "caldo de cogumelos", "molho de tomate", "molho de soja",
		"molho inglês", "molho bechamel", "molho pesto", "pesto", "ketchup", "maionese",
		"mostarda", "tabasco", "sriracha", "massa de pimentão", "massa pimentão",
	],
	"Especiarias e temperos": [
		"sal", "flor de sal", "pimenta", "pimenta preta", "colorau", "paprika", "pimentão doce",
		"pimentão", "cominhos", "caril", "curcuma", "açafrão", "noz moscada", "canela",
		"cravinho", "louro", "orégão", "piri piri", "especiarias", "tempero", "temperos",
		"alho em pó", "cebola em pó", "gengibre em pó", "malagueta seca", "tempero de cebola",
		"ervas de provence", "ervas secas", "orégão seco",
	],
	Congelados: [
		"congelado", "gelado", "douradinhos",
	],
	Aperitivos: [
		"batata palha", "batata doce palha", "batatas fritas", "tremoço", "pipocas",
	],
	Bebidas: [
		"água com gás", "água mineral", "sumo", "café", "chá", "refrigerante", "bebida",
	],
	"Bebidas alcoólicas": [
		"vinho", "vinho branco", "vinho tinto", "vinho do porto", "vinho verde", "cerveja",
		"aguardente", "brandy", "rum", "vodka", "gin", "whisky", "licor", "espumante", "sidra",
	],
	Casa: [
		"papel de alumínio", "película aderente", "papel vegetal", "guardanapo", "detergente",
		"esponja",
	],
};

/**
 * Words that decide the aisle whatever the rest of the name says. Checked
 * before the keywords, longest first.
 */
export const PT_PT_CATEGORY_MARKERS: Record<string, string[]> = {
	Congelados: ["congelado", "congelada"],
	Conservas: ["enlatado", "enlatada", "em lata", "de conserva", "em conserva"],
};
