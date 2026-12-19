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
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-gradient-to-b from-[#b91c1c] via-[#dc2626] to-[#7f1d1d] p-4 select-none"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          finish();
        }}
        className="absolute right-4 top-4 z-10 inline-flex items-center gap-1 rounded-full bg-black/55 px-3 py-1.5 text-xs font-extrabold text-white backdrop-blur-xs hover:bg-black/75"
      >
        Skip <SkipForward className="h-3.5 w-3.5" />
      </button>

      <div className="relative w-full max-w-2xl overflow-hidden rounded-3xl border-4 border-amber-300 bg-black shadow-2xl">
        <img
          src={posterUrl}
          alt="PocketUpi Thadaladi — Kick Buttowski Welcome Poster"
          className="h-auto w-full object-contain"
        />
      </div>

      <div className="mt-5 text-center">
        {needsTap ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              startAudio();
            }}
            className="inline-flex animate-pulse items-center gap-2 rounded-full border-2 border-amber-300 bg-amber-400 px-6 py-3 text-sm font-black uppercase tracking-wide text-slate-950 shadow-xl hover:bg-amber-300"
          >
            <Volume2 className="h-5 w-5" /> Tap to Play Intro &amp; Enter PocketUPI
          </button>
        ) : (
          <div className="inline-flex items-center gap-2 rounded-full bg-black/55 px-5 py-2 text-xs font-extrabold text-amber-200">
            <Volume2 className="h-4 w-4 animate-bounce text-amber-300" />
            {playing ? 'En vazhi, thani vazhi! Entering PocketUPI...' : 'Loading PocketUPI...'}
          </div>
        )}
      </div>
    </div>
  );
};
