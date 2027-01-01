import type { Question, Quiz } from '../types';

const OLLAMA_BASE = 'http://localhost:11434';
export const DEFAULT_MODEL = 'llama3.2:1b';
const PULL_STALL_TIMEOUT = 120_000;
const GENERATE_TIMEOUT = 120_000;

export async function checkOllama(): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function listModels(): Promise<string[]> {
  const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Failed to list models: ${res.statusText}`);
  const data = await res.json();
  return (data.models ?? []).map((m: { name: string }) => m.name);
}

// Downloads a model, reporting whole percentages as they change. The pull is
// streamed so the timeout can apply to silence rather than to the whole
// download: a fixed limit cut off slow connections that were still progressing.
export async function pullModel(
  model: string = DEFAULT_MODEL,
  onProgress?: (percent: number) => void,
  stallTimeout: number = PULL_STALL_TIMEOUT,
): Promise<void> {
  const controller = new AbortController();
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const resetStallTimer = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(), stallTimeout);
  };
  resetStallTimer();
  try {
    let res: Response;
    try {
      res = await fetch(`${OLLAMA_BASE}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model, stream: true }),
        signal: controller.signal,
      });
    } catch {
      throw new Error('Could not reach Ollama. Make sure it is running (ollama serve).');
    }
    if (!res.ok) throw new Error(`Failed to pull model: ${await describeFailure(res)}`);
    await readPullStream(res, resetStallTimer, onProgress);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`The download stalled. Check your connection and try again, or run "ollama pull ${model}" in a terminal.`);
    }
    throw err;
  } finally {
    clearTimeout(stallTimer);
  }
}

// Ollama streams one JSON object per line: byte counts for each layer, then
// {"status": "success"}. Failures can arrive as {"error": "..."} under HTTP 200.
async function readPullStream(
  res: Response,
  onActivity: () => void,
  onProgress?: (percent: number) => void,
): Promise<void> {
  const layers = new Map<string, { total: number; completed: number }>();
  let succeeded = false;
  let lastPercent = -1;

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    let event: { status?: unknown; error?: unknown; digest?: unknown; total?: unknown; completed?: unknown } | null;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (!event || typeof event !== 'object') return;
    if (typeof event.error === 'string') throw new Error(`Failed to pull model: ${event.error}`);
    if (event.status === 'success') succeeded = true;
    if (typeof event.digest !== 'string' || typeof event.total !== 'number' || event.total <= 0) return;
    layers.set(event.digest, {
      total: event.total,
      completed: typeof event.completed === 'number' ? event.completed : 0,
    });
    let total = 0;
    let completed = 0;
    for (const layer of layers.values()) {
      total += layer.total;
      completed += layer.completed;
    }
    const percent = Math.min(100, Math.floor((completed / total) * 100));
    // A newly announced layer raises the total; never move the bar backwards.
    if (percent > lastPercent) {
      lastPercent = percent;
      onProgress?.(percent);
    }
  };

  const reader = res.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch {
        // The connection dropped, or the stall timer aborted it.
        break;
      }
      if (chunk.done) break;
      onActivity();
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach(handleLine);
    }
    handleLine(buffer);
  }
  if (!succeeded) throw new Error('The download was interrupted. Try again to pick up where it left off.');
}

// Ollama reports failures as `{ "error": "..." }` (e.g. "model 'x' not found"),
// which is far more useful than the bare HTTP status text.
async function describeFailure(res: Response): Promise<string> {
  try {
    const data: unknown = await res.json();
    if (data && typeof data === 'object') {
      const { error } = data as { error?: unknown };
      if (typeof error === 'string' && error.trim()) return error.trim();
    }
  } catch { /* body wasn't JSON */ }
  return res.statusText || `HTTP ${res.status}`;
}

