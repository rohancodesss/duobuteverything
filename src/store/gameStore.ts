import { create } from 'zustand';
import type { Question, ViewState } from '../types';
// Streak days follow the user's local calendar. toISOString() would use UTC,
// so e.g. in UTC+5:30 a quiz before 5:30am would count toward the previous day.
function toLocalDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getToday(): string {
  return toLocalDateString(new Date());
}

function isYesterday(dateStr: string): boolean {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  return dateStr === toLocalDateString(y);
}

// A streak survives until a whole day passes without a correct answer.
function currentStreak(streak: number, lastActiveDate: string): number {
  const lapsed = lastActiveDate !== '' && lastActiveDate !== getToday() && !isYesterday(lastActiveDate);
  return lapsed ? 0 : streak;
}

const STORAGE_KEY = 'duo_game_state';

export interface MissedQuestion {
  index: number;
  selected: number | null;
}

interface GameStore {
  currentTopic: string;
  currentQuestionIndex: number;
  questions: Question[];
  hearts: number;
  xp: number;
  level: number;
  streak: number;
  lastActiveDate: string;
  view: ViewState;
  isGenerating: boolean;
  quizResult: 'idle' | 'correct' | 'incorrect';
  selectedAnswer: number | null;
  lastXpGain: number;
  correctCount: number;
  quizXpEarned: number;
  // Questions answered wrong (or timed out) this quiz, for review on the results
  // screen: the index into `questions` and the option picked (null if time ran out).
  missedQuestions: MissedQuestion[];
  showConfetti: boolean;
  isMuted: boolean;
  isTimed:boolean;
  timeLeft:number;

  setTimeLeft:(updater: number | ((prev: number) => number))=>void;
  setView: (view: ViewState) => void;
  setTopic: (topic: string) => void;
  setGenerating: (v: boolean) => void;
  setQuestions: (q: Question[]) => void;
  answerQuestion: (selectedIndex: number) => void;
  nextQuestion: () => void;
  resetQuiz: () => void;
  loadState: () => void;
  refillHearts: () => void;
  toggleMute:()=>void
  toggleTimer:()=>void
}

// Always pass the full store state (get()), not a partial update: keys missing
// from `state` would be dropped from storage and wipe saved progress.
function saveToStorage(state: GameStore) {
  try {
    const toSave: Record<string, unknown> = {};
    const keys: (keyof GameStore)[] = [
      'xp', 'level', 'streak', 'lastActiveDate', 'hearts', 'isMuted', 'isTimed'
    ];
    for (const k of keys) {
      toSave[k] = state[k];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  } catch { /* noop */ }
}

function loadFromStorage(): Partial<GameStore> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Corrupt or non-boolean values must not crash store creation at startup.
function loadBooleanPref(key: string): boolean {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'false') === true;
  } catch {
    return false;
  }
}

// setItem throws when storage is disabled or full; the toggle should still
// work for this session instead of the click silently doing nothing.
function saveBooleanPref(key: string, value: boolean) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* noop */ }
}

// Saved numbers may be hand-edited or corrupt (null, "5", NaN, -3); anything
// that isn't a whole number >= min falls back so the UI never shows NaN XP.
function readCount(value: unknown, fallback: number, min: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min ? value : fallback;
}

export const MAX_HEARTS = 5;
export const XP_PER_QUESTION = 10;
export const LEVEL_UP_XP = 100;
const FAST_ANSWER_XP_BONUS = 5;
const FAST_ANSWER_THRESHOLD_SECONDS = 10;
export const TIMER_DURATION_SECONDS = 30;

function levelForXp(xp: number): number {
  return Math.floor(xp / LEVEL_UP_XP) + 1;
}

// Whether the latest answer's XP crossed into a new level. Unlike showConfetti,
// which clears after a few seconds, this holds until the next answer.
export function hasJustLeveledUp({ xp, lastXpGain }: { xp: number; lastXpGain: number }): boolean {
  return levelForXp(xp) > levelForXp(xp - lastXpGain);
}

