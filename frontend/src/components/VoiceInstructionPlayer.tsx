import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Pause,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { membersApi } from '../api/membersApi';
import type { MemberOrderVoiceInstruction } from '../types';
import { formatDateTime } from '../utils/formatters';

const formatSec = (s: number): string => {
  const safe = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
};

const SPEEDS = [1, 1.5, 2] as const;

interface VoiceInstructionPlayerProps {
  orderId: string;
  note: MemberOrderVoiceInstruction;
  index: number;
  canManage?: boolean;
  onReplace?: (note: MemberOrderVoiceInstruction) => void;
  onDelete?: (note: MemberOrderVoiceInstruction) => void;
}

export const VoiceInstructionPlayer: React.FC<VoiceInstructionPlayerProps> = ({
  orderId,
  note,
  index,
  canManage = false,
  onReplace,
  onDelete,
}) => {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(note.durationSeconds || 0);
  const [speed, setSpeed] = useState<number>(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl = '';
    setLoading(true);
    setError('');
    setPlaying(false);
    setCurrentTime(0);

    membersApi
      .fetchVoiceNoteBlobUrl(orderId, note.id, controller.signal)
      .then(({ blobUrl: url }) => {
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError') return;
        setError(err?.message || 'Could not load voice instruction.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [orderId, note.id]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !blobUrl) return;
    if (playing) {
      el.pause();
    } else {
      el.playbackRate = speed;
      el.play().catch(() => setError('Playback failed in this browser.'));
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    if (audioRef.current && Number.isFinite(nextTime)) {
      audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  const effectiveDuration = Math.max(duration || note.durationSeconds || 0, 0.1);

  return (
    <div
      className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
      data-testid={`voice-player-${note.id}`}
    >
      {blobUrl && (
        <audio
          ref={audioRef}
          src={blobUrl}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onTimeUpdate={() => {
            if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
          }}
          onLoadedMetadata={() => {
            if (audioRef.current && Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0) {
              setDuration(audioRef.current.duration);
            }
          }}
        />
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={loading || !blobUrl}
          onClick={togglePlay}
          aria-label={playing ? 'Pause voice instruction' : 'Play voice instruction'}
          className="w-9 h-9 rounded-full bg-[#711612] hover:bg-[#57100d] text-white flex items-center justify-center flex-shrink-0 shadow-sm disabled:opacity-50 transition"
        >
          {loading ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : playing ? (
            <Pause className="w-4 h-4" />
          ) : (
            <Play className="w-4 h-4 ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-slate-800 truncate">
              Voice Note #{index + 1}
              <span className="ml-1.5 font-normal text-slate-500">
                · {note.extension?.toUpperCase() || 'AUDIO'} ({(note.sizeBytes / 1024).toFixed(0)} KB)
              </span>
            </span>
            <span className="font-mono text-[10.5px] font-semibold text-slate-600 flex-shrink-0">
              {formatSec(currentTime)} / {formatSec(duration || note.durationSeconds)}
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.1}
            value={Math.min(currentTime, effectiveDuration)}
            onChange={handleSeek}
            disabled={loading || !blobUrl}
            aria-label="Audio playback progress"
            className="w-full h-1.5 accent-[#711612] cursor-pointer disabled:opacity-40"
          />
        </div>

        {/* Speed Selector */}
        <div className="flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden flex-shrink-0">
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSpeed(sp)}
              data-testid={`voice-speed-${sp}x`}
              className={`px-1.5 py-1 text-[10px] font-bold transition ${
                speed === sp ? 'bg-[#711612] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {sp}x
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="text-[11px] text-red-700 font-semibold flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500">
        <div>
          Added by <span className="font-semibold text-slate-700">{note.uploadedByName}</span> ·{' '}
          <span className="font-mono">{formatDateTime(note.updatedAt || note.createdAt)}</span>
        </div>
        {canManage && (
          <div className="flex items-center gap-1.5">
            {onReplace && (
              <button
                type="button"
                onClick={() => onReplace(note)}
                className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold transition"
              >
                Replace
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(note)}
                aria-label="Remove voice instruction"
                className="px-2 py-0.5 rounded border border-red-200 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white font-bold inline-flex items-center gap-1 transition"
              >
                <Trash2 className="w-3 h-3" />
                <span>Remove</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
