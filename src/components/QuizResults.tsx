import { motion } from 'framer-motion';
import { FiAward, FiArrowRight, FiRotateCcw, FiTarget } from 'react-icons/fi';
import { useGameStore } from '../store/gameStore';
import TopBar from './TopBar';
import { shuffleOptions } from '../lib/ollama';

const OPTION_LABELS = ['A', 'B', 'C', 'D'];

export default function QuizResults() {
  const topic = useGameStore((s) => s.currentTopic);
  const questions = useGameStore((s) => s.questions);
  const total = questions.length;
  const correctCount = useGameStore((s) => s.correctCount);
  const quizXpEarned = useGameStore((s) => s.quizXpEarned);
  const resetQuiz = useGameStore((s) => s.resetQuiz);
  const setQuestions = useGameStore((s) => s.setQuestions);
  const setView = useGameStore((s) => s.setView);
  const missedQuestions = useGameStore((s) => s.missedQuestions);
  const missedEntries = missedQuestions
    .map(({ index, selected }) => ({ question: questions[index], selected }))
    .filter((m): m is { question: (typeof questions)[number]; selected: number | null } => m.question !== undefined);
  const missed = missedEntries.map((m) => m.question);

  // Replays the same questions without another (slow) round trip to Ollama.
  // Options are reshuffled so a retry tests the answers, not their positions.
  const replay = (subset: typeof questions) => {
    setQuestions(subset.map((q) => ({ ...q, ...shuffleOptions(q.options, q.correctAnswer, q.explanation) })));
    setView('quiz');
  };
  const retryQuiz = () => replay(questions);
  // Drill just the questions that went wrong, so a long quiz doesn't have to
  // be replayed in full to practise the two or three that were missed.
  const retryMissed = () => replay(missed);

  const percent = total > 0 ? Math.round((correctCount / total) * 100) : 0;
  const message =
    percent === 100 ? 'Perfect score!' : percent >= 70 ? 'Great job!' : percent >= 40 ? 'Nice effort!' : 'Keep practicing!';

  return (
    <div className="min-h-screen bg-duo-bg flex flex-col">
      <TopBar />
      <div className="flex-1 flex items-center justify-center px-4">
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="bg-duo-white rounded-3xl border-2 border-duo-border p-8 max-w-sm w-full text-center shadow-sm"
        >
          <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-duo-green/10 mb-6">
            <FiAward className="text-5xl text-duo-green" aria-hidden="true" />
          </div>

          <h2 className="text-2xl font-black text-duo-text mb-1">{message}</h2>
          {topic && <p className="text-duo-text-light font-medium mb-6">{topic}</p>}

          <div className="grid grid-cols-2 gap-3 mb-8">
            <div className="rounded-2xl border-2 border-duo-border p-3">
              <p className="text-2xl font-black text-duo-text">
                {correctCount} / {total}
              </p>
              <p className="text-xs font-bold text-duo-text-light">CORRECT</p>
            </div>
            <div className="rounded-2xl border-2 border-duo-border p-3">
              <p className="text-2xl font-black text-duo-green">+{quizXpEarned}</p>
              <p className="text-xs font-bold text-duo-text-light">XP EARNED</p>
            </div>
          </div>

          {missed.length > 0 && (
            <section aria-labelledby="missed-heading" className="text-left mb-8">
              <h3 id="missed-heading" className="text-sm font-black text-duo-text mb-2">
                Review what you missed
              </h3>
              <ul className="max-h-60 overflow-y-auto flex flex-col gap-2 pr-1">
                {missedEntries.map(({ question: q, selected }) => (
                  <li key={q.id} className="rounded-2xl border-2 border-duo-border p-3">
                    <p className="text-sm font-semibold text-duo-text leading-snug">{q.question}</p>
                    {/* Seeing the wrong pick next to the right one shows what got confused. */}
                    {selected !== null && q.options[selected] !== undefined ? (
                      <p className="text-sm font-semibold text-duo-red mt-1">
                        <span className="sr-only">Your answer: </span>
                        <span className="line-through decoration-1">
                          {OPTION_LABELS[selected]}. {q.options[selected]}
                        </span>
                      </p>
                    ) : (
                      <p className="text-sm font-semibold text-duo-red mt-1">Time's up (no answer)</p>
                    )}
                    <p className="text-sm font-bold text-duo-green-dark mt-1">
                      <span className="sr-only">Correct answer: </span>
                      {OPTION_LABELS[q.correctAnswer]}. {q.options[q.correctAnswer]}
                    </p>
                    {/* The explanation flashed by during the quiz; the review is
                        where there's time to actually read why. */}
                    {q.explanation && (
                      <p className="text-xs text-duo-text-light mt-1 leading-snug">{q.explanation}</p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Focused on mount so Enter (used to advance during the quiz) continues here too.
              Still holding the Enter that opened this screen must not close it unread. */}
          <button
            autoFocus
            onClick={resetQuiz}
            onKeyDown={(e) => {
              if (e.repeat) e.preventDefault();
            }}
            className="w-full bg-duo-green hover:bg-duo-green-dark text-white font-bold text-lg py-4 rounded-2xl border-b-4 border-duo-green-dark hover:border-duo-green-dark/80 active:border-b-2 active:mt-[18px] transition-all flex items-center justify-center gap-2"
          >
            Back to Dashboard <FiArrowRight />
          </button>

          {/* Only offer it when it differs from a full retry. */}
          {missed.length > 0 && missed.length < total && (
            <button
              onClick={retryMissed}
              className="w-full mt-3 bg-white hover:bg-gray-50 text-duo-text font-bold py-3 rounded-2xl border-2 border-b-4 border-duo-border transition-all flex items-center justify-center gap-2"
            >
              <FiTarget aria-hidden="true" /> Practice {missed.length} missed
              {missed.length === 1 ? ' question' : ' questions'}
            </button>
          )}

          {total > 0 && (
            <button
              onClick={retryQuiz}
              className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-duo-text-light hover:text-duo-text transition-colors"
            >
              <FiRotateCcw aria-hidden="true" /> Retry this quiz
            </button>
          )}
        </motion.div>
      </div>
    </div>
  );
}
