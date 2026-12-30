import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVEL_UP_XP,
  MAX_HEARTS,
  TIMER_DURATION_SECONDS,
  XP_PER_QUESTION,
  hasJustLeveledUp,
  useGameStore,
} from '../src/store/gameStore.ts';

const store = () => useGameStore.getState();

const QUESTIONS = Array.from({ length: MAX_HEARTS + 1 }, (_, i) => ({
  id: i + 1,
  question: `Question ${i + 1}?`,
  options: ['Right', 'Wrong', 'Nope', 'No'],
  correctAnswer: 0,
  explanation: '',
}));

function loseAllHearts() {
  for (let i = 0; i < MAX_HEARTS; i++) {
    store().answerQuestion(1);
    if (i < MAX_HEARTS - 1) store().nextQuestion();
  }
}

beforeEach(() => {
  useGameStore.setState(useGameStore.getInitialState(), true);
});

test('refilling mid-quiz returns to the answered question and keeps the score', () => {
  store().setQuestions(QUESTIONS);
  store().setView('quiz');
  loseAllHearts();
  assert.equal(store().view, 'refill');
  assert.equal(store().hearts, 0);

  store().refillHearts();
  assert.equal(store().view, 'quiz');
  assert.equal(store().hearts, MAX_HEARTS);
  assert.equal(store().currentQuestionIndex, MAX_HEARTS - 1);
  assert.equal(store().quizResult, 'incorrect');

  // The question that cost the last heart can't be answered a second time.
  store().answerQuestion(0);
  assert.equal(store().correctCount, 0);

  store().nextQuestion();
  store().answerQuestion(0);
  store().nextQuestion();
  assert.equal(store().view, 'results');
  assert.equal(store().correctCount, 1);
  assert.equal(store().missedQuestions.length, MAX_HEARTS);
});

test('losing the last heart on the last question still leads to the results', () => {
  store().setQuestions(QUESTIONS.slice(0, MAX_HEARTS));
  loseAllHearts();
  store().refillHearts();
  store().nextQuestion();
  assert.equal(store().view, 'results');
});

test('refilling without a quiz in progress goes to the dashboard', () => {
  useGameStore.setState({ hearts: 0, view: 'refill' });
  store().refillHearts();
  assert.equal(store().view, 'dashboard');
  assert.equal(store().hearts, MAX_HEARTS);
});

