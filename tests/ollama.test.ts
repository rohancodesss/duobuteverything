import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuizResponse, shuffleOptions } from '../src/lib/ollama.ts';

const CITIES = ['Paris', 'Rome', 'Berlin', 'Madrid'];

function makeQuestion(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    question: 'What is the capital of Germany?',
    options: CITIES,
    correctAnswer: 2,
    explanation: 'Berlin has been the capital since 1990.',
    ...overrides,
  };
}

function parse(questions: unknown) {
  return parseQuizResponse(JSON.stringify({ topic: 'Capitals', questions }));
}

// Options are shuffled on the way in, so compare the answer's text, not its index.
function answerText(questions: unknown): string | undefined {
  const q = parse(questions)?.questions[0];
  return q?.options[q.correctAnswer];
}

test('parses a well-formed quiz', () => {
  const quiz = parse([makeQuestion()]);
  assert.equal(quiz?.topic, 'Capitals');
  assert.equal(quiz?.questions.length, 1);
  assert.deepEqual([...quiz!.questions[0].options].sort(), [...CITIES].sort());
  assert.equal(answerText([makeQuestion()]), 'Berlin');
});

test('returns null when nothing usable is in the reply', () => {
  for (const text of ['', 'Sorry, I cannot do that.', 'null', '{}', '{"questions": []}']) {
    assert.equal(parseQuizResponse(text), null, JSON.stringify(text));
  }
});

test('reads the correct answer in every format models use', () => {
  for (const correctAnswer of [2, '2', 'C', 'c)', '(C)', 'Option C', 'Answer: c', 'berlin', 'C) Berlin', [2], ['C']]) {
    assert.equal(answerText([makeQuestion({ correctAnswer })]), 'Berlin', JSON.stringify(correctAnswer));
  }
});

test('finds the answer under the other field names models use', () => {
  const fields = {
    correct_answer: 'Berlin', answer: 'C', correctAnswerIndex: 2, correct_answer_index: 2, correct_index: 2,
    answerIndex: 2, answer_index: '2', correctOption: 'C', correct_option: 'Berlin',
  };
  for (const [field, value] of Object.entries(fields)) {
    assert.equal(answerText([makeQuestion({ correctAnswer: undefined, [field]: value })]), 'Berlin', field);
  }
});

test('reads an answer with a lead-in before the option text', () => {
  for (const correctAnswer of ['Answer: Berlin', 'The correct answer is Berlin', 'The answer is C', 'Option C: Berlin', 'Answer: (C) Berlin']) {
    assert.equal(answerText([makeQuestion({ correctAnswer })]), 'Berlin', correctAnswer);
  }
  // Still ambiguous or contradictory, so still dropped.
  assert.equal(parse([makeQuestion({ correctAnswer: 'Option B: Berlin' })]), null);
  assert.equal(parse([makeQuestion({ options: [2, 4, 6, 8], correctAnswer: 'Option 2' })]), null);
});

test('matches an answer to its option despite stray quotes or a full stop', () => {
  for (const correctAnswer of ['Berlin.', '"Berlin"', "'berlin'.", 'The answer is Berlin.', 'C) Berlin.']) {
    assert.equal(answerText([makeQuestion({ correctAnswer })]), 'Berlin', correctAnswer);
  }
  assert.equal(answerText([makeQuestion({ options: CITIES.map((c) => `${c}.`), correctAnswer: 'Berlin' })]), 'Berlin.');
  // The options are letters here, so "B." names the last one, not the second.
  assert.equal(answerText([makeQuestion({ options: ['C', 'G', 'E', 'B'], correctAnswer: 'B.' })]), 'B');
  // Two options fit, or the number could be a position: still dropped.
  assert.equal(parse([makeQuestion({ options: ['"x"', "'x'", 'y', 'z'], correctAnswer: 'x' })]), null);
  assert.equal(parse([makeQuestion({ options: [2, 4, 6, 8], correctAnswer: '2.' })]), null);
  assert.equal(parse([makeQuestion({ correctAnswer: 'B) Berlin.' })]), null);
});

