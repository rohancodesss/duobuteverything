import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { FiZap, FiAlertCircle, FiCheckCircle, FiDownload, FiX } from 'react-icons/fi';
import { useGameStore, TIMER_DURATION_SECONDS } from '../store/gameStore';
import {
  DEFAULT_MODEL,
  GenerationCancelledError,
  checkOllama,
  listModels,
  pullModel,
  generateQuiz,
  parseQuizResponse,
} from '../lib/ollama';
import { CiTimer } from 'react-icons/ci';

// A pasted paragraph would bloat the prompt (and the model's echoed "topic"),
// slowing generation on small local models; a topic is a few words.
const MAX_TOPIC_LENGTH = 120;

// Recently quizzed topics, newest first, so a favourite topic is one click
// away instead of being retyped every session.
const RECENT_TOPICS_KEY = 'duo_recent_topics';
const MAX_RECENT_TOPICS = 5;

function loadRecentTopics(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_TOPICS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
      .map((t) => t.trim().slice(0, MAX_TOPIC_LENGTH))
      // Hand-edited storage could repeat a topic, which would also duplicate React keys.
      .filter((t, i, all) => all.findIndex((o) => o.toLowerCase() === t.toLowerCase()) === i)
      .slice(0, MAX_RECENT_TOPICS);
  } catch {
    return [];
  }
}

function saveRecentTopics(topics: string[]): string[] {
  try {
    localStorage.setItem(RECENT_TOPICS_KEY, JSON.stringify(topics));
  } catch { /* noop: still shown for this session */ }
  return topics;
}

function addRecentTopic(topics: string[], topic: string): string[] {
  const key = topic.toLowerCase();
  return saveRecentTopics([topic, ...topics.filter((t) => t.toLowerCase() !== key)].slice(0, MAX_RECENT_TOPICS));
}

// A typo'd or one-off topic would otherwise sit in the list until five newer
// topics pushed it out.
function removeRecentTopic(topics: string[], topic: string): string[] {
  return saveRecentTopics(topics.filter((t) => t !== topic));
}

