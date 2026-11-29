/**
 * European Portuguese UI text of one area (see `en-recipe.ts`). Typed by the
 * English area, so a missing or extra key is a type error.
 */
import type en from './en-recipe.ts';
import { plural } from '../plural.ts';
import type { Language } from '../languages.ts';

const area: typeof en = {
	recipe: {
		allRecipes: 'Todas as receitas',
		tags: 'Etiquetas',
		favourite: 'Favorita',
		favouriteHidden: '(favorita)',
		prep: 'Preparação',
		cook: 'Cozedura',
		total: 'Total',
		serves: 'Doses',
		rating: 'Classificação',
		cooked: 'Cozinhada',
		lastMade: 'Última vez',
		diet: 'Dieta',
		allergens: 'Alergénios',
		nutrition: { calories: 'Calorias', carbs: 'Hidratos de carbono', fat: 'Gordura', protein: 'Proteína' },
		source: 'Fonte',
		opensInNewTab: ' (abre num novo separador)',
		problemsLabel: 'Problemas nesta nota',
		problemsTitle: 'Esta nota tem problemas:',
		servings: 'Doses',
		scale: 'Escala',
		fewerServings: 'Menos doses',
		smaller: 'Menor',
		moreServings: 'Mais doses',
		larger: 'Maior',
		servingsUnit: ' doses',
		scalePreset: 'Escala ',
		cookMode: 'Modo de cozinha',
		print: 'Imprimir',
		allSteps: 'Todos os passos',
		stepByStep: 'Passo a passo',
		stepOf: (n: number, total: number) => `Passo ${n} de ${total}`,
		previousStep: 'Anterior',
		nextStep: 'Seguinte',
		forThisStep: 'Para este passo',
		startTimerFor: 'Iniciar um temporizador de',
		wakeOn: 'O ecrã fica ligado.',
		wakePending: 'A manter o ecrã ligado…',
		wakeUnsupported: 'Este navegador não consegue manter o ecrã ligado aqui (precisa de HTTPS).',
		wakeFailed: 'Não foi possível manter o ecrã ligado.',
		sections: 'Secções da receita',
		ingredients: 'Ingredientes',
		method: 'Preparação',
		notes: 'Notas',
		history: 'Histórico',
		uncheckAll: 'Desmarcar tudo'
	},
	history: {
		title: 'Histórico de confeção',
		markCooked: 'Marcar como cozinhada',
		notCooked: 'Ainda não foi cozinhada.',
		date: 'Data',
		photo: 'Fotografia',
		replacePhoto: 'Substituir fotografia',
		note: 'Nota',
		notePlaceholder: 'Como correu?',
		removePhoto: 'Remover a fotografia',
		addToHistory: 'Adicionar ao histórico',
		photoFrom: (date: string) => `Fotografia de ${date}`,
		confirmDelete: 'Clique novamente para eliminar',
		unreadableImage: 'Não foi possível ler este ficheiro como imagem.',
		noConnectionPhoto: 'Sem ligação ao servidor. Nada foi guardado.',
		photoRefused: (status: number) => `O servidor recusou a fotografia (HTTP ${status}).`,
		offlineSave: 'Sem ligação, ou o servidor não respondeu. O histórico de confeção precisa de ligação.',
		offlinePhoto: 'Sem ligação. O histórico de confeção precisa de ligação.'
	},
	addToList: {
		onList: 'Na lista',
		add: 'Adicionar à lista',
		viewList: 'Ver lista',
		pantry: 'Despensa',
		updateTitle: 'Atualizar a lista de compras',
		addTitle: 'Adicionar à lista de compras',
		scaleNote: (listScale: string) => `Está na lista com ${listScale}. Ao guardar, usam-se as quantidades mostradas aqui.`,
		selectAll: 'Selecionar tudo',
		selectNone: 'Selecionar nada',
		removeFromList: 'Remover da lista',
		addCount: (n: number) => `Adicionar ${n}`
	},
	share: {
		share: 'Partilhar',
		title: 'Partilhar esta receita',
		intro:
			'Quem tiver a ligação pode ler esta receita, sem o histórico de confeção, até a ligação expirar ou ser revogada.',
		linkWorksFor: 'A ligação funciona durante',
		createLink: 'Criar ligação',
		close: 'Fechar',
		revoke: 'Revogar',
		copy: 'Copiar',
		copied: 'Copiado',
		shareVia: 'Enviar',
		copyHint: 'Prima Ctrl+C para copiar',
		address: 'Endereço da ligação de partilha',
		noLinksAll: 'Não há ligações de partilha ativas.',
		noLinksRecipe: 'Não há ligações ativas para esta receita.',
		gone: '(já não está na pasta de receitas)',
		offline: 'Sem ligação. As ligações de partilha precisam de ligação.',
		expiryChoices: { '1d': '1 dia', '7d': '7 dias', '30d': '30 dias', never: 'Nunca expira' },
		neverExpires: 'Nunca expira',
		expiryUnknown: 'Validade desconhecida',
		expiresOn: (date: string) => `Expira em ${date}`,
		expired: 'Expirada',
		expiresSoon: 'Expira em menos de uma hora',
		expiresInHours: (lang: Language, n: number) =>
			`Expira em ${n} ${plural(lang, n, { one: 'hora', other: 'horas' })}`,
		expiresInDays: (lang: Language, n: number) => `Expira em ${n} ${plural(lang, n, { one: 'dia', other: 'dias' })}`
	}
};

export default area;
