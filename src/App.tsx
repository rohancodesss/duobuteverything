import { useEffect } from 'react';
import { MotionConfig } from 'framer-motion';
import { useGameStore } from './store/gameStore';
import Dashboard from './components/Dashboard';
import QuizEngine from './components/QuizEngine';
import RefillHearts from './components/RefillHearts';
import QuizResults from './components/QuizResults';

export default function App() {
  const loadState = useGameStore((s) => s.loadState);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Sliding, scaling and spinning can make people with motion sensitivity ill;
  // "user" drops those (fades stay) when the system asks for reduced motion.
  return (
    <MotionConfig reducedMotion="user">
      <CurrentView />
    </MotionConfig>
  );
}

function CurrentView() {
  const view = useGameStore((s) => s.view);

  if (view === 'quiz') return <QuizEngine />;
  if (view === 'results') return <QuizResults />;
  if (view === 'refill') return <RefillHearts />;
  return <Dashboard />;
}
