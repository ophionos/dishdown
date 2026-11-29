/**
 * European Portuguese UI text of one area (see `en-nutrition.ts`). Typed by the
 * English area, so a missing or extra key is a type error.
 */
import { plural } from '../plural.ts';
import type en from './en-nutrition.ts';

const area: typeof en = {
	nutrition: {
		estimate: 'Estimar a partir dos ingredientes',
		estimating: 'A estimar…',
		heading: 'Estimativa nutricional',
		intro: 'Uma estimativa feita com tabelas de composição de alimentos, a partir dos ingredientes guardados. Se os alterou, guarde a receita primeiro.',
		perServing: (n: number) => `Por dose (a receita dá ${n} ${plural('pt-PT', n, { one: 'dose', other: 'doses' })}).`,
		total: 'Para a receita inteira: a nota não indica doses.',
		labels: { energyKcal: 'Energia', protein: 'Proteína', fat: 'Gordura', carbs: 'Hidratos de carbono', fibre: 'Fibra', salt: 'Sal' },
		incompleteMark: 'alguns ingredientes não têm valor',
		incomplete: '* Alguns ingredientes contados não têm valor para este nutriente, por isso o número fica abaixo do real.',
		useValues: 'Usar estes valores',
		useHint: 'Preenche as calorias, a proteína, a gordura e os hidratos de carbono do formulário. A fibra e o sal são só mostrados. Nada é gravado até guardar a receita.',
		useNeedsServings: 'Os campos de nutrição são por dose. Indique as doses da receita e guarde-a; depois estime de novo.',
		used: 'Os valores estão no formulário. Guarde a receita para os manter.',
		lines: 'Ingredientes',
		counted: (grams: string) => `${grams} g, contado como`,
		noAmount: 'Não contado: sem quantidade.',
		noGrams: 'Não contado: o peso não é conhecido.',
		noMatch: 'Não contado: nenhum alimento escolhido.',
		giveWeight: 'Indicar o peso',
		grams: 'Gramas',
		perPiece: 'por unidade',
		perUnit: (unit: string) => `por ${unit}`,
		perMl: 'por ml',
		saveWeight: 'Guardar',
		gramsInvalid: 'Indique um número de gramas maior do que 0 e até 10000.',
		proposals: 'Sugestões',
		choose: (food: string, source: string) => `Usar ${food} (${source})`,
		search: 'Pesquisar',
		searchFood: 'Alimento a pesquisar',
		searchSource: 'Tabela',
		noResults: 'Nenhum alimento encontrado.',
		close: 'Fechar',
		change: 'Alterar',
		removeMatch: 'Remover escolha',
		sources: 'Fontes',
		mappingInvalid: 'O ficheiro nutrition/mapping.json da pasta de dados não é válido, por isso a estimativa não usa os alimentos escolhidos. Corrija-o ou remova-o.',
		noSources: 'Nenhuma tabela nutricional está ativa. Ative uma nas Definições.',
		offline: 'A estimativa precisa de ligação ao servidor.'
	},
	nutritionSources: {
		title: 'Fontes nutricionais',
		intro:
			'As tabelas de composição de alimentos que a estimativa nutricional do editor de receitas usa, pela ordem em que as experimenta. Cada ingrediente usa a primeira tabela ativa em que foi escolhido um alimento para ele.',
		foods: (n: number) => `${n} ${plural('pt-PT', n, { one: 'alimento', other: 'alimentos' })}`,
		shipped: 'incluída no Dishdown',
		data: 'da pasta de dados',
		enable: (title: string) => `Usar ${title}`,
		moveUp: (title: string) => `Mover ${title} para cima`,
		moveDown: (title: string) => `Mover ${title} para baixo`,
		none: 'Não foi encontrada nenhuma tabela nutricional.',
		invalid: 'Estes ficheiros da pasta nutrition não foram carregados:',
		reasons: { notJson: 'não é JSON', badShape: 'formato errado em', tooLarge: 'demasiado grande', unreadable: 'não pode ser lido' },
		mappingInvalid: 'O ficheiro nutrition/mapping.json não é válido. Os alimentos escolhidos e os pesos não podem ser alterados até o corrigir ou remover.',
		addHtml:
			'Para adicionar a tabela do INSA (Portugal) ou a CIQUAL (França), descarregue a tabela, execute <code>npm run nutrition:convert -- insa &lt;ficheiro&gt; --version &lt;versão&gt;</code> (ou <code>ciqual</code>) numa cópia do repositório e copie o ficheiro JSON para <code>nutrition/</code> na pasta de dados.',
		offline: 'Esta alteração precisa de ligação ao servidor.'
	}
};

export default area;