function buildQuizPrompt(topic: string): string {
  // A topic like `The "Big Bang" theory` would otherwise break the JSON
  // example below, and small models copy that broken JSON verbatim.
  const quotedTopic = JSON.stringify(topic);
  return `You are a quiz generator. Generate a 10-question multiple-choice quiz about: ${quotedTopic}.

Return ONLY valid JSON with NO markdown formatting, NO code blocks, and NO extra text. The JSON must match this exact structure:
{
  "topic": ${quotedTopic},
  "questions": [
    {
      "id": 1,
      "question": "Question text here?",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctAnswer": 0,
      "explanation": "Brief explanation why this is correct."
    }
  ]
}

Rules:
- Each question must have exactly 4 options
- correctAnswer must be the 0-based index of the correct option (0, 1, 2, or 3)
- Questions should range from easy to hard
- Explanations should be 1-2 sentences
- Output ONLY the JSON, nothing else before or after`;
}

// Thrown when the caller aborts generation via its signal, so the UI can tell
// a deliberate cancel apart from Ollama being unreachable.
export class GenerationCancelledError extends Error {
  constructor() {
    super('Quiz generation cancelled.');
    this.name = 'GenerationCancelledError';
  }
}

export async function generateQuiz(
  topic: string,
  model: string = DEFAULT_MODEL,
  cancelSignal?: AbortSignal,
): Promise<string> {
  const prompt = buildQuizPrompt(topic);
  const timeout = AbortSignal.timeout(GENERATE_TIMEOUT);
  const signal = cancelSignal ? AbortSignal.any([cancelSignal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(`${OLLAMA_BASE}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        format: 'json',
        // Ollama ignores top-level sampling params; they must go in `options`.
        options: {
          temperature: 0.7,
          num_predict: 4096,
        },
      }),
      signal,
    });
  } catch (err) {
    if (cancelSignal?.aborted) throw new GenerationCancelledError();
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error(`Ollama took longer than ${GENERATE_TIMEOUT / 1000}s to respond. Try a shorter topic or a smaller model.`);
    }
    throw new Error('Could not reach Ollama. Make sure it is running (ollama serve).');
  }
  if (!res.ok) {
    const reason = await describeFailure(res);
    // A fresh Ollama install has no models yet; point at the in-app fix
    // instead of only echoing "model 'llama3.2:1b' not found".
    if (res.status === 404 || /not found/i.test(reason)) {
      throw new Error(`Model "${model}" isn't installed. Click "Setup local model" below to download it, then try again.`);
    }
    throw new Error(`Ollama generate failed: ${reason}`);
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // Cancelling while the body is still streaming in aborts the read too.
    if (cancelSignal?.aborted) throw new GenerationCancelledError();
    throw new Error('Ollama sent back an unreadable response. Try again.');
  }
  const response = data && typeof data === 'object' ? (data as { response?: unknown }).response : undefined;
  return typeof response === 'string' ? response : '';
}

// A letter label in front of option text: "A) Paris", "b. Rome", and the
// parenthesized "(C) Berlin" some models use.
const OPTION_LABEL = /^(?:\(([A-Da-d])\)|([A-Da-d])\s*[).:])\s+(.+)$/;

