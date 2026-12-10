export interface Question {
  id: number;
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
}

export interface Quiz {
  topic: string;
  questions: Question[];
}

export type ViewState = 'dashboard' | 'quiz' | 'results' | 'refill';
