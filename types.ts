
export interface GameInfo {
  name: string;
  description: string;
  instructions: string;
  imagePrompts: string[];
  ageRange: string;
  abilities: string[];
}

export type AgeGroup = '2-4' | '5-7' | '8+';

export interface PrefetchedGame {
  game: GameInfo;
  images: string[];
  audioBuffer: AudioBuffer | null; // 新增：预加载的语音缓存
}

export interface GameState {
  game: GameInfo | null;
  images: string[];
  loading: boolean;
  playingAudio: boolean;
  error: string | null;
  selectedAgeGroup: AgeGroup;
  buffer: PrefetchedGame | null;
  isBuffering: boolean;
  audioBuffer: AudioBuffer | null;
}