// Finds the option an answer spells out. Models often finish the answer like a
// sentence or quote it ("Berlin.", "'Berlin'") when the option has neither, so
// fall back to ignoring those, as long as only one option fits. A bare number is
// left alone: "2." could be a position or a value. Each step tries the exact
// case first, since options may differ only by it ("-d" and "-D").
function stripAnswerPunctuation(text: string): string {
  return text.replace(/^["'\u201c\u2018]+|["'\u201d\u2019.,]+$/g, '').trim();
}

function findOptionIgnoringCase(options: string[], text: string): number {
  const exact = options.flatMap((o, i) => (o === text ? [i] : []));
  if (exact.length === 1) return exact[0];
  const anyCase = options.flatMap((o, i) => (o.toLowerCase() === text.toLowerCase() ? [i] : []));
  return anyCase.length === 1 ? anyCase[0] : -1;
}

function findOptionByText(options: string[], text: string): number {
  const match = findOptionIgnoringCase(options, text);
  if (match >= 0) return match;
  const loose = stripAnswerPunctuation(text);
  if (!loose || /^\d+$/.test(loose)) return -1;
  return findOptionIgnoringCase(options.map(stripAnswerPunctuation), loose);
}

// Options count as repeated when they differ only in capitalization ("Paris"
// and "paris"). A letter on its own keeps its case: "git branch -d" and "-D",
// or the units g and G, are different answers. The article in "A cat" is not.
function repeatedOptionKey(option: string): string {
  return option.replace(/^a (?=\w)|[a-z]{2,}/gi, (word) => word.toLowerCase());
}

// Small models don't always follow the 0-based index rule: besides 2 they
// emit "2", a letter ("C", "c)", "(C)"), the text of the correct option itself, or
// both ("C) Paris"). Some also wrap the answer in a one-item array ([2],
// ["C"]); unwrap that, but a list of several answers is ambiguous.
function resolveCorrectAnswer(raw: unknown, options: string[]): number | null {
  if (Array.isArray(raw)) {
    if (raw.length !== 1 || Array.isArray(raw[0])) return null;
    raw = raw[0];
  }
  if (typeof raw === 'number' || (typeof raw === 'string' && /^\s*\d+\s*$/.test(raw))) {
    const idx = Number(raw);
    if (Number.isInteger(idx) && idx >= 0 && idx < options.length) return idx;
    // Math quizzes have numeric options, and models often give the answer's
    // value instead of its index: 8 for ["2", "4", "6", "8"]. An out-of-range
    // index can't be meant as one, so fall back to matching the option text.
    const byValue = options.findIndex((o) => o === String(raw).trim());
    return byValue >= 0 ? byValue : null;
  }
  if (typeof raw !== 'string') return null;
  const answer = raw.trim();
  // Check the option text before reading a letter: when the options are
  // letters themselves (notes ["C", "G", "E", "B"], grades), "B" names that
  // option, not the second position.
  const idx = findOptionByText(options, answer);
  if (idx >= 0) return idx;
  // Models also spell the letter out: "Option C", "Answer: b", "Choice (D)".
  const bareAnswer = answer.replace(/^(?:the\s+)?(?:correct\s+)?(?:option|answer|choice)\s*(?:is\b)?\s*[:#-]?\s*/i, '');
  const letter = bareAnswer.match(/^(?:\(([A-Da-d])\)|([A-Da-d])[).:]?)$/);
  if (letter) return (letter[1] ?? letter[2]).toUpperCase().charCodeAt(0) - 65;
  // The same lead-in can come before the option's text: "Answer: Paris". A
  // number is left out, since "Option 2" could be a position or a value.
  if (!/^\d+$/.test(bareAnswer)) {
    const byText = findOptionByText(options, bareAnswer);
    if (byText >= 0) return byText;
  }
  // Only trust a "letter + text" answer when both halves agree, so a
  // contradictory "B) Paris" (Paris being C) drops the question instead.
  const labelled = bareAnswer.match(OPTION_LABEL);
  if (labelled) {
    const letterIdx = (labelled[1] ?? labelled[2]).toUpperCase().charCodeAt(0) - 65;
    if (findOptionByText(options, labelled[3].trim()) === letterIdx) return letterIdx;
  }
  return null;
}

// Models often label options themselves ("A) Paris", "b. Rome"), which the UI
// then shows next to its own A-D badge. Strip the labels only when every
// option has one, in order, so real text like "A. Lincoln" alone is kept.
function stripOptionLabels(options: string[]): string[] {
  const labelled = options.map((o, i) => {
    const m = o.match(OPTION_LABEL);
    return m && (m[1] ?? m[2]).toUpperCase().charCodeAt(0) - 65 === i ? m[3].trim() : null;
  });
  return labelled.every((o) => o !== null) ? (labelled as string[]) : options;
}

// The prompt's example uses correctAnswer 0 and small models copy it, so the
// right answer is nearly always A. Shuffle (Fisher-Yates) and move the index
// along with its option. "All/None of the above" only makes sense where the
// model put it, and "Both A and B" points at positions, so those questions
// keep their order. Letters are matched in capitals to skip ordinary "a or b".
// "All of these" and "All the above" are the same thing in other words, but only
// as the whole option: "None of these rivers flow north" is ordinary text.
const POSITION_DEPENDENT = [
  /\bof the above\b/i,
  /^(?:all|both|none|neither|any)(?: of)? (?:the above|these|them|the (?:other )?(?:options|answers|choices))[.!]?$/i,
  /\b[A-D](?:\s*,\s*[A-D])*,?\s*(?:and|or|nor|&)\s*[A-D]\b/,
];

// Explanations can point at positions too: after a shuffle, "Option B is
// correct because..." would name a different option than the highlighted one.
// The letter can also come first, as in "B is correct" or "(C) is the answer".
const EXPLANATION_NAMES_OPTION = [
  /\b(?:[Oo]ption|[Aa]nswer|[Cc]hoice)s?\s*(?:is\s*)?:?\s*(?:\([A-D]\)|[A-D]\b)/,
  /(?:\([A-D]\)|\b[A-D])\s+(?:is|are|was|were)\s+(?:the\s+)?(?:only\s+)?(?:correct|incorrect|right|wrong|true|false|answer)\b/,
  // By number or place: "Option 3 is correct", "the third option". "Answer" is
  // left out of the numbered form, since "the answer is 4" is usually a value.
  /\b(?:option|choice)s?\s*(?:is\s*)?[:#]?\s*\(?[1-4]\b(?![.,]\d)/i,
  /\b(?:first|second|third|fourth|last)\s+(?:option|choice|answer)\b/i,
];

export function shuffleOptions(
  options: string[],
  correctAnswer: number,
  explanation = '',
): { options: string[]; correctAnswer: number } {
  if (options.some((o) => POSITION_DEPENDENT.some((re) => re.test(o)))) return { options, correctAnswer };
  if (EXPLANATION_NAMES_OPTION.some((re) => re.test(explanation))) return { options, correctAnswer };
  const order = options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { options: order.map((i) => options[i]), correctAnswer: order.indexOf(correctAnswer) };
}

// Models sometimes key the options by letter instead of using an array:
// {"A": "Paris", "B": "Rome", ...}. Accept that only when the keys are
// exactly A-D (any case), and read them in A-D order. The same letters can also
// arrive inside a list, as [{"A": "Paris"}, {"B": "Rome"}, ...] or all in one
// object, [{"A": "Paris", "B": "Rome", ...}]; merge those first.
function readOptions(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) {
    const isObjectList = raw.every((o) => o && typeof o === 'object' && !Array.isArray(o));
    const entries = isObjectList ? raw.flatMap((o) => Object.entries(o as object)) : [];
    // A repeated letter would silently overwrite an option, so need exactly 4.
    return (entries.length === 4 && readOptions(Object.fromEntries(entries))) || raw;
  }
  if (!raw || typeof raw !== 'object') return null;
  const byLetter = new Map(Object.entries(raw).map(([k, v]) => [k.trim().toUpperCase(), v]));
  if (byLetter.size !== 4 || !['A', 'B', 'C', 'D'].every((l) => byLetter.has(l))) return null;
  return ['A', 'B', 'C', 'D'].map((l) => byLetter.get(l));
}

// Some models wrap each option in an object, e.g. {"text": "Paris"} or
// {"option": "Paris"}. Read the text out of those; anything else becomes ''
// so the question is dropped rather than showing "[object Object]".
function readOptionText(o: unknown): string {
  if (typeof o === 'string' || typeof o === 'number') return String(o).trim();
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    const { text, option, value, label } = o as Record<string, unknown>;
    const inner = [text, option, value, label].find((v) => typeof v === 'string' || typeof v === 'number');
    if (inner !== undefined) return String(inner).trim();
  }
  return '';
}

// Models that wrap options in objects may flag the right one there instead of
// giving a separate answer: {"text": "Paris", "isCorrect": true}. Returns its
// index, or undefined unless exactly one option is flagged.
const CORRECT_FLAGS = ['isCorrect', 'is_correct', 'correct'];

function findFlaggedOption(rawOptions: unknown[]): number | undefined {
  const flagged = rawOptions.flatMap((o, i) => {
    if (!o || typeof o !== 'object') return [];
    const option = o as Record<string, unknown>;
    return CORRECT_FLAGS.some((key) => option[key] === true || option[key] === 'true') ? [i] : [];
  });
  return flagged.length === 1 ? flagged[0] : undefined;
}

// Small models don't always reuse the exact field names from the prompt's
// example: "choices" for options, "answer" or "correct_answer" for
// correctAnswer, and so on. Take the first alias the question actually has.
const FIELD_ALIASES = {
  question: ['question', 'questionText', 'prompt', 'text'],
  options: ['options', 'choices', 'answers'],
  correctAnswer: [
    'correctAnswer', 'correct_answer', 'correctIndex', 'answer', 'correct',
    'correctAnswerIndex', 'correct_answer_index', 'correct_index', 'answerIndex', 'answer_index',
    'correctOption', 'correct_option',
  ],
  explanation: ['explanation', 'reason', 'rationale'],
} as const;

function pickField(q: Record<string, unknown>, field: keyof typeof FIELD_ALIASES): unknown {
  for (const key of FIELD_ALIASES[field]) {
    if (q[key] !== undefined && q[key] !== null) return q[key];
  }
  return undefined;
}

// Some replies have no option list at all and put each option straight on the
// question: {"question": "...", "A": "Paris", "B": "Rome", ...}, or the same
// with "optionA" / "option_a". Gather those so all four letters must be there,
// once each, for them to count.
const OPTION_FIELD = /^(?:(?:option|choice)[\s_-]?)?([A-D])$/i;

function readQuestionOptions(q: Record<string, unknown>): unknown[] | null {
  const list = pickField(q, 'options');
  if (list !== undefined) return readOptions(list);
  const lettered = Object.entries(q).flatMap(([key, value]) => {
    const letter = key.trim().match(OPTION_FIELD)?.[1];
    return letter ? [[letter.toUpperCase(), value] as const] : [];
  });
  return lettered.length === 4 ? readOptions(Object.fromEntries(lettered)) : null;
}

// Models often number their questions ("1. What is...", "Q3: Which...",
// "Question 2) Who..."), which duplicates the UI's own "3 / 10" counter and
// stops the duplicate check from spotting the same question under a new number.
function stripQuestionNumber(text: string): string {
  // Require whitespace after the delimiter so "3.14 is roughly..." is kept.
  const stripped = text.replace(/^\s*(?:question\s*|q)\d{1,2}\s*[).:-]\s+/i, '').trim();
  if (stripped && stripped !== text.trim()) return stripped;
  // Without a "Q" in front, "12 - 5 = ?" is subtraction and "3 : 4 equals..."
  // a ratio, so a dash only counts as numbering before a capitalized word, and
  // a colon only when it directly follows the number.
  return text.replace(/^\s*\d{1,2}(?:\s*[).]\s+|:\s+|\s*-\s+(?=[A-Z][a-z]))/, '').trim() || text.trim();
}

