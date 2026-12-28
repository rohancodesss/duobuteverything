<p align="center">
  <img src="public/demo.gif" alt="Duo for Everything demo" width="520"/>
</p>

<h1 align="center">📚 Duo for Everything</h1>

<p align="center">
  <strong>Fully offline, on-device Duolingo for any topic.</strong><br />
  Powered by Vite, React, and Ollama.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT License" />
  <img src="https://img.shields.io/badge/vite-8.1.1-646CFF?logo=vite" />
  <img src="https://img.shields.io/badge/react-19-61DAFB?logo=react" />
  <img src="https://img.shields.io/badge/typescript-6.0-3178C6?logo=typescript" />
  <img src="https://img.shields.io/badge/tailwindcss-4.3-06B6D4?logo=tailwindcss" />
  <img src="https://img.shields.io/badge/zustand-5.0-brown" />
  <img src="https://img.shields.io/badge/ollama-local-58CC02?logo=ollama" />
</p>

---

## 🎯 How It Works

1. Type **any topic** you want to learn (e.g., "Advanced Git Commands", "Baking Science", "Ancient Rome")
2. The app sends your topic to a **local AI model** running via **Ollama** on your machine
3. The model generates a 10-question multiple-choice quiz
4. Answer questions, earn XP, build your streak, and level up — **all offline**, no API keys needed

## 🚀 Quick Start

### Prerequisites
- [Ollama](https://ollama.com) installed on your machine

### 1. Start Ollama
```bash
ollama serve
```

If the app is already open and shows "Ollama: Offline", just switch back to it: it checks again whenever its window regains focus.

### 2. Launch the app
```bash
npm install
npm run dev
```

### 3. Pull the local model
Open `http://localhost:5173` and click **"Setup local model"** to download `llama3.2:1b` (~1.3GB, one-time). A progress bar tracks the download.

### 4. Learn anything
Type a topic, hit **"Generate Quiz"**, and start learning!

## ✨ Features

| Feature | Details |
|---------|---------|
| **Topic-Agnostic** | Any subject — science, history, coding, cooking |
| **On-Device AI** | Ollama runs locally. No cloud, no API costs, no data leakage |
| **Hearts System** | Start with 5 hearts, lose 1 per wrong answer, refill screen at 0; refilling mid-quiz picks the quiz up where you left off |
| **XP & Levels** | +10 XP per correct answer, 100 XP per level, confetti and a message on level up |
| **Daily Streak** | Fire icon tracks consecutive active days |
| **Timed Mode** | Optional 30s per question; running out costs a heart, answering within 10s earns +5 bonus XP; the clock pauses while the window is minimized or hidden |
| **Results Screen** | Score and XP earned at the end of each quiz, a review of every missed question with its correct answer and explanation, a **Practice missed questions** button to drill just those, and a Retry button to replay the whole quiz (options reshuffled) |
| **Cancelable Generation** | Typo'd the topic? Hit **Cancel** (or `Esc`) on the loading screen to stop the request to Ollama |
| **Recent Topics** | Your last 5 topics that produced a quiz appear as chips under the topic box; click one to fill it back in, or its × to remove it. Saved in localStorage |
| **Sound Feedback** | Correct/incorrect tones via the Web Audio API, with a mute toggle in the top bar |
| **Keyboard Friendly** | Answer and advance without touching the mouse (see below) |
| **Duolingo UI** | Playful colors, heavy borders, spring animations |
| **Reduced Motion** | Sliding, spinning and confetti effects are turned off when your system is set to reduce motion |

## ⌨️ Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `1`–`4` or `A`–`D` | Select answer A–D |
| `Enter` | Next question / see results (after answering) |
| `Esc` | Cancel quiz generation (on the loading screen) |

## 🏗 Project Structure

```
src/
  components/
    Dashboard.tsx      # Topic input & model setup
    QuizEngine.tsx     # Quiz UI with questions/answers
    QuizResults.tsx    # End-of-quiz score, XP earned & retry
    TopBar.tsx         # Streak, hearts, XP bar
    StreakCounter.tsx  # Daily streak fire icon
    HeartsDisplay.tsx  # Lives system
    XPProgressBar.tsx  # XP & level progress
    RefillHearts.tsx   # Hearts refill screen
    Timer.tsx          # Countdown bar for timed mode
  lib/
    ollama.ts          # Local AI controller (Ollama API)
    sound.ts           # Web Audio feedback tones
  store/
    gameStore.ts       # Zustand state (gamification + persistence)
  types/
    index.ts           # TypeScript type definitions
  App.tsx              # Root component with view routing
```

## 🧪 Tests

```bash
npm test
```

Runs the unit tests in `tests/` with Node's built-in test runner (Node 22.18 or newer, which runs TypeScript directly).

## 🧠 On-Device AI Architecture

The `ollama.ts` module handles:
- Checking if Ollama is running
- Listing and pulling models
- Sending **structured prompts** that force the local model to output clean JSON
- Parsing the response into the quiz engine's 10-question format, tolerating common small-model quirks (labelled options, letter answers, a bare question array) and dropping malformed or duplicate questions
- Shuffling each question's options so the correct answer isn't always A

The prompt is carefully engineered with few-shot examples and strict formatting rules so even small models (1B params) produce valid JSON.

## 🎮 Gamification (Persisted via LocalStorage)

| Mechanic | Implementation |
|----------|---------------|
| **Hearts** | 5 max. -1 on wrong. Lock screen at 0. Refill button resets and resumes the quiz in progress |
| **XP** | +10 per correct. 100 XP thresholds per level |
| **Streak** | Timestamps compared daily. Resets after 1 missed day |
| **Level-Up** | Confetti explosion animation via `react-confetti-explosion`, plus a "Level up!" line in the answer feedback |

## 🛠 Tech Stack

- **Vite 8.1** + **React 19** + **TypeScript 6** — Modern, fast tooling
- **TailwindCSS v4** — Duolingo-inspired design tokens
- **Zustand 5** — Lightweight state management with localStorage persistence
- **Framer Motion** — Spring animations for XP bar, hearts, transitions
- **Ollama** — Local LLM inference engine (supports any model)

## 🔧 Customizing the Model

Edit `src/lib/ollama.ts`:
```typescript
export const DEFAULT_MODEL = 'llama3.2:1b'; // Change to any Ollama model
```

Use the full tag (e.g. `llama3.1:8b`): the setup button checks for and pulls exactly this name, and the dashboard text follows it.

Larger models (llama3.1:8b, phi4, mistral) produce better quizzes but run slower.

## 📄 License

MIT — free to use, modify, and distribute.