test('reads a numeric answer as the option value when it is not an index', () => {
  assert.equal(answerText([makeQuestion({ options: [2, 4, 6, 8], correctAnswer: 8 })]), '8');
});

// The text of each question's correct answer, for quizzes given as answer values.
function answerTexts(answers: unknown[], options: unknown = CITIES) {
  const quiz = parse(answers.map((correctAnswer, i) => makeQuestion({ question: `Which city is number ${i}?`, options, correctAnswer })));
  return quiz?.questions.map((q) => q.options[q.correctAnswer]);
}

test('reads a quiz that counts its options from 1', () => {
  assert.deepEqual(answerTexts([1, 4, 2, 3]), ['Paris', 'Madrid', 'Rome', 'Berlin']);
  assert.deepEqual(answerTexts(['1', [4], 2, 'C']), ['Paris', 'Madrid', 'Rome', 'Berlin']);
});

test('keeps reading answers from 0 unless the whole quiz counts from 1', () => {
  // A 0 or a 5 rules it out, and so does having no 4; stray numbers are dropped.
  assert.deepEqual(answerTexts([0, 1, 4, 2]), ['Paris', 'Rome', 'Berlin']);
  assert.deepEqual(answerTexts([1, 4, 5, 2]), ['Rome', 'Berlin']);
  assert.deepEqual(answerTexts([1, 2, 3]), ['Rome', 'Berlin', 'Madrid']);
  // Here 4 is the answer's value, not a position.
  assert.deepEqual(answerTexts([4, 4, 4], [2, 4, 6, 8]), ['4', '4', '4']);
});

test('drops questions whose answer is missing, out of range or contradictory', () => {
  for (const correctAnswer of [undefined, null, -1, 4, 1.5, 'E', 'B) Berlin', [0, 2]]) {
    assert.equal(parse([makeQuestion({ correctAnswer })]), null, JSON.stringify(correctAnswer));
  }
});

test('drops questions with the wrong number of options, or repeated or blank ones', () => {
  for (const options of [
    ['Paris', 'Rome', 'Berlin'],
    ['Paris', 'paris', 'Berlin', 'Rome'],
    ['A cat', 'a cat', 'A dog', 'A cow'],
    ['Paris', ' ', 'Berlin', 'Rome'],
  ]) {
    assert.equal(parse([makeQuestion({ options })]), null, JSON.stringify(options));
  }
});

test('keeps options that differ only by the case of a single letter', () => {
  const options = ['git branch -d', 'git branch -D', 'git branch -m', 'git rm'];
  for (const correctAnswer of [1, 'B', 'git branch -D', '"git branch -D".', 'B) git branch -D']) {
    assert.equal(answerText([makeQuestion({ options, correctAnswer })]), 'git branch -D', String(correctAnswer));
  }
  // Neither option is written this way, so which one is meant is a guess.
  assert.equal(parse([makeQuestion({ options, correctAnswer: 'GIT BRANCH -d' })]), null);
});

test("drops placeholder text copied from the prompt's example", () => {
  const placeholders = ['Option A', 'Option B', 'Option C', 'Option D'];
  const quiz = parse([
    makeQuestion({ question: 'Question text here?' }),
    makeQuestion({ question: 'Which river is longest?', options: placeholders }),
    makeQuestion({ question: 'Which is labelled twice?', options: placeholders.map((o, i) => `${'ABCD'[i]}) ${o}`) }),
    makeQuestion({ explanation: 'Brief explanation why this is correct.' }),
  ]);
  assert.deepEqual(quiz?.questions.map((q) => q.question), ['What is the capital of Germany?']);
  assert.equal(quiz?.questions[0].explanation, '');
});

test('accepts labelled, letter-keyed and object-wrapped options', () => {
  const variants = [
    ['A) Paris', 'B) Rome', 'C) Berlin', 'D) Madrid'],
    { a: 'Paris', b: 'Rome', c: 'Berlin', d: 'Madrid' },
    CITIES.map((text) => ({ text })),
    CITIES.map((text, i) => ({ ['ABCD'[i]]: text })),
    [{ A: 'Paris', B: 'Rome', C: 'Berlin', D: 'Madrid' }],
  ];
  for (const options of variants) {
    assert.equal(answerText([makeQuestion({ options })]), 'Berlin', JSON.stringify(options));
  }
});