export const useGameStore = create<GameStore>((set, get) => ({
  currentTopic: '',
  currentQuestionIndex: 0,
  questions: [],
  hearts: MAX_HEARTS,
  xp: 0,
  level: 1,
  streak: 0,
  lastActiveDate: '',
  view: 'dashboard',
  isGenerating: false,
  quizResult: 'idle',
  selectedAnswer: null,
  lastXpGain: 0,
  correctCount: 0,
  quizXpEarned: 0,
  missedQuestions: [],
  showConfetti: false,
  isMuted: loadBooleanPref('isMuted'),
  isTimed: loadBooleanPref('isTimed'),
  timeLeft: TIMER_DURATION_SECONDS,

  setTimeLeft: (updater: number | ((prev: number) => number)) =>
  set((state) => ({
    timeLeft: typeof updater === 'function' ? updater(state.timeLeft) : updater,
  })),

  setView: (view) => set({ view }),

  setTopic: (topic) => set({ currentTopic: topic }),

  setGenerating: (v) => set({ isGenerating: v }),

  setQuestions: (questions) => set((state) => ({
    questions,
    currentQuestionIndex: 0,
    quizResult: 'idle',
    selectedAnswer: null,
    correctCount: 0,
    quizXpEarned: 0,
    missedQuestions: [],
    timeLeft: TIMER_DURATION_SECONDS,
    // Saved progress is only loaded at startup, so an app left open for days
    // would show a lapsed streak that drops to 1 on the first correct answer.
    streak: currentStreak(state.streak, state.lastActiveDate),
  })),

  answerQuestion: (selectedIndex) => {
    const state = get();
    const q = state.questions[state.currentQuestionIndex];
    let newHearts = state.hearts;
    if (!q) return;
    // A key press and the timer hitting zero can both land before React
    // re-renders with the answered state; only the first answer may count,
    // or one question costs two hearts.
    if (state.quizResult !== 'idle') return;
    if (state.isTimed && state.timeLeft <= 0) {
      const newHearts = Math.max(0, state.hearts - 1);
      const nextState: Partial<GameStore> = {
        quizResult: 'incorrect',
        selectedAnswer: null,
        lastXpGain: 0,
        hearts: newHearts,
        missedQuestions: [...state.missedQuestions, { index: state.currentQuestionIndex, selected: null }],
      };
      if (newHearts === 0) nextState.view = 'refill';
      set(nextState as GameStore);
      saveToStorage(get());
      return;
    }

    const correct = selectedIndex === q.correctAnswer;
    const today = getToday();

    let newStreak = state.streak;
    
    let newXp = state.xp;
    let newLevel = state.level;
    let newLastDate = state.lastActiveDate;

    if (correct) {
      if (state.isTimed && state.timeLeft >= TIMER_DURATION_SECONDS - FAST_ANSWER_THRESHOLD_SECONDS) {
        newXp += FAST_ANSWER_XP_BONUS;
      }
      newXp += XP_PER_QUESTION;
      if (levelForXp(newXp) > newLevel) {
        newLevel = levelForXp(newXp);
        set({ showConfetti: true });
        setTimeout(() => {
          const s = get();
          if (s.showConfetti) set({ showConfetti: false });
        }, 3000);
      }
      if (state.lastActiveDate === today || state.lastActiveDate === '') {
        newStreak = state.lastActiveDate === today ? state.streak : 1;
      } else if (isYesterday(state.lastActiveDate)) {
        newStreak = state.streak + 1;
      } else {
        newStreak = 1;
      }
      newLastDate = today;
    } else {
      newHearts = Math.max(0, newHearts - 1);
    }

    const nextState: Partial<GameStore> = {
      quizResult: correct ? 'correct' : 'incorrect',
      selectedAnswer: selectedIndex,
      lastXpGain: newXp - state.xp,
      correctCount: state.correctCount + (correct ? 1 : 0),
      quizXpEarned: state.quizXpEarned + (newXp - state.xp),
      missedQuestions: correct
        ? state.missedQuestions
        : [
            ...state.missedQuestions,
            // answerQuestion(-1) is the timeout path's "no answer"; record that as null.
            { index: state.currentQuestionIndex, selected: selectedIndex >= 0 ? selectedIndex : null },
          ],
      hearts: newHearts,
      xp: newXp,
      level: newLevel,
      streak: newStreak,
      lastActiveDate: newLastDate,
    };

    if (newHearts === 0) {
      nextState.view = 'refill';
    }

    set(nextState as GameStore);
    saveToStorage(get());
  },

  nextQuestion: () => {
    const state = get();
    // The Next button stays clickable while it fades out, so a double-click
    // would otherwise advance twice and skip a question unanswered.
    if (state.quizResult === 'idle') return;
    const nextIdx = state.currentQuestionIndex + 1;
    if (nextIdx >= state.questions.length) {
      // Keep questions/score around for the results screen; resetQuiz clears them.
      set({ view: 'results', quizResult: 'idle', selectedAnswer: null });
    } else {
      set({ currentQuestionIndex: nextIdx, quizResult: 'idle', selectedAnswer: null, timeLeft: TIMER_DURATION_SECONDS });
    }
  },

  resetQuiz: () => {
    set({
      currentTopic: '',
      questions: [],
      currentQuestionIndex: 0,
      view: 'dashboard',
      isGenerating: false,
      quizResult: 'idle',
      selectedAnswer: null,
      correctCount: 0,
      quizXpEarned: 0,
      missedQuestions: [],
      timeLeft:TIMER_DURATION_SECONDS
    });
  },

  loadState: () => {
    const saved = loadFromStorage();
    if (saved) {
      const lastActiveDate = typeof saved.lastActiveDate === 'string' ? saved.lastActiveDate : '';
      const streak = currentStreak(readCount(saved.streak, 0, 0), lastActiveDate);
      const hearts = Math.min(MAX_HEARTS, readCount(saved.hearts, MAX_HEARTS, 0));
      const xp = readCount(saved.xp, 0, 0);
      set({
        hearts,
        xp,
        // Level is always floor(xp / 100) + 1 in play, so derive it rather than
        // trust the saved value: a corrupt level fell back to 1 while xp stayed
        // high, and every correct answer then "levelled up" with confetti until
        // the level caught up again.
        level: levelForXp(xp),
        streak,
        lastActiveDate,
        // Closing the app on the refill screen saves 0 hearts; reopening it
        // shouldn't let a quiz start with none left.
        ...(hearts === 0 ? { view: 'refill' as const } : {}),
      });
    }
  },

  refillHearts: () => {
    // Losing the last heart mid-quiz used to throw the quiz away, though it can
    // take minutes to generate. Return to the question just answered, so its
    // feedback (which the refill screen covered) can be read before moving on.
    // After a restart there is no quiz to return to.
    set({ hearts: MAX_HEARTS, view: get().questions.length > 0 ? 'quiz' : 'dashboard' });
    saveToStorage(get());
  },

  toggleMute:()=>set((state)=>{
    const next = !state.isMuted;
    saveBooleanPref('isMuted',next);
    return {isMuted:next};
  }),

  toggleTimer:()=>set((state)=>{
    const next = !state.isTimed;
    saveBooleanPref('isTimed',next);
    return {isTimed:next};
  })
}));
