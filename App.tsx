
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { geminiService } from './services/gemini';
import { GameState, GameInfo, AgeGroup, PrefetchedGame } from './types';

// Helper for audio playback
async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const App: React.FC = () => {
  const [state, setState] = useState<GameState>({
    game: null,
    images: [],
    loading: false,
    playingAudio: false,
    error: null,
    selectedAgeGroup: '2-4',
    buffer: null,
    isBuffering: false,
    audioBuffer: null,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);

  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const stateRef = useRef(state);

  const getAudioContext = useCallback(() => {
    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    return audioContextRef.current;
  }, []);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const stopAudio = useCallback(() => {
    if (audioSourceRef.current) {
      audioSourceRef.current.stop();
      audioSourceRef.current = null;
    }
    setState(prev => ({ ...prev, playingAudio: false }));
  }, []);

  const fetchFullGameData = async (gameInfo: GameInfo): Promise<PrefetchedGame> => {
    const ctx = getAudioContext();
    const [images, audioData] = await Promise.all([
      Promise.all(gameInfo.imagePrompts.slice(0, 2).map(prompt => geminiService.generateGameImage(prompt).catch(() => ''))),
      geminiService.generateTTS(gameInfo.instructions).catch(() => new Uint8Array())
    ]);

    const audioBuffer = audioData.length > 0 ? await decodeAudioData(audioData, ctx, 24000, 1) : null;
    return { game: gameInfo, images: images.filter(i => i), audioBuffer };
  };

  const fillBuffer = useCallback(async (age: AgeGroup) => {
    if (stateRef.current.isBuffering) return;
    setState(prev => ({ ...prev, isBuffering: true }));
    try {
      const gameInfo = await geminiService.getRandomGame(age);
      const prefetched = await fetchFullGameData(gameInfo);
      if (stateRef.current.selectedAgeGroup === age) {
        setState(prev => ({ ...prev, buffer: prefetched, isBuffering: false }));
      } else {
        setState(prev => ({ ...prev, isBuffering: false }));
      }
    } catch (err: any) {
      setState(prev => ({ ...prev, isBuffering: false }));
    }
  }, [getAudioContext]);

  const handleError = (err: any) => {
    console.error(err);
    if (err?.message === 'QUOTA_EXHAUSTED') {
      setState(prev => ({ ...prev, loading: false, error: "呼~ 今天的灵感已经用完啦。Gemini API 免费额度有限，请一分钟后再试试哦！" }));
    } else {
      setState(prev => ({ ...prev, loading: false, error: "哎呀，书库暂时打不开了，再点一下试试？" }));
    }
  };

  const showNextGame = useCallback(async (ageOverride?: AgeGroup) => {
    const age = ageOverride || state.selectedAgeGroup;
    setSearchQuery('');
    stopAudio();

    if (!ageOverride && state.buffer) {
      const next = state.buffer;
      setState(prev => ({ 
        ...prev, 
        game: next.game, 
        images: next.images, 
        audioBuffer: next.audioBuffer,
        buffer: null,
        loading: false,
        error: null
      }));
      fillBuffer(age);
      return;
    }

    setState(prev => ({ ...prev, loading: true, error: null, images: [], game: null, buffer: null, audioBuffer: null }));
    
    try {
      const gameInfo = await geminiService.getRandomGame(age);
      setState(prev => ({ ...prev, game: gameInfo, loading: false }));
      const fullData = await fetchFullGameData(gameInfo);
      setState(prev => ({ ...prev, images: fullData.images, audioBuffer: fullData.audioBuffer }));
      fillBuffer(age);
    } catch (err: any) {
      handleError(err);
    }
  }, [state.selectedAgeGroup, state.buffer, fillBuffer, stopAudio, getAudioContext]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim() || isSearching) return;

    setIsSearching(true);
    stopAudio();
    setState(prev => ({ ...prev, loading: true, error: null, images: [], game: null, buffer: null, audioBuffer: null }));

    try {
      const gameInfo = await geminiService.searchGame(searchQuery, state.selectedAgeGroup);
      setState(prev => ({ ...prev, game: gameInfo, loading: false }));
      const fullData = await fetchFullGameData(gameInfo);
      setState(prev => ({ ...prev, images: fullData.images, audioBuffer: fullData.audioBuffer }));
      fillBuffer(state.selectedAgeGroup);
    } catch (err: any) {
      handleError(err);
    } finally {
      setIsSearching(false);
    }
  };

  const handleAgeChange = (age: AgeGroup) => {
    if (age === state.selectedAgeGroup) return;
    setState(prev => ({ ...prev, selectedAgeGroup: age, buffer: null }));
    showNextGame(age);
  };

  const playAudio = async () => {
    if (!state.game) return;
    if (state.playingAudio) {
        stopAudio();
        return;
    }

    const ctx = getAudioContext();
    let bufferToPlay = state.audioBuffer;

    if (!bufferToPlay) {
      setState(prev => ({ ...prev, playingAudio: true }));
      try {
        const audioData = await geminiService.generateTTS(state.game.instructions);
        bufferToPlay = await decodeAudioData(audioData, ctx, 24000, 1);
        setState(prev => ({ ...prev, audioBuffer: bufferToPlay }));
      } catch (err) {
        setState(prev => ({ ...prev, playingAudio: false }));
        return;
      }
    } else {
      setState(prev => ({ ...prev, playingAudio: true }));
    }

    if (bufferToPlay) {
      const source = ctx.createBufferSource();
      source.buffer = bufferToPlay;
      source.connect(ctx.destination);
      source.onended = () => {
        if (audioSourceRef.current === source) {
           setState(prev => ({ ...prev, playingAudio: false }));
           audioSourceRef.current = null;
        }
      };
      audioSourceRef.current = source;
      source.start();
    }
  };

  useEffect(() => {
    showNextGame();
    return () => stopAudio();
  }, []);

  const ageOptions: { value: AgeGroup; label: string }[] = [
    { value: '2-4', label: '2-4岁' },
    { value: '5-7', label: '5-7岁' },
    { value: '8+', label: '8岁+' },
  ];

  return (
    <div className="min-h-screen flex flex-col items-center p-4 md:p-8 bg-[#FFF9F0]">
      <header className="w-full max-w-2xl text-center mb-6">
        <h1 className="text-5xl font-bold text-orange-500 title-font mb-2">陪我玩</h1>
        <p className="text-gray-600 mb-6 font-medium">发现《陪孩子玩的100种游戏》</p>

        <form onSubmit={handleSearch} className="mb-6 relative group">
          <input 
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜个关键词（如：注意力、球、绘本...）"
            className="w-full px-6 py-4 rounded-2xl bg-white border-2 border-orange-100 shadow-sm focus:border-orange-400 focus:outline-none transition-all text-gray-700 pr-12"
          />
          <button 
            type="submit"
            disabled={isSearching}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-2 text-orange-400 hover:text-orange-600 transition-colors disabled:opacity-50"
          >
            {isSearching ? (
              <svg className="w-6 h-6 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            ) : (
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
            )}
          </button>
        </form>

        <div className="flex justify-center items-center space-x-2 bg-white p-2 rounded-2xl shadow-sm inline-flex border border-orange-100">
          {ageOptions.map((opt) => (
            <button
              key={opt.value}
              onClick={() => handleAgeChange(opt.value)}
              className={`px-6 py-2 rounded-xl text-sm font-bold transition-all ${
                state.selectedAgeGroup === opt.value
                  ? 'bg-orange-500 text-white shadow-md'
                  : 'bg-transparent text-orange-400 hover:bg-orange-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </header>

      <main className="w-full max-w-2xl bg-white rounded-3xl shadow-xl overflow-hidden border-4 border-orange-100 relative mb-24 min-h-[400px]">
        {state.loading ? (
          <div className="flex flex-col items-center justify-center py-24 px-10 text-center">
            <div className="w-16 h-16 bg-orange-100 rounded-full animate-bounce flex items-center justify-center mb-4">
              <svg className="w-8 h-8 text-orange-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
            </div>
            <h2 className="text-xl font-bold text-gray-500">正在翻阅书库...</h2>
          </div>
        ) : state.error ? (
          <div className="flex flex-col items-center justify-center py-24 px-10 text-center">
            <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center mb-4 text-red-400">
               <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            </div>
            <p className="text-gray-700 font-bold mb-6 max-w-xs">{state.error}</p>
            <button 
              onClick={() => searchQuery ? handleSearch({ preventDefault: () => {} } as any) : showNextGame()}
              className="bg-orange-500 text-white px-8 py-3 rounded-full font-bold shadow-lg active:scale-95 transition-all"
            >
              再试一次
            </button>
          </div>
        ) : state.game ? (
          <div className="p-6 md:p-10 animate-in fade-in duration-500">
            <div className="flex justify-between items-start mb-6">
              <div className="flex-1 pr-4">
                <h2 className="text-3xl font-bold text-gray-800 border-b-4 border-yellow-300 pb-1 mb-3 inline-block leading-tight">{state.game.name}</h2>
                <div className="flex flex-wrap gap-2">
                  <span className="bg-blue-50 text-blue-600 text-xs font-bold px-2 py-1 rounded-lg border border-blue-100 shadow-sm">
                    👶 {state.game.ageRange}
                  </span>
                  {state.game.abilities.map((ability, i) => (
                    <span key={i} className="bg-green-50 text-green-600 text-xs font-bold px-2 py-1 rounded-lg border border-green-100 shadow-sm">
                      💡 {ability}
                    </span>
                  ))}
                </div>
              </div>
              <button 
                onClick={playAudio}
                className={`p-5 rounded-full shadow-lg transition-all transform hover:scale-105 active:scale-95 flex-shrink-0 ${state.playingAudio ? 'bg-red-500 text-white animate-pulse' : 'bg-orange-500 text-white hover:bg-orange-600'}`}
              >
                {state.playingAudio ? (
                  <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zM7 8a1 1 0 012 0v4a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v4a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                ) : (
                  <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.984 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.415z" clipRule="evenodd" /></svg>
                )}
              </button>
            </div>
            
            <p className="text-gray-600 italic mb-8 leading-relaxed border-l-4 border-orange-100 pl-4 py-1">"{state.game.description}"</p>
            
            <div className="bg-yellow-50 rounded-2xl p-6 mb-8 border border-yellow-100 shadow-inner">
              <h3 className="text-lg font-bold text-yellow-700 mb-4 flex items-center">
                <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20"><path d="M9 2a1 1 0 000 2h2a1 1 0 100-2H9z" /><path fillRule="evenodd" d="M4 5a2 2 0 012-2 3 3 0 003 3h2a3 3 0 003-3 2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm3 4a1 1 0 000 2h.01a1 1 0 100-2H7zm3 0a1 1 0 000 2h3a1 1 0 100-2h-3zm-3 4a1 1 0 100 2h.01a1 1 0 100-2H7zm3 0a1 1 0 100 2h3a1 1 0 100-2h-3z" clipRule="evenodd" /></svg>
                玩法攻略：
              </h3>
              <div className="text-gray-800 whitespace-pre-wrap leading-loose text-base font-medium">
                {state.game.instructions}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
              {state.images.length > 0 ? (
                state.images.map((src, i) => (
                  <div key={i} className="aspect-square bg-gray-100 rounded-3xl overflow-hidden shadow-md border-4 border-white transform transition-transform hover:scale-[1.02]">
                    <img src={src} alt="游戏示意图" className="w-full h-full object-cover" loading="lazy" />
                  </div>
                ))
              ) : (
                <div className="col-span-full py-10 border-2 border-dashed border-gray-100 rounded-3xl text-center text-gray-300">
                   {state.loading ? "正在绘制插图..." : "插图正在路上..."}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </main>

      <div className="fixed bottom-8 left-0 right-0 flex justify-center px-4 pointer-events-none z-50">
        <button 
          onClick={() => showNextGame()}
          disabled={state.loading}
          className={`pointer-events-auto group relative bg-orange-500 hover:bg-orange-600 text-white font-bold py-4 px-12 rounded-full shadow-2xl transform active:scale-95 transition-all flex items-center space-x-3 disabled:bg-gray-400 ${state.loading ? 'cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <div className={`${state.loading ? 'animate-spin' : 'group-hover:rotate-180 transition-transform duration-500'}`}>
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
          </div>
          <span className="text-xl">
            {state.game ? "换一个" : "推荐游戏"}
          </span>
          {state.buffer && !state.loading && (
             <span className="absolute -top-1 -right-1 bg-green-500 text-white text-[10px] px-2 py-0.5 rounded-full shadow-sm animate-bounce">
               秒开
             </span>
          )}
        </button>
      </div>

      <footer className="mt-4 text-gray-400 text-xs text-center pb-10">
        让陪伴成为最好的教育
      </footer>
    </div>
  );
};

export default App;