test('drops letter-keyed option lists with a repeated or unknown letter', () => {
  for (const letters of ['AABC', 'ABCE']) {
    const options = CITIES.map((text, i) => ({ [letters[i]]: text }));
    assert.equal(parse([makeQuestion({ options })]), null, letters);
  }
});

test('reads options written as fields of the question itself', () => {
  const fields = (keys: string[]) =>
    makeQuestion({ options: undefined, correctAnswer: 'C', ...Object.fromEntries(keys.map((key, i) => [key, CITIES[i]])) });
  for (const keys of [['A', 'B', 'C', 'D'], ['a', 'b', 'c', 'd'], ['optionA', 'optionB', 'optionC', 'optionD'], ['choice_a', 'choice_b', 'choice_c', 'choice_d']]) {
    assert.equal(answerText([fields(keys)]), 'Berlin', keys.join());
  }
  // A missing or repeated letter leaves the options in doubt.
  for (const keys of [['A', 'B', 'C'], ['A', 'B', 'C', 'c'], ['A', 'B', 'C', 'E']]) {
    assert.equal(parse([fields(keys)]), null, keys.join());
  }
});

test('reads the answer from a flag on the option itself', () => {
  const flag = (key: string, value: unknown, ...correct: string[]) =>
    CITIES.map((text) => ({ text, [key]: correct.includes(text) ? value : false }));
  for (const options of [flag('isCorrect', true, 'Berlin'), flag('is_correct', 'true', 'Berlin'), flag('correct', true, 'Berlin')]) {
    assert.equal(answerText([makeQuestion({ options, correctAnswer: undefined })]), 'Berlin', JSON.stringify(options));
  }
  // No flag, or several, doesn't say which option is right.
  for (const options of [flag('isCorrect', true), flag('isCorrect', true, 'Berlin', 'Rome')]) {
    assert.equal(parse([makeQuestion({ options, correctAnswer: undefined })]), null, JSON.stringify(options));
  }
});

test('removes duplicate questions and renumbers the rest', () => {
  const quiz = parse([
    makeQuestion(),
    makeQuestion({ question: '2. what is the capital of  germany' }),
    makeQuestion({ question: 'Which city hosts the Bundestag?' }),
  ]);
  assert.deepEqual(quiz?.questions.map((q) => q.id), [1, 2]);
  assert.equal(quiz?.questions[1].question, 'Which city hosts the Bundestag?');
});

test('strips question numbering in every style models use', () => {
  for (const prefix of ['1. ', '2) ', '3: ', '4 - ', '5- ', 'Q6: ', 'q7 - ', 'Question 8) ']) {
    const quiz = parse([makeQuestion({ question: `${prefix}What is the capital of Germany?` })]);
    assert.equal(quiz?.questions[0].question, 'What is the capital of Germany?', prefix);
  }
});

test('keeps leading numbers that belong to the question', () => {
  const questions = ['12 - 5 = ?', '9 - 5 = ?', '10 - x = 4. What is x?', '3 : 4 is the same ratio as?', '3.14 is roughly which constant?'];
  const quiz = parse(questions.map((question) => makeQuestion({ question })));
  assert.deepEqual(quiz?.questions.map((q) => q.question), questions);
  assert.equal(parse([makeQuestion({ question: '1. 12 - 5 = ?' })])?.questions[0].question, '12 - 5 = ?');
});

test('finds the quiz inside code fences, bare arrays and other wrappers', () => {
  const q = makeQuestion();
  const replies = [
    '```json\n' + JSON.stringify({ questions: [q] }) + '\n```',
    JSON.stringify([q]),
    JSON.stringify({ quiz: { questions: [q] } }),
    JSON.stringify(q),
  ];
  for (const reply of replies) {
    assert.equal(parseQuizResponse(reply)?.questions.length, 1, reply);
  }
});