// A plain number used as the answer (2, "2" or [2]), or null for any other form.
function readAnswerNumber(raw: unknown): number | null {
  const value = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  return typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : null;
}

// Some replies count the options from 1 despite the prompt. Read as 0-based,
// a 4 is dropped and 1-3 silently mark the wrong option as correct. One question
// can't tell the two apart, but a whole quiz can: a 4 somewhere and never a 0.
// Numbers that match an option's text are values, not positions, so they
// don't count, and neither does a quiz too short to show a pattern.
const MIN_ANSWERS_TO_DETECT_BASE = 3;

function usesOneBasedAnswers(rawQuestions: unknown[]): boolean {
  const positions: number[] = [];
  for (const raw of rawQuestions) {
    if (!raw || typeof raw !== 'object') continue;
    const q = raw as Record<string, unknown>;
    const answer = readAnswerNumber(pickField(q, 'correctAnswer'));
    if (answer === null) continue;
    const options = readQuestionOptions(q);
    if (!options || options.length !== 4) continue;
    if (stripOptionLabels(options.map(readOptionText)).includes(String(answer))) continue;
    positions.push(answer);
  }
  return (
    positions.length >= MIN_ANSWERS_TO_DETECT_BASE &&
    positions.includes(4) &&
    positions.every((n) => n >= 1 && n <= 4)
  );
}

