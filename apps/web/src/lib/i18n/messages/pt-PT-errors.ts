/**
 * European Portuguese text for the error codes (see `en-errors.ts`). Typed by
 * the English area, so a missing or extra key is a type error. `detail` is
 * English text from a parser. It is never translated: the sentence around it
 * is translated, and the detail follows as it is.
 */
import type en from './en-errors.ts';
import { plural } from '../plural.ts';

type What = { what: string };
/** "A fotografia" / "A imagem" (both feminine). */
const what = (p: What): string => (p.what === 'photo' ? 'fotografia' : 'imagem');

const area: typeof en = {
	errors: {
		badRequest: 'O pedido não é válido. Recarregue a página e tente de novo.',
		recipeNotFound: 'Receita não encontrada.',
		conflict: 'Esta receita mudou desde que a abriu. Recarregue a página para editar a nova versão.',
		nameTaken: 'Já existe uma receita com este nome nessa pasta. Nada foi guardado.',
		nameTakenOthersSaved: 'Já existe uma receita com este nome nessa pasta. As outras alterações foram guardadas.',
		readBack: (p: { action: string }) =>
			`A receita foi ${p.action === 'created' ? 'criada' : p.action === 'restored' ? 'recuperada' : 'guardada'}, mas não foi possível lê-la de novo. Verifique o ficheiro.`,
		badFileName: 'A pasta ou o título tem caracteres que um nome de ficheiro não pode ter.',
		frontmatterFields: 'O frontmatter não é YAML válido, por isso os campos não podem ser alterados. Use "Editar em Markdown".',
		frontmatterInvalid: (p: { detail: string }) => `O frontmatter não é YAML válido, por isso a nota não foi alterada: ${p.detail}`,
		noteNotChanged: (p: { detail: string }) => `A nota não foi alterada: ${p.detail}`,
		frontmatterUnreadable: (p: { detail: string }) => `O frontmatter não é YAML válido, por isso os seus campos não são usados: ${p.detail}`,
		uploadEmpty: (p: What) => `A ${what(p)} está vazia.`,
		uploadTooLarge: (p: What & { kb: number }) => `A ${what(p)} tem mais de ${p.kb} KB.`,
		uploadType: (p: What) => `A ${what(p)} tem de ser uma imagem JPEG, WebP ou PNG.`,
		uploadMissing: (p: What) => `A ${what(p)} não está no servidor. Carregue-a de novo.`,
		historyEntryGone: 'Esse registo já não está no histórico.',
		mealGone: 'Essa refeição já não está no plano.',
		mealTypeUnknown: 'Tipo de refeição desconhecido.',
		mealTypeInUse: (p: { count: number }) =>
			p.count === 1
				? 'Uma refeição usa este tipo de refeição. Mova-a ou remova-a primeiro.'
				: `${p.count} refeições usam este tipo de refeição. Mova-as ou remova-as primeiro.`,
		planRecipeMissing:
			'Falta o ficheiro da receita desta refeição (eliminado ou com outro nome fora do Dishdown). Nada foi alterado: não é possível calcular de novo os artigos da lista de compras.',
		itemNameMissing: 'Escreva o nome de um artigo, por exemplo "2 kg batatas".',
		undoExpired: 'Já não é possível anular.',
		pantryFenced: 'Em pantry.md, esta linha está dentro de um bloco de código, ou a nota acaba dentro de um. Altere-a num editor de texto.',
		pantryUndoChanged: 'A despensa mudou entretanto, por isso não foi anulado. Altere as quantidades na página Despensa.',
		unknownShop: (p: { shop: string }) => `Não há nenhuma loja chamada "${p.shop}". Adicione-a em "Ordenar corredores".`,
		aislesFenced: 'Em aisles.md, esta linha está dentro de um bloco de código, ou a nota acaba dentro de um. Altere-a num editor de texto.',
		modeUnknown: 'Modo de sugestão desconhecido.',
		builtInModeDelete: 'Um modo incorporado não pode ser eliminado. Reponha-o.',
		notBuiltInMode: 'Só um modo incorporado pode ser reposto.',
		tooManyShares: (p: { max: number }) =>
			`Uma receita pode ter no máximo ${p.max} ${plural('pt-PT', p.max, { one: 'ligação de partilha', other: 'ligações de partilha' })}. Revogue uma primeiro.`,
		shareGone: 'Esta ligação de partilha não existe ou já não está ativa.',
		tooManyTokens: (p: { max: number }) => `Pode haver no máximo ${p.max}. Revogue um primeiro.`,
		tokenGone: 'Este endereço já não existe.',
		readOnlyUser: 'Entrou só com permissão de leitura. Só as marcações na lista são guardadas.',
		trashEntryGone: 'Esta nota já não está no lixo.',
		trashNotErased: (p: { count: number }) =>
			p.count === 1
				? 'Não foi possível eliminar uma nota, que continua no lixo. Verifique as permissões do ficheiro.'
				: `Não foi possível eliminar ${p.count} notas, que continuam no lixo. Verifique as permissões dos ficheiros.`,
		trashNotRestored: 'Não foi possível ler a nota, por isso não foi recuperada. Verifique as permissões do ficheiro.',
		nutritionSourceUnknown: (p: { source: string }) => `Não existe a tabela nutricional "${p.source}". Recarregue a página.`,
		nutritionFoodUnknown: (p: { source: string; id: string }) => `A tabela "${p.source}" não tem o alimento ${p.id}. Recarregue a página.`,
		nutritionMappingInvalid: 'O ficheiro nutrition/mapping.json da pasta de dados não é válido, por isso não foi alterado. Corrija-o ou remova-o.',
		importUrlMissing: 'Introduza um endereço web.',
		importTextMissing: 'Cole primeiro o texto da receita.',
		importTextTooLong: 'O texto é demasiado longo.',
		importInstagram: 'Não é possível ler páginas do Instagram. Copie a legenda e use "Ler texto".',
		importNotWebPage: 'Esse endereço não é uma página web.',
		importNoMeta: 'A página não tem título nem descrição para ler.',
		importTooComplex: 'Esta página ou texto é demasiado complexo para ler. Copie só o texto da receita e use "Ler texto".',
		importNoRecipe: 'O Dishdown não encontrou uma receita nesta página. Copie o texto da receita e use "Ler texto".',
		fetchNotUrl: 'Isso não é um endereço web.',
		fetchHttpOnly: 'A importação só lê endereços http e https.',
		fetchNotPublic: 'A importação só lê endereços web públicos.',
		fetchRedirects: 'A página redireciona demasiadas vezes.',
		fetchStatus: (p: { status: number }) => `O site respondeu ${p.status}.`,
		fetchTooLarge: (p: { mb: number }) => `A transferência tem mais de ${p.mb} MB.`,
		fetchTimeout: 'O site demorou demasiado a responder.',
		fetchFailed: (p: { detail: string }) => `Não foi possível ler a página (${p.detail}).`,
		featureOff: 'Esta funcionalidade está desativada nas Definições.',
		aiOff: 'A importação com IA não está configurada neste servidor.',
		aiUnavailable: (p: { host: string }) => `O servidor de IA (${p.host}) não respondeu. Confirme que está a funcionar e tente novamente.`,
		aiTimeout: (p: { host: string }) => `O servidor de IA (${p.host}) demorou demasiado a responder.`,
		aiInvalid: 'A resposta do servidor de IA não era uma receita. Tente novamente ou use "Ler texto".',
		importEmpty: (p: { missing: string }) =>
			`${p.missing === 'ingredients' ? 'Não foram encontrados ingredientes' : p.missing === 'steps' ? 'Não foram encontrados passos' : 'Não foram encontrados ingredientes nem passos'}. Adicione-os antes de guardar.`,
		importTiktokShort: 'O TikTok pode encurtar a legenda nos dados da página. Verifique se todos os ingredientes estão lá.',
		importTextFallback: 'Esta página não tem dados de receita, por isso o Dishdown leu o seu texto. Verifique todos os campos antes de guardar.',
		aiCheck: 'Um modelo de IA leu esta receita. Pode cometer erros: verifique todos os campos antes de guardar.',
		offline: 'Esta página não está guardada neste dispositivo. As páginas que abriu antes estão guardadas.',
		noAnswer: 'O servidor não respondeu. A alteração pode não ter sido guardada.',
		refused: (p: { status: number }) => `O servidor recusou a alteração (HTTP ${p.status}).`,
		cannotResize: 'Este navegador não consegue redimensionar imagens.',
		photoTooLarge: 'A fotografia continua demasiado grande depois de redimensionada.'
	}
};

export default area;
