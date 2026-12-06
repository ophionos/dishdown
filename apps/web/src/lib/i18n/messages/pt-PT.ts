/**
 * European Portuguese UI text (not Brazilian: "ecrã", "ficheiro", "guardar",
 * "definições"). Neutral imperative forms, as in pt-PT interfaces: "Guardar",
 * "Adicionar à lista", never "tu". Keys and shape come from `en.ts`.
 */
import { plural } from '../plural.ts';
import type { Messages } from './en.ts';
import editor from './pt-PT-editor.ts';
import errors from './pt-PT-errors.ts';
import nutrition from './pt-PT-nutrition.ts';
import planner from './pt-PT-planner.ts';
import recipe from './pt-PT-recipe.ts';

const messages: Messages = {
	...recipe,
	...planner,
	...editor,
	...nutrition,
	...errors,
	nav: {
		skip: 'Saltar para o conteúdo',
		main: 'Principal',
		recipes: 'Receitas',
		plan: 'Plano',
		list: 'Lista',
		pantry: 'Despensa',
		settings: 'Definições'
	},
	update: { ready: 'Há uma nova versão.', reload: 'Recarregar' },
	clockInput: { hour: 'Hora', minute: 'Minutos', meridiem: 'AM/PM' },
	common: {
		chooseFile: 'Escolher um ficheiro',
		chooseFiles: 'Escolher ficheiros',
		noFile: 'Nenhum ficheiro escolhido',
		filesChosen: (n: number) => `${n} ${plural('pt-PT', n, { one: 'ficheiro', other: 'ficheiros' })}`,
		dropFiles: 'ou largue os ficheiros aqui',
		save: 'Guardar',
		saving: 'A guardar…',
		cancel: 'Cancelar',
		edit: 'Editar',
		delete: 'Eliminar',
		reset: 'Repor',
		remove: 'Remover',
		moveUp: 'Mover para cima',
		moveDown: 'Mover para baixo'
	},
	error: {
		notFound: 'Página não encontrada',
		notFoundHint: 'Não há nenhuma página neste endereço.',
		offline: 'Sem ligação',
		failed: 'Ocorreu um erro',
		notLoaded: 'Não foi possível carregar a página.',
		back: 'Voltar a todas as receitas'
	},
	auth: {
		signIn: 'Inicie sessão para usar o Dishdown.',
		notThroughProxy: 'Abra o Dishdown através do respetivo proxy.',
		noUser: 'O proxy não enviou um utilizador.'
	},
	recipes: {
		title: 'Receitas',
		description: 'Receitas no Dishdown: Redom Kitchen.',
		count: (n: number) => `${n} ${plural('pt-PT', n, { one: 'receita', other: 'receitas' })}`,
		showing: (shown: number, total: number) => `A mostrar ${shown} de ${total} ${plural('pt-PT', total, { one: 'receita', other: 'receitas' })}`,
		newRecipe: 'Nova receita',
		emptyTitle: 'Ainda não há receitas',
		emptyIntroHtml:
			'O Dishdown lê receitas de ficheiros Markdown. Os ficheiros <code>.md</code> ficam na pasta <code>recipes</code> dentro da pasta de dados:',
		emptyHintHtml:
			'A pasta de dados predefinida é <code>./data</code>, junto ao local onde o servidor arranca, por isso a pasta predefinida é <code>./data/recipes/</code>. Pode ter subpastas. As imagens ficam em <code>$DISHDOWN_DATA_DIR/images/</code> ou junto às notas. Depois de criar a pasta, é preciso reiniciar o servidor uma vez. A partir daí, os ficheiros novos e alterados aparecem ao recarregar a página.',
		filter: 'Filtrar receitas',
		search: 'Pesquisar receitas',
		searchHint: 'Títulos, etiquetas, pastas e ingredientes. ing:grão procura só nos ingredientes.',
		sort: 'Ordenar',
		sorts: {
			title: 'Título A–Z',
			'title-desc': 'Título Z–A',
			newest: 'Mais recentes primeiro',
			oldest: 'Mais antigas primeiro',
			modified: 'Alteradas recentemente',
			rating: 'Melhor classificação'
		},
		folder: 'Pasta',
		allFolders: 'Todas as pastas',
		view: 'Vista',
		grid: 'Grelha',
		list: 'Lista',
		byTag: 'Filtrar por etiqueta',
		allTags: 'Todas',
		totalTime: 'Tempo total',
		prepTime: 'Tempo de preparação',
		cookTime: 'Tempo de cozedura',
		servings: 'Doses',
		rating: 'Classificação',
		favourite: 'Favorita',
		tags: 'Etiquetas',
		noMatch: 'Nenhuma receita corresponde',
		noMatchHint: 'Sem resultados para esta pesquisa ou etiqueta.',
		clearFilters: 'Limpar filtros'
	},
	timers: {
		title: 'Temporizadores',
		done: 'Concluído',
		paused: 'Em pausa',
		running: 'A decorrer',
		clearFinished: 'Limpar concluídos',
		show: 'Mostrar temporizadores',
		hide: 'Ocultar temporizadores',
		timeLeft: (time: string, status: string) => `Faltam ${time}, ${status}`,
		progress: (label: string) => `Progresso de ${label}`,
		pause: (label: string) => `Pausar ${label}`,
		resume: (label: string) => `Retomar ${label}`,
		addMinute: '+1 min',
		addMinuteFor: (label: string) => ` para ${label}`,
		reset: (label: string) => `Repor ${label}`,
		dismiss: (label: string) => `Fechar ${label}`,
		started: (label: string) => `Temporizador iniciado: ${label}`,
		finished: (timers: readonly { recipeTitle: string; label: string }[]) =>
			`Temporizador concluído: ${timers.map((t) => `${t.recipeTitle}, ${t.label}`).join('; ')}`
	},
	settings: {
		readOnlyNote: 'Entrou só com permissão de leitura. As definições da casa estão ocultas; as escolhas acima ficam guardadas só neste dispositivo.',
		title: 'Definições',
		appearance: 'Aspeto',
		theme: 'Tema',
		themeIntro: 'Guardado neste dispositivo. "Sistema" segue a definição do dispositivo.',
		themes: {
			system: 'Sistema',
			light: 'Claro',
			dark: 'Escuro',
			amoled: 'AMOLED',
			eink: 'eInk'
		},
		amoledHint: 'preto puro',
		einkHint: 'alto contraste, sem animações',
		language: 'Idioma',
		languageIntro:
			'Guardado neste dispositivo. O texto das receitas e as categorias da lista de compras seguem o idioma do servidor, não esta definição.',
		units: 'Unidades',
		unitsIntro:
			'Guardado neste dispositivo. Mostra quantidades e temperaturas em unidades métricas ou dos EUA nas receitas, no modo de cozinha, nas receitas partilhadas e na lista de compras. A nota nunca muda.',
		unitSystems: { 'as-written': 'Como escritas', metric: 'Métricas', us: 'EUA' },
		clock: 'Relógio',
		clockIntro: 'Aplica-se a toda a casa, em todos os dispositivos.',
		clockFormats: { '24h': '24 horas (13h30)', '12h': '12 horas (1:30 PM)' },
		features: 'Funcionalidades',
		featuresIntro:
			'Desative o que a sua casa não usa. As receitas estão sempre ativas. Desativar uma funcionalidade esconde-a e mantém os seus dados: ative-a de novo para recuperar tudo. Aplica-se a toda a casa, em todos os dispositivos.',
		featureLabels: {
			plan: 'Plano de refeições',
			list: 'Lista de compras',
			pantry: 'Despensa',
			nutrition: 'Nutrição',
			cookHistory: 'Histórico de confeção',
			suggest: 'Sugestões',
			share: 'Ligações de partilha',
			aiImport: 'Importação com IA'
		},
		featureHints: {
			plan: 'Refeições planeadas, sobras e o calendário.',
			list: 'A lista de compras e "Adicionar à lista" nas receitas e no plano.',
			pantry: 'O que já tem em casa, retirado da lista de compras.',
			nutrition: 'Estimativas de nutrição no editor de receitas.',
			cookHistory: 'Notas, classificações e fotos de cada vez que cozinhou uma receita.',
			suggest: 'Receitas sugeridas ao planear uma refeição.',
			share: 'Ligações públicas para uma receita, a lista de compras ou o plano desta semana.',
			aiImport: 'Ler uma receita de uma foto ou de um texto com o servidor de IA.'
		},
		featureNeeds: (name: string) => `Precisa de: ${name}.`,
		featureNoAi: 'A importação com IA não está configurada neste servidor.',
		modes: 'Modos de sugestão',
		modesIntro:
			'"Sugerir", no plano de refeições, ordena as receitas com um modo. Os filtros restringem as receitas; as regras de pontuação ordenam as restantes, e a primeira regra é a mais importante. Os modos incorporados podem ser alterados e repostos, mas não eliminados.',
		offline: 'Sem ligação. As definições precisam de ligação à rede.',
		defaultMode: 'Predefinido',
		builtIn: 'Incorporado',
		moveModeUp: (name: string) => `Mover ${name} para cima`,
		moveModeDown: (name: string) => `Mover ${name} para baixo`,
		confirmReset: 'Clicar de novo para repor',
		confirmDelete: 'Clicar de novo para eliminar',
		noRules: 'Sem regras de pontuação',
		filterCount: (n: number) => `${n} ${plural('pt-PT', n, { one: 'filtro', other: 'filtros' })}`,
		newModeName: 'Nome do novo modo',
		addMode: 'Adicionar modo',
		shares: 'Ligações de partilha',
		sharesIntro:
			'Qualquer pessoa com uma ligação ativa pode abrir o que ela partilha: uma receita (sem o histórico de confeção), a lista de compras (e marcar artigos) ou o plano de refeições desta semana. As ligações criam-se na página da receita, da lista ou do plano.',
		feed: 'Calendário',
		feedIntro:
			'Subscreva o plano de refeições numa aplicação de calendário. O endereço mostra as últimas 4 semanas e todas as refeições planeadas. Quem tiver o endereço pode ler o plano: revogue um endereço que já não use.',
		feedName: 'Nome do endereço',
		feedNameDefault: 'Calendário do telemóvel',
		feedCreate: 'Criar um endereço',
		feedNone: 'Ainda não há endereços de calendário.',
		feedSubscribe: 'Subscrever',
		feedAddress: (name: string) => `Endereço do calendário: ${name}`,
		feedRevoke: (name: string) => `Revogar ${name}`,
		api: 'Tokens da API',
		apiIntro:
			'Um token permite que outro programa, como o Home Assistant ou um assistente de IA através do MCP, leia e altere a lista de compras, o plano de refeições e a despensa e pesquise e leia receitas. Um token só de leitura não altera nada. Revogue um token que já não use.',
		apiName: 'Nome do token',
		apiAccess: 'Acesso',
		apiRead: 'Só leitura',
		apiWrite: 'Leitura e escrita',
		apiNameDefault: 'Token da API',
		apiCreate: 'Criar token',
		apiNone: 'Ainda não há tokens da API.',
		apiNewTitle: 'Novo token',
		apiShownOnce: 'Copie este token agora. Não volta a ser mostrado.',
		apiTokenLabel: 'O novo token',
		apiUsage: 'Endereço da API',
		apiHeader: 'Cabeçalho',
		apiMcp: 'Endereço MCP',
		apiDone: 'Concluído',
		apiCreated: (date: string) => `Criado a ${date}`,
		apiRevoke: (name: string) => `Revogar ${name}`
	},
	trash: {
		title: 'Lixo',
		intro:
			'Uma receita apagada vai para a pasta trash na pasta de dados. Recupere-a para a pasta de onde veio, ou apague-a de vez. Apagar de vez também apaga as imagens que só essa receita usava.',
		none: 'O lixo está vazio.',
		deleted: (date: string) => `Apagada a ${date}`,
		topFolder: 'Pasta de receitas',
		restore: 'Recuperar',
		restoreLabel: (title: string) => `Recuperar ${title}`,
		deleteForever: 'Apagar de vez',
		deleteForeverLabel: (title: string) => `Apagar ${title} de vez`,
		confirmDelete: 'Apagar de vez?',
		empty: 'Esvaziar o lixo',
		confirmEmpty: (n: number) => `Apagar ${n} ${plural('pt-PT', n, { one: 'receita', other: 'receitas' })} de vez?`,
		restored: 'Recuperada:',
		restoredAs: 'Já existe uma receita com este nome, por isso voltou como:',
		erased: (n: number) =>
			n === 0
				? 'Apagada de vez.'
				: `Apagada de vez, com ${n} ${plural('pt-PT', n, { one: 'imagem que só ela usava', other: 'imagens que só ela usava' })}.`,
		emptied: (n: number) =>
			n === 0
				? 'O lixo está vazio.'
				: `O lixo está vazio. ${plural('pt-PT', n, { one: 'Foi também apagada 1 imagem', other: `Foram também apagadas ${n} imagens` })} que só essas receitas usavam.`,
		offline: 'Está sem ligação. O lixo precisa de ligação.'
	},
	modes: {
		name: 'Nome',
		useAsDefault: 'Usar como modo predefinido',
		filters: 'Filtros',
		filtersHint: 'Restringem as receitas antes da pontuação. Todos têm de corresponder.',
		field: 'Campo',
		chooseField: 'Escolher um campo',
		properties: 'Propriedades',
		tags: 'Etiquetas',
		condition: 'Condição',
		operators: {
			number: { eq: 'igual a', gt: 'maior que', lt: 'menor que', between: 'entre' },
			date: {
				eq: 'é em',
				before: 'antes de',
				after: 'depois de',
				'within-last': 'nos últimos N dias',
				'not-within-last': 'não nos últimos N dias',
				between: 'entre'
			},
			boolean: { 'is-true': 'é verdadeiro', 'is-false': 'é falso' },
			string: { eq: 'igual a', contains: 'contém', 'one-of': 'é um de' },
			tag: { has: 'tem a etiqueta', 'not-has': 'não tem a etiqueta' }
		},
		from: 'De',
		to: 'Até',
		and: 'e',
		days: 'Dias',
		daysUnit: 'dias',
		date: 'Data',
		number: 'Número',
		value: 'Valor',
		yes: 'verdadeiro',
		no: 'falso',
		values: 'Valores, separados por vírgulas',
		text: 'Texto',
		removeFilter: 'Remover este filtro',
		addFilter: '+ Adicionar filtro',
		rules: 'Regras de pontuação',
		rulesHint: 'A primeira regra é a mais importante.',
		property: 'Propriedade',
		chooseProperty: 'Escolher uma propriedade',
		prefer: 'Preferir',
		pantryCoverage: 'Cobertura da despensa',
		removeRule: 'Remover esta regra',
		addRule: '+ Adicionar regra',
		// The check's detail is English server text: show a sentence of our own.
		filterInvalid: (field: string) => `O filtro em "${field}" não tem um valor válido.`,
		builtinNames: {
			'builtin-rediscover': 'Redescobrir as favoritas',
			'builtin-go-to': 'As receitas de sempre',
			'builtin-find-new': 'Descobrir receitas novas',
			'builtin-use-what-i-have': 'Usar o que tenho'
		},
		direction: (field, type, direction) => {
			const known: Record<string, Record<typeof direction, string>> = {
				lastMade: { 'favor-low': 'Feita há mais tempo', 'favor-high': 'Feita há menos tempo', 'favor-none': 'Nunca feita' },
				favorite: { 'favor-high': 'Favorita', 'favor-low': 'Não favorita', 'favor-none': 'Sem marca de favorita' },
				cookedCount: { 'favor-high': 'Feita mais vezes', 'favor-low': 'Feita menos vezes', 'favor-none': 'Sem contagem de confeções' },
				'@pantry': { 'favor-high': 'Mais ingredientes na despensa', 'favor-low': 'Menos ingredientes na despensa', 'favor-none': 'Sem cobertura da despensa' }
			};
			const phrase = known[field]?.[direction];
			if (phrase) return phrase;
			const label = field || 'campo';
			if (direction === 'favor-none') return `Sem ${label}`;
			if (type === 'boolean') return direction === 'favor-high' ? `Tem ${label}` : `Não tem ${label}`;
			if (type === 'date') return direction === 'favor-high' ? `${label} mais recente` : `${label} menos recente`;
			return direction === 'favor-high' ? `Mais ${label}` : `Menos ${label}`;
		}
	}
};

export default messages;
