import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PendingVoiceNote } from '../types';

const DEFAULT_MAX_DURATION_SEC = 300; // 5 minutes
const DEFAULT_MAX_SIZE_MB = 20;

const pickSupportedMimeType = (): { mimeType: string; ext: string } => {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' };
  }
  const candidates = [
    // Prefer MP4/AAC first for seamless Safari macOS/iOS + Chrome/Android cross-playback
    { mimeType: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // Continue checking
    }
  }
  return { mimeType: '', ext: 'webm' };
};

const formatSec = (s: number): string => {
  const safe = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
};

interface VoiceRecorderSectionProps {
  pendingNotes: PendingVoiceNote[];
  onChangePending: (notes: PendingVoiceNote[]) => void;
  maxDurationSeconds?: number;
  maxSizeMb?: number;
  singleMode?: boolean;
  label?: string;
}

export const VoiceRecorderSection: React.FC<VoiceRecorderSectionProps> = ({
  pendingNotes,
  onChangePending,
  maxDurationSeconds = DEFAULT_MAX_DURATION_SEC,
  maxSizeMb = DEFAULT_MAX_SIZE_MB,
  singleMode = false,
  label = 'Voice Instructions (Optional)',
}) => {
  const [status, setStatus] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState('');
  const [supportsPause, setSupportsPause] = useState(true);
  const [previewPlayingId, setPreviewPlayingId] = useState<string | null>(null);
  const [previewProgress, setPreviewProgress] = useState<Record<string, number>>({});

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const accumulatedSecRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioElsRef = useRef<Record<string, HTMLAudioElement>>({});

  // Live waveform refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const selectedMimeRef = useRef<{ mimeType: string; ext: string }>({ mimeType: 'audio/webm', ext: 'webm' });

  const stopWaveform = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimer();
      stopWaveform();
      stopTracks();
      Object.values(audioElsRef.current).forEach((el) => {
        el.pause();
      });
    };
  }, []);

  const drawWaveform = () => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const render = () => {
      if (!analyserRef.current) return;
      analyserRef.current.getByteTimeDomainData(dataArray);
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#fef2f2';
      ctx.fillRect(0, 0, width, height);

      const barCount = 36;
      const step = Math.max(1, Math.floor(bufferLength / barCount));
      const barWidth = Math.max(2, width / barCount - 2);
      ctx.fillStyle = '#711612';

      for (let i = 0; i < barCount; i++) {
        const v = dataArray[i * step] / 128.0 - 1.0;
        const amp = Math.min(1, Math.abs(v) * 2.8);
        const h = Math.max(4, amp * (height - 6));
        const x = i * (width / barCount) + 1;
        const y = (height - h) / 2;
        ctx.fillRect(x, y, barWidth, h);
      }
      rafRef.current = requestAnimationFrame(render);
    };
    render();
  };

  const startRecording = async () => {
    setError('');
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser or context (requires HTTPS or localhost). Use "Upload Audio File" instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const picked = pickSupportedMimeType();
      selectedMimeRef.current = picked;

      const recorder = picked.mimeType
        ? new MediaRecorder(stream, { mimeType: picked.mimeType })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;
      chunksRef.current = [];
      accumulatedSecRef.current = 0;
      startTimeRef.current = Date.now();
      setElapsedSec(0);
      setSupportsPause(typeof recorder.pause === 'function' && typeof recorder.resume === 'function');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        clearTimer();
        stopWaveform();
        stopTracks();

        const finalMime = recorder.mimeType || picked.mimeType || 'audio/webm';
        const baseMime = finalMime.split(';')[0].trim() || 'audio/webm';
        const ext = baseMime.includes('mp4') ? 'm4a' : baseMime.includes('ogg') ? 'ogg' : picked.ext || 'webm';
        const blob = new Blob(chunksRef.current, { type: baseMime });
        const durationSeconds = Math.max(1, Math.round(accumulatedSecRef.current));

        if (blob.size === 0) {
          setError('No audio was captured. Please try recording again.');
          setStatus('idle');
          return;
        }
        if (blob.size > maxSizeMb * 1024 * 1024) {
          setError(`Recording exceeds the maximum allowed size (${maxSizeMb} MB).`);
          setStatus('idle');
          return;
        }

        const newNote: PendingVoiceNote = {
          tempId: `pvn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          blob,
          previewUrl: URL.createObjectURL(blob),
          mimeType: baseMime,
          filename: `voice-instruction-${Date.now()}.${ext}`,
          durationSeconds,
          sizeBytes: blob.size,
        };
        onChangePending(singleMode ? [newNote] : [...pendingNotes, newNote]);
        setStatus('idle');
        setElapsedSec(0);
      };

      recorder.start(250);
      setStatus('recording');

      // Live waveform analyser (gracefully optional if AudioContext unavailable)
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          analyserRef.current = analyser;
          setTimeout(drawWaveform, 20);
        }
      } catch {
        // Waveform optional
      }

      timerRef.current = window.setInterval(() => {
        const current = accumulatedSecRef.current + (Date.now() - startTimeRef.current) / 1000;
        if (current >= maxDurationSeconds) {
          accumulatedSecRef.current = maxDurationSeconds;
          setElapsedSec(maxDurationSeconds);
          stopRecording();
          return;
        }
        setElapsedSec(current);
      }, 200);
    } catch (err: any) {
      stopTracks();
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setError('Microphone permission was denied. Please allow microphone access in your browser settings, or use "Upload Audio File".');
      } else {
        setError(err?.message || 'Could not start microphone recording. Use "Upload Audio File" instead.');
      }
      setStatus('idle');
    }
  };

  const pauseRecording = () => {
    const r = recorderRef.current;
    if (!r || r.state !== 'recording' || !supportsPause) return;
    r.pause();
    accumulatedSecRef.current += (Date.now() - startTimeRef.current) / 1000;
    clearTimer();
    setStatus('paused');
  };

  const resumeRecording = () => {
    const r = recorderRef.current;
    if (!r || r.state !== 'paused' || !supportsPause) return;
    r.resume();
    startTimeRef.current = Date.now();
    setStatus('recording');
    timerRef.current = window.setInterval(() => {
      const current = accumulatedSecRef.current + (Date.now() - startTimeRef.current) / 1000;
      if (current >= maxDurationSeconds) {
        accumulatedSecRef.current = maxDurationSeconds;
        setElapsedSec(maxDurationSeconds);
        stopRecording();
        return;
      }
      setElapsedSec(current);
    }, 200);
  };

  const stopRecording = () => {
    const r = recorderRef.current;
    if (!r || r.state === 'inactive') return;
    if (status === 'recording') {
      accumulatedSecRef.current += (Date.now() - startTimeRef.current) / 1000;
    }
    r.stop();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError('');
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validExt = /\.(m4a|mp3|wav|webm|ogg|opus|aac|mp4|3gp|flac)$/i.test(file.name);
    if (!file.type.startsWith('audio/') && !validExt) {
      setError('Please select a valid audio file (M4A, MP3, WAV, WebM, OGG, AAC).');
      return;
    }
    if (file.size > maxSizeMb * 1024 * 1024) {
      setError(`Audio file exceeds the maximum allowed size of ${maxSizeMb} MB.`);
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    const probe = new Audio(previewUrl);
    const finishAdd = (dur: number) => {
      if (dur > maxDurationSeconds + 2) {
        URL.revokeObjectURL(previewUrl);
        setError(`Audio file exceeds the maximum allowed duration of ${Math.round(maxDurationSeconds / 60)} minutes.`);
        return;
      }
      const note: PendingVoiceNote = {
        tempId: `pvn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        blob: file,
        previewUrl,
        mimeType: file.type || 'audio/mp4',
        filename: file.name,
        durationSeconds: Number.isFinite(dur) ? Math.max(1, Math.round(dur)) : 0,
        sizeBytes: file.size,
      };
      onChangePending(singleMode ? [note] : [...pendingNotes, note]);
    };

    probe.onloadedmetadata = () => finishAdd(probe.duration);
    probe.onerror = () => finishAdd(0);
  };

  const removeNote = (tempId: string) => {
    const target = pendingNotes.find((n) => n.tempId === tempId);
    if (audioElsRef.current[tempId]) {
      audioElsRef.current[tempId].pause();
      delete audioElsRef.current[tempId];
    }
    if (target) URL.revokeObjectURL(target.previewUrl);
    onChangePending(pendingNotes.filter((n) => n.tempId !== tempId));
    if (previewPlayingId === tempId) setPreviewPlayingId(null);
  };

  const togglePreviewPlay = (note: PendingVoiceNote) => {
    let el = audioElsRef.current[note.tempId];
    if (!el) {
      el = new Audio(note.previewUrl);
      el.ontimeupdate = () => {
        if (el.duration > 0) {
          setPreviewProgress((p) => ({ ...p, [note.tempId]: (el.currentTime / el.duration) * 100 }));
        }
      };
      el.onended = () => {
        setPreviewPlayingId((curr) => (curr === note.tempId ? null : curr));
        setPreviewProgress((p) => ({ ...p, [note.tempId]: 0 }));
      };
      audioElsRef.current[note.tempId] = el;
    }

    if (previewPlayingId === note.tempId) {
      el.pause();
      setPreviewPlayingId(null);
    } else {
      Object.entries(audioElsRef.current).forEach(([id, other]) => {
        if (id !== note.tempId) other.pause();
      });
      el.play().catch(() => setError('Could not play audio preview in this browser.'));
      setPreviewPlayingId(note.tempId);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3" data-testid="voice-recorder-section">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
          <Mic className="w-4 h-4 text-[#711612]" />
          <span>{label}</span>
        </div>
        <span className="text-[10px] font-semibold text-slate-400">
          Max {Math.round(maxDurationSeconds / 60)} min · {maxSizeMb} MB
        </span>
      </div>

      {error && (
        <div role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] font-semibold flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Recorder Controls */}
      {status === 'idle' ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={startRecording}
            data-testid="voice-record-start-btn"
            className="px-3.5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition"
          >
            <Mic className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{pendingNotes.length > 0 && !singleMode ? 'Add Another Voice Note' : 'Record Voice Note'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            data-testid="voice-upload-file-btn"
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Audio File</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.aac"
            className="hidden"
            onChange={handleFileUpload}
          />
        </div>
      ) : (
        <div className="p-3 rounded-xl bg-white border border-red-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${status === 'recording' ? 'bg-red-600 animate-pulse' : 'bg-amber-500'}`} />
              <span className="text-xs font-bold text-slate-800">
                {status === 'recording' ? 'Recording...' : 'Paused'}
              </span>
            </div>
            <span className="font-mono text-xs font-bold text-[#711612]" data-testid="voice-recording-timer">
              {formatSec(elapsedSec)} / {formatSec(maxDurationSeconds)}
            </span>
          </div>

          <canvas
            ref={canvasRef}
            width={340}
            height={36}
            className="w-full h-9 rounded-lg border border-red-100 bg-red-50/40"
          />

          <div className="flex items-center gap-2">
            {supportsPause && (
              <button
                type="button"
                onClick={status === 'recording' ? pauseRecording : resumeRecording}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
              >
                {status === 'recording' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{status === 'recording' ? 'Pause' : 'Resume'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={stopRecording}
              data-testid="voice-record-stop-btn"
              className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Square className="w-3 h-3 fill-white" />
              <span>Stop &amp; Preview</span>
            </button>
          </div>
        </div>
      )}

      {/* Pending Recorded / Uploaded Voice Notes Preview */}
      {pendingNotes.length > 0 && (
        <div className="space-y-2">
          {pendingNotes.map((note, idx) => {
            const isPlaying = previewPlayingId === note.tempId;
            const prog = previewProgress[note.tempId] || 0;
            return (
              <div
                key={note.tempId}
                className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center gap-2.5"
                data-testid="pending-voice-note-item"
              >
                <button
                  type="button"
                  onClick={() => togglePreviewPlay(note)}
                  aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                  className="w-8 h-8 rounded-full bg-[#711612] hover:bg-[#57100d] text-white flex items-center justify-center flex-shrink-0"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                </button>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-slate-800 truncate">
                      Voice Note #{idx + 1} · {formatSec(note.durationSeconds)}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono flex-shrink-0">
                      {(note.sizeBytes / 1024).toFixed(0)} KB
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                    <div className="h-full bg-[#711612] transition-all" style={{ width: `${prog}%` }} />
                  </div>
                </div>
                {singleMode && (
                  <button
                    type="button"
                    onClick={() => { removeNote(note.tempId); startRecording(); }}
                    title="Re-record"
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeNote(note.tempId)}
                  title="Remove recording"
                  aria-label="Remove recording"
                  className="p-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
          {!singleMode && status === 'idle' && (
            <button
              type="button"
              onClick={startRecording}
              className="text-[11px] font-bold text-[#711612] hover:underline inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              <span>Record another voice note</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