test('reads questions keyed by number instead of listed', () => {
  const first = makeQuestion();
  const second = makeQuestion({ question: 'Second?' });
  const replies = [
    { topic: 'Capitals', questions: { 1: first, 2: second } },
    { topic: 'Capitals', question1: first, question2: second },
    { quiz: { questions: { Q1: first, Q2: second } } },
    { quiz: { question_1: first, question_2: second } },
  ];
  for (const reply of replies) {
    const quiz = parseQuizResponse(JSON.stringify(reply));
    assert.deepEqual(quiz?.questions.map((q) => q.question), [first.question, 'Second?'], JSON.stringify(reply));
  }
  // Numbered entries that aren't questions still leave nothing to show.
  assert.equal(parseQuizResponse('{"questions": {"1": {"note": "none"}, "2": "Paris"}}'), null);
});

test('repairs trailing commas without touching commas inside text', () => {
  const question = 'Which list is valid: [a, ]?';
  const reply = `{"questions": [${JSON.stringify(makeQuestion({ question })).replace('"]', '",]')},]}`;
  assert.equal(parseQuizResponse(reply)?.questions[0].question, question);
});

test('keeps the finished questions of a reply cut off mid-question', () => {
  const full = JSON.stringify({
    questions: [makeQuestion(), makeQuestion({ question: 'Second?' }), makeQuestion({ question: 'Third?' })],
  });
  const cut = full.slice(0, full.indexOf('Third?') + 3);
  assert.deepEqual(parseQuizResponse(cut)?.questions.map((q) => q.question), [
    'What is the capital of Germany?',
    'Second?',
  ]);
});

test('shuffling moves the correct index along with its option', () => {
  for (let i = 0; i < 50; i++) {
    const { options, correctAnswer } = shuffleOptions(CITIES, 2);
    assert.equal(options[correctAnswer], 'Berlin');
  }
});

test('options that refer to other options are never reordered', () => {
  for (const last of ['All of the above', 'All the above', 'None of these', 'All of them.', 'None of the other options', 'Both A and B']) {
    const options = ['Paris', 'Rome', 'Berlin', last];
    for (let i = 0; i < 50; i++) {
      assert.deepEqual(shuffleOptions(options, 3), { options, correctAnswer: 3 });
    }
  }
});

test('still shuffles options that merely start like "None of these"', () => {
  const options = ['None of these rivers flow north', 'Rome', 'Berlin', 'Madrid'];
  const firsts = new Set(Array.from({ length: 200 }, () => shuffleOptions(options, 2).options[0]));
  assert.ok(firsts.size > 1);
});

test('keeps the order when the explanation names an option by letter', () => {
  for (const explanation of ['Option C is correct.', 'The answer is C.', 'Answer: (C)', 'The correct choice is C because...', 'C is correct because...', '(C) is the right answer.', 'A, B and D are wrong.']) {
    for (let i = 0; i < 50; i++) {
      assert.deepEqual(shuffleOptions(CITIES, 2, explanation), { options: CITIES, correctAnswer: 2 }, explanation);
    }
  }
});

test('keeps the order when the explanation names an option by number or place', () => {
  for (const explanation of ['Option 3 is correct.', 'The correct choice is 3.', 'Options 1 and 2 are cities elsewhere.', 'The third option is the capital.', 'The last answer is in Spain.']) {
    for (let i = 0; i < 50; i++) {
      assert.deepEqual(shuffleOptions(CITIES, 2, explanation), { options: CITIES, correctAnswer: 2 }, explanation);
    }
  }
});

test('still shuffles when the explanation only mentions ordinary words', () => {
  for (const explanation of ['The answer is 4.', 'Berlin was the third city to host it.', 'The option 1990 offered was reunification.','The answer is a city in Germany.', 'Another option became the capital.', 'Vitamin C is unrelated.', 'Berlin is correct.']) {
    const firsts = new Set(Array.from({ length: 200 }, () => shuffleOptions(CITIES, 2, explanation).options[0]));
    assert.ok(firsts.size > 1, explanation);
  }
});
