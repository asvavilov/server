// Вызов локальной модели на ai-vm (Ollama через SSH-туннель на 127.0.0.1:11434).
// Системный промпт читается из файла на каждый запрос — правка подхватывается без
// перезапуска бота. Файл лежит в репозитории (prompts/system.md) и смонтирован в контейнер.
import * as fs from 'node:fs';

const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen3.5:4b-q4_K_M';
const PROMPT_FILE = process.env.PROMPT_FILE || '/app/prompts/system.md';
const NUM_PREDICT = Number(process.env.OLLAMA_NUM_PREDICT || 80);
const TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS || 25000);

// Промпт читаем каждый раз: если файл пропал — берём встроенный минимум, чтобы бот
// не замолчал из-за опечатки в пути.
function readSystemPrompt(): string {
	try {
		const text = fs.readFileSync(PROMPT_FILE, 'utf8').trim();
		if (text) {
			return text;
		}
	} catch (error) {
		console.error(`[llm] не прочитал промпт ${PROMPT_FILE}: ${(error as Error)?.message || error}`);
	}
	return 'Ты РонинБот. Отвечай коротко, по-русски, одним-двумя предложениями.';
}

// Спросить модель. Возвращает текст ответа или null, если модель недоступна/ответила пусто.
export async function askModel(question: string): Promise<string | null> {
	const q = (question || '').trim();
	if (!q) {
		return null;
	}
	const body = {
		model: OLLAMA_MODEL,
		messages: [
			{ role: 'system', content: readSystemPrompt() },
			{ role: 'user', content: q },
		],
		stream: false,
		// qwen3.5 умеет «думать»: при think=true в ответе будет блок размышлений,
		// а нам нужен только короткий ответ в чат. Держим выключенным.
		think: false,
		keep_alive: -1,
		options: {
			num_predict: NUM_PREDICT,
			num_ctx: 4096,
			temperature: 0.7,
			top_p: 0.8,
		},
	};
	try {
		const res = await fetch(`${OLLAMA_URL}/api/chat`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!res.ok) {
			console.error(`[llm] HTTP ${res.status}`);
			return null;
		}
		const data: any = await res.json();
		const text = String(data?.message?.content || '').trim();
		if (!text) {
			console.error('[llm] пустой ответ модели');
			return null;
		}
		console.log(`[llm] ${data?.eval_count || 0} ток. за ${((data?.eval_duration || 0) / 1e9).toFixed(1)} с`);
		return text;
	} catch (error) {
		console.error(`[llm] запрос не удался: ${(error as Error)?.message || error}`);
		return null;
	}
}

// Убрать из текста упоминание бота (VK: [club123|@name], Telegram: @BotName).
export function stripMention(text: string): string {
	const group = (process.env.VK_GROUP || '').trim();
	const bot = (process.env.BOT || '').trim();
	let out = text || '';
	if (group) {
		out = out.replace(new RegExp(`\\[club${group}\\|[^\\]]*\\]`, 'gi'), ' ');
		out = out.replace(new RegExp(`@club${group}\\b`, 'gi'), ' ');
	}
	if (bot) {
		out = out.replace(new RegExp(bot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
	}
	return out.replace(/\s+/g, ' ').trim();
}