// Small models sometimes copy the prompt's example into the quiz verbatim. A
// question whose options are literally "Option A" to "Option D" can't be
// answered, and the example's explanation says nothing about the real question.
const PLACEHOLDER_QUESTION = /^question text here\W*$/i;
const PLACEHOLDER_EXPLANATION = /^brief explanation why this is correct\W*$/i;

function hasPlaceholderOptions(options: string[]): boolean {
  return options.every((o, i) => o.toLowerCase() === `option ${'abcd'[i]}`);
}

function normalizeQuestion(raw: unknown, oneBased = false): Omit<Question, 'id'> | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const rawQuestion = pickField(q, 'question');
  if (typeof rawQuestion !== 'string' || !rawQuestion.trim()) return null;
  const questionText = stripQuestionNumber(rawQuestion);
  if (PLACEHOLDER_QUESTION.test(questionText)) return null;
  const rawOptions = readQuestionOptions(q);
  if (!rawOptions || rawOptions.length !== 4) return null;
  const options = stripOptionLabels(rawOptions.map(readOptionText));
  if (options.some((o) => !o) || hasPlaceholderOptions(options)) return null;
  // Repeated options (e.g. "Paris" twice) make the question ambiguous: picking
  // the "other" copy of the right answer would be marked wrong.
  if (new Set(options.map(repeatedOptionKey)).size !== options.length) return null;
  const rawAnswer = pickField(q, 'correctAnswer');
  const position = oneBased ? readAnswerNumber(rawAnswer) : null;
  const correctAnswer =
    position !== null && !options.includes(String(position))
      ? resolveCorrectAnswer(position - 1, options)
      : resolveCorrectAnswer(rawAnswer ?? findFlaggedOption(rawOptions), options);
  if (correctAnswer === null) return null;
  const rawExplanation = pickField(q, 'explanation');
  const explanationText = typeof rawExplanation === 'string' ? rawExplanation.trim() : '';
  // Left empty, the quiz shows only the correct answer.
  const explanation = PLACEHOLDER_EXPLANATION.test(explanationText) ? '' : explanationText;
  return {
    question: questionText.trim(),
    ...shuffleOptions(options, correctAnswer, explanation),
    explanation,
  };
}

