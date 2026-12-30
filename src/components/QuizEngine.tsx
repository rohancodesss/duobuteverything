import { useCallback, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { FiArrowRight, FiRotateCcw, FiCheck, FiX } from 'react-icons/fi';
import { hasJustLeveledUp, useGameStore, XP_PER_QUESTION } from '../store/gameStore';
import ConfettiExplosion from 'react-confetti-explosion';
import TopBar from './TopBar';
import { playCorrectSound, playIncorrectSound } from '../lib/sound';
import Timer from './Timer';

const OPTION_LABELS = ['A', 'B', 'C', 'D'];

// "Next" disappears once pressed, dropping keyboard focus to the top of the
// page and leaving screen readers silent about the new question. Focus each
// question as it appears, so it is read out and Tab goes on to its options. One
// answered while still sliding in keeps focus on its own "Next" button.
function focusNewQuestion(heading: HTMLHeadingElement | null) {
  if (heading && useGameStore.getState().quizResult === 'idle') heading.focus();
}

export default function QuizEngine() {
  const questions = useGameStore((s) => s.questions);
  const currentIndex = useGameStore((s) => s.currentQuestionIndex);
  const quizResult = useGameStore((s) => s.quizResult);
  const selectedAnswer = useGameStore((s) => s.selectedAnswer);
  const showConfetti = useGameStore((s) => s.showConfetti);
  const lastXpGain = useGameStore((s) => s.lastXpGain);
  const level = useGameStore((s) => s.level);
  const leveledUp = useGameStore(hasJustLeveledUp);
  const answerQuestion = useGameStore((s) => s.answerQuestion);
  const nextQuestion = useGameStore((s) => s.nextQuestion);
  const resetQuiz = useGameStore((s) => s.resetQuiz);
  const isMuted = useGameStore((s) => s.isMuted);
  const isTimed = useGameStore((s)=>s.isTimed)
  const timeLeft = useGameStore((s)=>s.timeLeft)
  const setTimeLeft = useGameStore((s)=>s.setTimeLeft)

  // The confetti isn't a framer-motion animation, so MotionConfig can't calm it.
  const reduceMotion = useReducedMotion();

  const question = questions[currentIndex];
  const isLast = currentIndex === questions.length - 1;
  const hasAnswered = quizResult !== 'idle';

  const handleAnswer = useCallback((idx: number) => {
    if (hasAnswered) return;
    const isCorrect = idx === question.correctAnswer;
    
    if (!isMuted) {
      if (isCorrect) playCorrectSound();
      else playIncorrectSound();
    }
    answerQuestion(idx);
  }, [hasAnswered, answerQuestion, question, isMuted]);
  
  useEffect(() => {
  if (!isTimed || hasAnswered) return;

  const timer = setInterval(() => {
    // Minimizing the window or switching away shouldn't run the clock out
    // and cost a heart for a question nobody was looking at.
    if (document.hidden) return;
    setTimeLeft((prev) => Math.max(0, prev - 1));
  }, 1000);

  return () => clearInterval(timer);
}, [isTimed, hasAnswered, setTimeLeft]);

  useEffect(()=>{
    if(!isTimed)return
    if(hasAnswered)return
    if(timeLeft===0){
      // A timeout costs a heart like a wrong answer, so it should sound like one.
      if(!isMuted) playIncorrectSound()
      answerQuestion(-1)
    }
  },[timeLeft, hasAnswered, isTimed, isMuted, answerQuestion])



  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      // Holding Enter would otherwise skip through questions, and Cmd/Ctrl+1-4
      // are app/browser shortcuts, not answers.
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!hasAnswered && question) {
        const num = parseInt(e.key);
        if (num >= 1 && num <= 4) handleAnswer(num - 1);
        // The options are labelled A-D, so accept those letters too.
        const letterIdx = OPTION_LABELS.indexOf(e.key.toUpperCase());
        if (letterIdx !== -1) handleAnswer(letterIdx);
      }
      if (hasAnswered && e.key === 'Enter') {
        // A focused button handles Enter itself: "Next" advances once on its
        // own, and "Quit" must quit rather than skip to the next question.
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        nextQuestion();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [hasAnswered, question, handleAnswer, nextQuestion]);

  if (!question || questions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-screen gap-4">
        <p className="text-duo-text font-bold text-lg">No questions loaded</p>
        <button
          onClick={resetQuiz}
          className="bg-duo-green text-white font-bold px-6 py-3 rounded-2xl border-b-4 border-duo-green-dark"
        >
          Go Back
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-duo-bg flex flex-col">
      <TopBar />
      
      <div className="flex-1 max-w-lg mx-auto w-full px-4 py-6 flex flex-col">
        <Timer 
        enabled={isTimed}
        seconds={timeLeft}
        />
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-xs font-bold text-duo-text-light bg-white px-2 py-1 rounded-lg border border-duo-border">
              {currentIndex + 1} / {questions.length}
            </span>
            <div
              role="progressbar"
              aria-label="Quiz progress"
              aria-valuemin={1}
              aria-valuemax={questions.length}
              aria-valuenow={currentIndex + 1}
              aria-valuetext={`Question ${currentIndex + 1} of ${questions.length}`}
              className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden"
            >
              <motion.div
                className="h-full bg-duo-green rounded-full"
                initial={{ width: 0 }}
                animate={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }}
                transition={{ type: 'spring', stiffness: 100 }}
              />
            </div>
          </div>
          <AnimatePresence mode="wait">
            <motion.h2
              key={currentIndex}
              ref={focusNewQuestion}
              tabIndex={-1}
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -40 }}
              transition={{ duration: 0.25 }}
              className="text-xl font-bold text-duo-text leading-snug focus:outline-none"
            >
              {question.question}
            </motion.h2>
          </AnimatePresence>
        </div>

        <div className="flex-1 flex flex-col gap-3">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentIndex}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col gap-3"
            >
              {question.options.map((option, idx) => {
                const isCorrect = idx === question.correctAnswer;
                const isSelected = idx === selectedAnswer;
                let bg = 'bg-white border-duo-border hover:border-gray-400';
                if (hasAnswered) {
                  if (isCorrect) bg = 'bg-green-50 border-duo-green';
                  else if (isSelected && !isCorrect) bg = 'bg-red-50 border-duo-red';
                  else bg = 'bg-gray-50 border-gray-200 opacity-50';
                }
                return (
                  <motion.button
                    key={`${currentIndex}-${idx}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    whileTap={!hasAnswered ? { scale: 0.97 } : undefined}
                    onClick={() => handleAnswer(idx)}
                    disabled={hasAnswered}
                    aria-label={`${OPTION_LABELS[idx]}: ${option}${
                      hasAnswered && isCorrect
                        ? ' (correct answer)'
                        : hasAnswered && isSelected
                        ? ' (your answer, incorrect)'
                        : ''
                    }`}
                    className={`w-full flex items-center gap-4 px-4 py-4 rounded-2xl border-2 text-left transition-all ${bg}`}
                  >
                    <span className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm shrink-0 ${
                      hasAnswered && isCorrect
                        ? 'bg-duo-green text-white'
                        : hasAnswered && isSelected && !isCorrect
                        ? 'bg-duo-red text-white'
                        : 'bg-gray-100 text-duo-text border border-gray-300'
                    }`}>
                      {hasAnswered && isCorrect ? (
                        <FiCheck className="text-lg" />
                      ) : hasAnswered && isSelected && !isCorrect ? (
                        <FiX className="text-lg" />
                      ) : (
                        OPTION_LABELS[idx]
                      )}
                    </span>
                    <span className={`font-semibold text-sm leading-snug ${
                      hasAnswered && isCorrect
                        ? 'text-duo-green-dark'
                        : hasAnswered && isSelected && !isCorrect
                        ? 'text-duo-red'
                        : 'text-duo-text'
                    }`}>
                      {option}
                    </span>
                  </motion.button>
                );
              })}
            </motion.div>
          </AnimatePresence>
        </div>

        <AnimatePresence>
          {hasAnswered && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-4"
            >
              {/* Announce the result to screen readers; the colour change alone isn't perceivable. */}
              <motion.div
                role="status"
                aria-live="polite"
                initial={{ height: 0 }}
                animate={{ height: 'auto' }}
                className={`rounded-2xl p-4 border-2 ${
                  quizResult === 'correct'
                    ? 'bg-green-50 border-duo-green'
                    : 'bg-red-50 border-duo-red'
                }`}
              >
                {quizResult === 'correct' ? (
                  <div className="flex items-center gap-2">
                    <FiCheck className="text-duo-green text-xl shrink-0" />
                    <div>
                      <p className="font-bold text-duo-green-dark">
                        Correct! +{lastXpGain} XP
                        {/* Otherwise +15 instead of +10 looks like a glitch. */}
                        {lastXpGain > XP_PER_QUESTION && (
                          <span className="ml-1 text-sm font-semibold">(fast answer bonus!)</span>
                        )}
                      </p>
                      {/* Confetti alone is invisible to screen readers and is
                          switched off with reduced motion. */}
                      {leveledUp && (
                        <p className="font-bold text-duo-green-dark">Level up! You reached level {level}.</p>
                      )}
                      {question.explanation && (
                        <p className="text-sm text-duo-text-light mt-1">{question.explanation}</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <FiX className="text-duo-red text-xl shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-duo-red">
                        {selectedAnswer === null ? "Time's up!" : 'Incorrect!'} -1 Heart
                      </p>
                      {/* Always name the right answer: explanations often don't, and
                          the green highlight on the option isn't announced. */}
                      <p className="text-sm font-semibold text-duo-text mt-1">
                        Correct answer: {OPTION_LABELS[question.correctAnswer]}. {question.options[question.correctAnswer]}
                      </p>
                      {question.explanation && (
                        <p className="text-sm text-duo-text-light mt-1">{question.explanation}</p>
                      )}
                    </div>
                  </div>
                )}
              </motion.div>

              {/* The answered option just became disabled and lost focus, so
                  move it here or Tab restarts from the top of the page. Holding
                  Enter on an option must not also click through this button. */}
              <button
                autoFocus
                onClick={nextQuestion}
                onKeyDown={(e) => {
                  if (e.repeat) e.preventDefault();
                }}
                className="w-full mt-3 bg-duo-green hover:bg-duo-green-dark text-white font-bold text-lg py-4 rounded-2xl border-b-4 border-duo-green-dark hover:border-duo-green-dark/80 active:border-b-2 active:mt-[18px] transition-all flex items-center justify-center gap-2"
              >
                {isLast ? 'See Results' : 'Next Question'}
                <FiArrowRight />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <button
          onClick={resetQuiz}
          className="mt-4 self-center flex items-center gap-1 text-sm font-semibold text-duo-text-light hover:text-duo-text transition-colors"
        >
          <FiRotateCcw /> Quit
        </button>
      </div>

      {showConfetti && !reduceMotion && (
        <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
          <ConfettiExplosion
            force={0.8}
            duration={2500}
            particleCount={150}
            width={400}
          />
        </div>
      )}
    </div>
  );
}
