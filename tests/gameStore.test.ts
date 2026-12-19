import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_HEARTS, useGameStore } from '../src/store/gameStore.ts';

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