// Parses the reply as-is, else the outermost {...} or [...] in it (to skip
// code fences or chatter around the JSON). A bare array of questions has to
// be tried as an array: its first-to-last brace span is "{...},{...}".
function extractJson(text: string): unknown {
  const candidates = [text, text.match(/\{[\s\S]*\}/)?.[0], text.match(/\[[\s\S]*\]/)?.[0]];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch { /* try the repaired candidate */ }
    try {
      return JSON.parse(removeTrailingCommas(candidate));
    } catch { /* try the next candidate */ }
  }
  const salvaged = closeTruncatedJson(text);
  if (salvaged) {
    try {
      return JSON.parse(removeTrailingCommas(salvaged));
    } catch { /* nothing usable */ }
  }
  return null;
}

// When the model hits its token limit the reply stops mid-question, and the
// whole quiz used to be thrown away. Cut the text back to the last array
// element that was fully closed and append the brackets still open, so the
// questions that did finish are kept. Returns null if nothing was truncated.
function closeTruncatedJson(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inString = false;
  let cut = -1;
  let openAtCut: string[] = [];
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      stack.pop();
      if (stack.length === 0) return null; // the JSON closed normally
      if (ch === '}' && stack[stack.length - 1] === '[') {
        cut = i + 1;
        openAtCut = [...stack];
      }
    }
  }
  if (cut < 0) return null;
  const closers = openAtCut.reverse().map((b) => (b === '{' ? '}' : ']')).join('');
  return text.slice(start, cut) + closers;
}

