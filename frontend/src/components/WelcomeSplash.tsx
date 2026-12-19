import React, { useEffect, useRef, useState } from 'react';
import { Volume2, SkipForward } from 'lucide-react';

interface Props {
  onDone: () => void;
}

export const WelcomeSplash: React.FC<Props> = ({ onDone }) => {
  const base = import.meta.env.BASE_URL || '/';
  const posterUrl = `${base}welcome/poster.jpg`;
  const audioUrl = `${base}welcome/intro.mp3`;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const doneRef = useRef(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [playing, setPlaying] = useState(false);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    try {
      audioRef.current?.pause();
    } catch {
      /* ignore */
    }
    onDone();
  };

  const startAudio = async () => {
    const el = audioRef.current;
    if (!el) return;
    try {
      el.currentTime = 0;
      await el.play();
      setNeedsTap(false);
      setPlaying(true);
    } catch {
      setNeedsTap(true);
      setPlaying(false);
    }
  };

  useEffect(() => {
    const el = new Audio(audioUrl);
    el.preload = 'auto';
    audioRef.current = el;

    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    el.onplaying = () => {
      setPlaying(true);
      setNeedsTap(false);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(finish, 6000);
    };
    el.onended = () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      finish();
    };
    el.onerror = () => {
      fallbackTimer = setTimeout(finish, 5000);
    };

    startAudio();

    return () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      try {
        el.pause();
        el.onended = null;
        el.onplaying = null;
        el.onerror = null;
      } catch {
        /* ignore */
      }
    };
  }, [audioUrl]);

  return (
    <div
      onClick={() => {
        if (needsTap) startAudio();
      }}
      className="fixed inset-0 z-[100] flex h-[100dvh] w-full items-center justify-center overflow-hidden bg-[#E9EEF5] p-5 md:p-10 select-none"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          finish();
        }}
        className="absolute right-4 top-4 z-10 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-3 py-1.5 text-xs font-extrabold text-white backdrop-blur-xs hover:bg-slate-900"
      >
        Skip <SkipForward className="h-3.5 w-3.5" />
      </button>

      <div className="relative flex max-h-full max-w-4xl items-center justify-center overflow-hidden rounded-3xl shadow-2xl">
        <img
          src={posterUrl}
          alt="PocketUpi Thadaladi — Kick Buttowski Welcome Poster"
          className="max-h-[calc(100dvh-4rem)] w-auto max-w-full rounded-3xl object-contain"
        />

        <div className="absolute inset-x-0 bottom-4 z-10 flex justify-center px-4">
          {needsTap ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startAudio();
              }}
              className="inline-flex animate-pulse items-center gap-2 rounded-full border-2 border-amber-300 bg-black/75 px-5 py-2.5 text-xs font-black uppercase tracking-wide text-amber-300 shadow-xl backdrop-blur-xs hover:bg-black/90"
            >
              <Volume2 className="h-4 w-4" /> Tap to Enter • PocketUPI Loading...
            </button>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-full bg-black/65 px-5 py-2 text-xs font-extrabold text-amber-200 backdrop-blur-xs">
              <Volume2 className={`h-4 w-4 text-amber-300 ${playing ? 'animate-bounce' : 'animate-pulse'}`} />
              PocketUPI Loading...
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