// Same local-calendar format the store uses for lastActiveDate.
function localDate(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('a correct answer earns XP; a wrong one costs a heart and no XP', () => {
  store().setQuestions(QUESTIONS);
  store().answerQuestion(0);
  assert.equal(store().xp, XP_PER_QUESTION);
  assert.equal(store().quizXpEarned, XP_PER_QUESTION);
  assert.equal(store().hearts, MAX_HEARTS);

  store().nextQuestion();
  store().answerQuestion(2);
  assert.equal(store().xp, XP_PER_QUESTION);
  assert.equal(store().hearts, MAX_HEARTS - 1);
  assert.deepEqual(store().missedQuestions, [{ index: 1, selected: 2 }]);
});

test('a double-click on Next does not skip an unanswered question', () => {
  store().setQuestions(QUESTIONS);
  store().setView('quiz');
  store().answerQuestion(0);
  store().nextQuestion();
  store().nextQuestion();
  assert.equal(store().currentQuestionIndex, 1);

  // A late click after quitting must not open an empty results screen either.
  store().resetQuiz();
  store().nextQuestion();
  assert.equal(store().view, 'dashboard');
});

test('timed mode adds the fast-answer bonus only for quick answers', () => {
  useGameStore.setState({ isTimed: true });
  store().setQuestions(QUESTIONS);
  store().answerQuestion(0);
  const fastGain = store().lastXpGain;
  assert.ok(fastGain > XP_PER_QUESTION);

  store().nextQuestion();
  store().setTimeLeft(TIMER_DURATION_SECONDS - 25);
  store().answerQuestion(0);
  assert.equal(store().lastXpGain, XP_PER_QUESTION);
  assert.equal(store().quizXpEarned, fastGain + XP_PER_QUESTION);
});

test('running out of time records a miss with no answer and costs a heart', () => {
  useGameStore.setState({ isTimed: true });
  store().setQuestions(QUESTIONS);
  store().setTimeLeft(0);
  store().answerQuestion(-1);
  assert.equal(store().quizResult, 'incorrect');
  assert.equal(store().hearts, MAX_HEARTS - 1);
  assert.deepEqual(store().missedQuestions, [{ index: 0, selected: null }]);
});

test('crossing a level boundary levels up', () => {
  useGameStore.setState({ xp: LEVEL_UP_XP - XP_PER_QUESTION, level: 1 });
  store().setQuestions(QUESTIONS);
  store().answerQuestion(0);
  assert.equal(store().level, 2);
  assert.equal(store().showConfetti, true);
});

test('the level-up message shows only for the answer that reached the level', () => {
  useGameStore.setState({ xp: LEVEL_UP_XP - XP_PER_QUESTION, level: 1 });
  store().setQuestions(QUESTIONS);
  assert.equal(hasJustLeveledUp(store()), false);
  store().answerQuestion(0);
  assert.equal(hasJustLeveledUp(store()), true);

  store().nextQuestion();
  store().answerQuestion(0);
  assert.equal(hasJustLeveledUp(store()), false);

  store().nextQuestion();
  store().answerQuestion(1);
  assert.equal(hasJustLeveledUp(store()), false);
});

test('the streak grows after yesterday, holds today and restarts after a gap', () => {
  const answerOne = () => {
    store().setQuestions(QUESTIONS);
    store().answerQuestion(0);
  };

  useGameStore.setState({ streak: 3, lastActiveDate: localDate(1) });
  answerOne();
  assert.equal(store().streak, 4);
  assert.equal(store().lastActiveDate, localDate(0));

  answerOne();
  assert.equal(store().streak, 4);

  useGameStore.setState({ streak: 7, lastActiveDate: localDate(3) });
  answerOne();
  assert.equal(store().streak, 1);
});

test('starting a quiz drops a streak that lapsed while the app stayed open', () => {
  for (const [daysAgo, expected] of [[0, 7], [1, 7], [2, 0]]) {
    useGameStore.setState({ streak: 7, lastActiveDate: localDate(daysAgo) });
    store().setQuestions(QUESTIONS);
    assert.equal(store().streak, expected, `${daysAgo} days ago`);
  }
});

function withSavedState(saved: unknown, fn: () => void) {
  const data = new Map<string, string>([['duo_game_state', JSON.stringify(saved)]]);
  const stub = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true, writable: true });
  try {
    fn();
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test('loading corrupt saved numbers falls back to safe defaults', () => {
  withSavedState({ xp: 'lots', streak: -2, hearts: 99, level: 42, lastActiveDate: 7 }, () => {
    store().loadState();
  });
  assert.equal(store().xp, 0);
  assert.equal(store().level, 1);
  assert.equal(store().streak, 0);
  assert.equal(store().hearts, MAX_HEARTS);
  assert.equal(store().lastActiveDate, '');
});

test('loading derives the level from XP and drops a streak that lapsed', () => {
  withSavedState({ xp: 2 * LEVEL_UP_XP + 5, level: 1, streak: 9, lastActiveDate: localDate(2), hearts: 3 }, () => {
    store().loadState();
  });
  assert.equal(store().level, 3);
  assert.equal(store().streak, 0);
  assert.equal(store().hearts, 3);
});

test('loading a save with no hearts left opens the refill screen', () => {
  withSavedState({ hearts: 0, streak: 2, lastActiveDate: localDate(0) }, () => {
    store().loadState();
  });
  assert.equal(store().view, 'refill');
  assert.equal(store().streak, 2);
});