// Small models often leave a trailing comma after the last option or
// question (`"D",]` / `},]`), which JSON.parse rejects outright. Commas
// inside string values are skipped so text like "a, ]" is left untouched.
function removeTrailingCommas(json: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (inString) {
      out += ch;
      if (ch === '\\') out += json[++i] ?? '';
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    if (ch === ',') {
      const rest = json.slice(i + 1).match(/^\s*([}\]])/);
      if (rest) continue;
    }
    out += ch;
  }
  return out;
}

// Models don't always call the list "questions": {"quiz": [...]},
// {"items": [...]}, or one level deeper as {"quiz": {"questions": [...]}}.
const QUESTION_LIST_KEYS = ['questions', 'quiz', 'items', 'data'];

// The list can also be an object with numbered keys: {"1": {...}, "2": {...}} or
// {"question1": {...}, "question2": {...}}, in place of the array or of the
// whole reply. Other keys (such as "topic") are ignored.
const NUMBERED_KEY = /^(?:(?:question|q)[\s_-]?)?\d{1,2}$/i;

function readNumberedQuestions(obj: Record<string, unknown>): unknown[] | null {
  const questions = Object.entries(obj)
    .filter(([key, value]) => NUMBERED_KEY.test(key.trim()) && value && typeof value === 'object' && !Array.isArray(value))
    .map(([, value]) => value);
  return questions.length > 0 ? questions : null;
}

function findQuestionList(obj: Record<string, unknown>, depth = 0): unknown[] | null {
  for (const key of QUESTION_LIST_KEYS) {
    const value = obj[key];
    if (Array.isArray(value)) return value;
    if (depth < 2 && value && typeof value === 'object') {
      const nested = findQuestionList(value as Record<string, unknown>, depth + 1);
      if (nested) return nested;
    }
  }
  return readNumberedQuestions(obj);
}

/**
 * Extracts and validates a quiz from raw model output. Malformed questions
 * (wrong option count, out-of-range answer index, missing text) are dropped
 * so they can't break the quiz UI. Returns null if nothing usable remains.
 */
export function parseQuizResponse(text: string): Quiz | null {
  const data = extractJson(text.trim());
  if (!data || typeof data !== 'object') return null;
  // Small models sometimes skip the wrapper object and return the questions
  // array on its own.
  const obj = (Array.isArray(data) ? { questions: data } : data) as Record<string, unknown>;
  // Some replies are just one question object with no list around it; a short
  // quiz beats failing the whole generation.
  const rawQuestions = findQuestionList(obj) ?? (normalizeQuestion(obj) ? [obj] : null);
  if (!rawQuestions) return null;
  const oneBased = usesOneBasedAnswers(rawQuestions);
  // Small models often loop and emit the same question more than once.
  const seen = new Set<string>();
  const questions: Question[] = rawQuestions
    .map((q) => normalizeQuestion(q, oneBased))
    .filter((q): q is Omit<Question, 'id'> => q !== null)
    .filter((q) => {
      // Ignore case, spacing and trailing punctuation, so "Capital of
      // France?" and "capital of France" count as the same question.
      const key = q.question.toLowerCase().replace(/\s+/g, ' ').replace(/[\s?.!:]+$/, '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((q, i) => ({ id: i + 1, ...q }));
  if (questions.length === 0) return null;
  return {
    topic: typeof obj.topic === 'string' ? obj.topic : '',
    questions,
  };
}