export default function Dashboard() {
  const [topicInput, setTopicInput] = useState('');
  const topicInputRef = useRef<HTMLInputElement>(null);
  const [recentTopics, setRecentTopics] = useState<string[]>(loadRecentTopics);
  const [ollamaStatus, setOllamaStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [statusMsg, setStatusMsg] = useState('');
  const [isSettingUp, setIsSettingUp] = useState(false);
  // Percentage of the model downloaded, or null when no download is running.
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const toggleTimer = useGameStore((s) => s.toggleTimer);
  const isTimed = useGameStore((s) => s.isTimed);

  const setTopic = useGameStore((s) => s.setTopic);
  const setQuestions = useGameStore((s) => s.setQuestions);
  const setView = useGameStore((s) => s.setView);
  const setGenerating = useGameStore((s) => s.setGenerating);
  const isGenerating = useGameStore((s) => s.isGenerating);
  // Generation on a small local model can take minutes; a typo'd topic
  // shouldn't leave the user stuck on the spinner until it finishes.
  const generationAbort = useRef<AbortController | null>(null);

  const cancelGeneration = () => {
    generationAbort.current?.abort();
  };

  useEffect(() => {
    if (!isGenerating) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') generationAbort.current?.abort();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isGenerating]);

  // Cancelling or failing removes the focused Cancel button, dropping keyboard
  // focus to the top of the page. Return to the topic box, where the topic is
  // still filled in, so it can be corrected and resubmitted straight away.
  const wasGenerating = useRef(false);
  useEffect(() => {
    if (wasGenerating.current && !isGenerating) topicInputRef.current?.focus();
    wasGenerating.current = isGenerating;
  }, [isGenerating]);

  // Leaving the dashboard (or the app reloading in dev) must not leave a
  // request running whose result would later yank the view to the quiz.
  useEffect(() => () => generationAbort.current?.abort(), []);

  const checkConnection = async () => {
    setOllamaStatus('checking');
    const ok = await checkOllama();
    setOllamaStatus(ok ? 'online' : 'offline');
  };

  // Probe once on mount; otherwise the status stays on "Checking..." until the
  // user clicks it, and the Generate button never learns Ollama is offline.
  useEffect(() => {
    let cancelled = false;
    checkOllama().then((ok) => {
      if (!cancelled) setOllamaStatus(ok ? 'online' : 'offline');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Starting Ollama means switching to a terminal and back. Check again on
  // return, or Generate stays disabled until the status line is clicked. It
  // stays "Offline" meanwhile, so an unsuccessful check doesn't flicker.
  useEffect(() => {
    if (ollamaStatus !== 'offline') return;
    let cancelled = false;
    const recheck = async () => {
      const ok = await checkOllama();
      if (cancelled || !ok) return;
      setOllamaStatus('online');
      // Whatever it says ("Ollama is not running...") is now out of date.
      setStatusMsg('');
    };
    window.addEventListener('focus', recheck);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', recheck);
    };
  }, [ollamaStatus]);

  // Every click would otherwise start another multi-minute pull of the same
  // model, with their status messages overwriting each other.
  const handleStartSetup = async () => {
    if (isSettingUp) return;
    setIsSettingUp(true);
    try {
      await runSetup();
    } finally {
      setIsSettingUp(false);
      setDownloadPercent(null);
    }
  };

  const runSetup = async () => {
    setStatusMsg('Checking Ollama...');
    const ok = await checkOllama();
    if (!ok) {
      // Keep the status line and Generate button in step with this message.
      setOllamaStatus('offline');
      setStatusMsg('Ollama is not running. Please start Ollama first (ollama serve).');
      return;
    }
    setOllamaStatus('online');
    setStatusMsg(`Ollama is running. Checking for ${DEFAULT_MODEL}...`);
    let models: string[];
    try {
      models = await listModels();
    } catch {
      setOllamaStatus('offline');
      setStatusMsg('Could not list installed models. Is Ollama still running?');
      return;
    }
    // Match the exact tag quizzes are generated with: a prefix match also
    // accepted variants like "llama3.2:1b-instruct-fp16", reporting "Ready!"
    // while generation then failed with "model not found".
    const hasModel = models.includes(DEFAULT_MODEL);
    if (!hasModel) {
      setStatusMsg(`Downloading ${DEFAULT_MODEL} (~1.3GB)... This may take a few minutes.`);
      try {
        await pullModel(DEFAULT_MODEL, setDownloadPercent);
        setStatusMsg('Model downloaded successfully!');
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : 'Failed to download model. Check Ollama logs.');
        return;
      }
    } else {
      setStatusMsg('Model already cached. Ready!');
    }
  };

  const handleGenerate = async () => {
    const topic = topicInput.trim();
    // Enter in the topic field must respect the same guard as the disabled button.
    // While setup is still pulling the model, generating would fail with
    // "model isn't installed" and overwrite the download progress message.
    if (!topic || ollamaStatus === 'offline' || isSettingUp) return;

    setTopic(topic);
    setGenerating(true);
    setStatusMsg(`Generating quiz about "${topic}"...`);

    const controller = new AbortController();
    generationAbort.current = controller;
    try {
      const raw = await generateQuiz(topic, DEFAULT_MODEL, controller.signal);
      if (controller.signal.aborted) throw new GenerationCancelledError();
      const parsed = parseQuizResponse(raw);
      if (!parsed || !parsed.questions || parsed.questions.length === 0) {
        setStatusMsg('Failed to parse quiz. The model returned invalid JSON. Try again.');
        setGenerating(false);
        return;
      }
      // Only remember topics that produced a quiz, not typos that failed.
      setRecentTopics((prev) => addRecentTopic(prev, topic));
      setQuestions(parsed.questions);
      setGenerating(false);
      setStatusMsg('');
      setView('quiz');
    } catch (err) {
      if (err instanceof GenerationCancelledError) {
        // A deliberate cancel says nothing about Ollama's health, so skip the re-probe.
        setStatusMsg(err.message);
        setGenerating(false);
        return;
      }
      setStatusMsg(`Error: ${err instanceof Error ? err.message : 'Unknown error'}`);
      setGenerating(false);
      // Ollama may have stopped since the last check; re-probe so the status
      // line and the disabled Generate button reflect it instead of "Connected".
      const ok = await checkOllama();
      setOllamaStatus(ok ? 'online' : 'offline');
    }
  };

  if (isGenerating) {
    return (
      <div className="flex flex-col items-center justify-center gap-6 py-16">
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 2, ease: 'linear' }}
        >
          <FiZap className="text-6xl text-duo-green" />
        </motion.div>
        <p role="status" aria-live="polite" className="text-duo-text font-semibold text-lg">{statusMsg || 'Generating quiz...'}</p>
        <p className="text-duo-text-light text-sm">The local AI model is crafting your questions</p>
        <button
          type="button"
          autoFocus
          onClick={cancelGeneration}
          // Still holding the Enter that submitted the topic must not cancel it.
          onKeyDown={(e) => {
            if (e.repeat) e.preventDefault();
          }}
          className="flex items-center gap-1 text-sm font-semibold text-duo-text-light hover:text-duo-text transition-colors"
        >
          <FiX aria-hidden="true" /> Cancel <span className="sr-only">quiz generation</span>
          <kbd className="ml-1 text-xs font-normal border border-duo-border rounded px-1" aria-hidden="true">Esc</kbd>
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto px-4 py-8">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="text-center mb-8"
      >
        <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-duo-green/10 mb-4">
          <FiZap className="text-4xl text-duo-green" />
        </div>
        <h1 className="text-3xl font-black text-duo-text mb-2">
          Duo for Everything
        </h1>
        <p className="text-duo-text-light font-medium">
          Type any topic. Learn anything. All on-device.
        </p>
      </motion.div>
      <div className="mt-4 flex items-center justify-between rounded-2xl border-2 border-slate-200 bg-white px-5 py-4 shadow-sm transition-all hover:border-slate-300">
  <div className="flex items-center gap-4">
    <div className={`flex h-10 w-10 items-center justify-center rounded-full ${isTimed ? 'bg-green-100' : 'bg-slate-100'}`}>
      <CiTimer className={`text-2xl ${isTimed ? 'text-green-600' : 'text-slate-400'}`} />
    </div>
    <div>
      <p className="font-bold text-slate-800">Timed Mode</p>
      <p className="text-sm text-slate-500">{TIMER_DURATION_SECONDS} seconds per question</p>
    </div>
  </div>

  <button
    type="button"
    role="switch"
    aria-checked={isTimed}
    aria-label="Timed Mode"
    onClick={toggleTimer}
    className={`relative h-8 w-16 rounded-full transition-colors duration-300 ease-in-out focus:outline-none focus-visible:ring-4 focus-visible:ring-green-300 ${
      isTimed ? 'bg-green-500' : 'bg-slate-300'
    }`}
  >
    <div
      aria-hidden="true"
      className={`absolute top-1 h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform duration-300 ${
        isTimed ? 'translate-x-9' : 'translate-x-1'
      }`}
    />
  </button>
</div>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0, transition: { delay: 0.1 } }}
        className="bg-duo-white rounded-2xl border-2 border-duo-border p-6 shadow-sm mb-4"
      >
        <label htmlFor="topic-input" className="block text-sm font-bold text-duo-text mb-2">
          WHAT DO YOU WANT TO LEARN?
        </label>
        <input
          id="topic-input"
          ref={topicInputRef}
          type="text"
          value={topicInput}
          maxLength={MAX_TOPIC_LENGTH}
          onChange={(e) => setTopicInput(e.target.value)}
          // Enter that confirms an IME composition (Japanese, Chinese, Korean...)
          // must not submit a half-typed topic.
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && handleGenerate()}
          placeholder="e.g. Advanced Git, Baking Science, Roman History..."
          className="w-full px-4 py-3 text-lg border-2 border-duo-border rounded-xl focus:border-duo-green focus:outline-none transition-colors bg-gray-50"
        />
        {recentTopics.length > 0 && (
          <div className="mt-3">
            <p id="recent-topics-label" className="text-xs font-bold text-duo-text-light mb-1">
              RECENT
            </p>
            <ul aria-labelledby="recent-topics-label" className="flex flex-wrap gap-2">
              {recentTopics.map((t) => (
                <li
                  key={t}
                  className="flex items-center bg-gray-100 border border-duo-border rounded-full transition-colors hover:bg-gray-200"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTopicInput(t);
                      // Focus stayed on the chip, so Enter refilled the box
                      // instead of generating the quiz.
                      topicInputRef.current?.focus();
                    }}
                    title={t}
                    className="max-w-[14rem] truncate text-sm font-semibold text-duo-text pl-3 pr-1 py-1"
                  >
                    {t}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRecentTopics((prev) => removeRecentTopic(prev, t));
                      // The focused × is about to unmount; without this, keyboard
                      // focus falls back to the top of the page.
                      topicInputRef.current?.focus();
                    }}
                    aria-label={`Remove ${t} from recent topics`}
                    title="Remove"
                    className="text-duo-text-light hover:text-duo-red rounded-full p-1 mr-1"
                  >
                    <FiX aria-hidden="true" className="text-xs" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <button
          onClick={handleGenerate}
          disabled={!topicInput.trim() || ollamaStatus === 'offline' || isSettingUp}
          className="w-full mt-4 bg-duo-green hover:bg-duo-green-dark disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-bold text-lg py-4 rounded-2xl border-b-4 border-duo-green-dark hover:border-duo-green-dark/80 active:border-b-2 active:mt-[18px] transition-all"
        >
          GENERATE QUIZ
        </button>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0, transition: { delay: 0.2 } }}
        className="bg-duo-white rounded-2xl border-2 border-duo-border p-4 shadow-sm"
      >
        <button
          onClick={checkConnection}
          className="flex items-center gap-2 text-sm font-semibold text-duo-text-light hover:text-duo-text mb-3"
        >
          {ollamaStatus === 'checking' && <FiAlertCircle className="animate-pulse text-duo-yellow" />}
          {ollamaStatus === 'online' && <FiCheckCircle className="text-duo-green" />}
          {ollamaStatus === 'offline' && <FiAlertCircle className="text-duo-red" />}
          Ollama: {ollamaStatus === 'checking' ? 'Checking...' : ollamaStatus === 'online' ? 'Connected' : 'Offline'}
        </button>

        {ollamaStatus === 'offline' && (
          <div className="text-sm text-duo-red font-medium mb-2">
            Start Ollama with <code className="bg-red-50 px-1 rounded">ollama serve</code>
          </div>
        )}

        <button
          onClick={handleStartSetup}
          disabled={isSettingUp}
          className="flex items-center gap-2 text-sm font-semibold text-duo-blue hover:text-duo-blue/80 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <FiDownload className={isSettingUp ? 'animate-pulse' : undefined} />
          {isSettingUp ? 'Setting up local model...' : `Setup local model (pull ${DEFAULT_MODEL})`}
        </button>

        {/* Keep the live region mounted so screen readers announce setup
            progress and generation errors as the text changes. */}
        <p role="status" aria-live="polite" className={statusMsg ? 'mt-2 text-sm text-duo-text-light bg-gray-50 rounded-lg p-2' : 'sr-only'}>
          {statusMsg}
        </p>
        {/* Outside the live region: announcing every percent would be constant noise. */}
        {downloadPercent !== null && (
          <div className="mt-2 flex items-center gap-2">
            <div
              role="progressbar"
              aria-label="Model download"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={downloadPercent}
              className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden"
            >
              <div
                className="h-full bg-duo-blue rounded-full transition-[width] duration-300"
                style={{ width: `${downloadPercent}%` }}
              />
            </div>
            <span aria-hidden="true" className="text-xs font-bold text-duo-text-light">{downloadPercent}%</span>
          </div>
        )}
      </motion.div>
    </div>
  );
}
