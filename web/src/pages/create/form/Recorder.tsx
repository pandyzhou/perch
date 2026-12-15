import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { trackPlaying } from '../../../lib/audioPlayer';
import { errorText } from '../../../lib/errors';
import { REC_TEXT, micError, recClock, recTitle, stampName, stampTitle, type Recording } from '../../../lib/page';
import { blobToWav } from '../../../lib/wav';
import { Button, Input, Modal, ModalMessage, Row } from '../../../ui';

/** What 「用这段」 hands over: the WAV, its file name, the title typed (may be empty) and its length in seconds. */
export type RecorderResult = Recording & { seconds: number };

type State = 'idle' | 'recording' | 'review';

/** What the engine tells the dialog. */
interface Ui {
  state: (s: State) => void;
  msg: (s: string) => void;
  clock: (s: string) => void;
  level: (percent: number) => void;
  starting: (b: boolean) => void;
  stopping: (b: boolean) => void;
  /** The recording is ready: the address of its WAV and the name it starts with. */
  review: (url: string) => void;
  pause: () => void;
}

const MIC_TYPES = (): { Ctx: typeof AudioContext } => ({
  Ctx: window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext,
});

/**
 * The microphone, the recorder and the conversion of the old dialog (components.js: openRecorder), without any drawing. Every way out
 * ends in `dispose`: the tracks are stopped, the audio context closed, the clock stopped, the recorder's callback cut.
 */
function makeEngine(maxSeconds: number, ui: Ui) {
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let tick: ReturnType<typeof setInterval> | null = null;
  let t0 = 0;
  let wav: Blob | null = null;
  let wavUrl = '';
  let seconds = 0;
  let dead = false;
  let busy = false;

  const releaseMic = (): void => {
    if (tick !== null) clearInterval(tick);
    tick = null;
    if (stream) stream.getTracks().forEach((t) => { t.stop(); });
    stream = null;
    if (ctx) ctx.close().catch(() => undefined);
    ctx = null;
    analyser = null;
  };
  const dropUrl = (): void => {
    if (wavUrl) URL.revokeObjectURL(wavUrl);
    wavUrl = '';
  };
  const dispose = (): void => {
    dead = true;
    releaseMic();
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try { recorder.stop(); } catch { /* stopped already */ }
    }
    ui.pause();
    dropUrl();
  };
  const idle = (): void => {
    ui.pause();
    dropUrl();
    wav = null;
    ui.level(0);
    ui.clock(recClock(0, maxSeconds));
    ui.msg(REC_TEXT.idle);
    ui.state('idle');
  };
  const convert = async (): Promise<void> => {
    ui.stopping(false);
    if (dead) return;
    try {
      const blob = new Blob(chunks, { type: (recorder && recorder.mimeType) || 'audio/webm' });
      const r = await blobToWav(blob, maxSeconds);
      if (dead) return;
      if (!r.seconds) throw new Error(REC_TEXT.empty);
      wav = r.wav;
      seconds = r.seconds;
      wavUrl = URL.createObjectURL(wav);
      ui.review(wavUrl);
      ui.msg(REC_TEXT.done(seconds));
      ui.state('review');
    } catch (e) {
      ui.msg(REC_TEXT.failed(errorText(e)));
      ui.state('idle');
    } finally {
      releaseMic();
    }
  };
  const finishRecording = (): void => {
    if (!recorder || recorder.state === 'inactive') return;
    if (tick !== null) clearInterval(tick);
    tick = null;
    ui.msg(REC_TEXT.working);
    ui.stopping(true);
    recorder.stop(); // onstop converts
    if (stream) stream.getTracks().forEach((t) => { t.stop(); });
    stream = null;
  };
  const begin = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    ui.starting(true);
    try {
      let s: MediaStream;
      try {
        s = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        ui.msg(micError(e && typeof e === 'object' ? (e as { name?: unknown }).name : undefined));
        return;
      }
      if (dead) { s.getTracks().forEach((t) => { t.stop(); }); return; }
      stream = s;
      ctx = new (MIC_TYPES().Ctx)();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      chunks = [];
      const rec = new MediaRecorder(stream);
      recorder = rec;
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = () => { void convert(); };
      rec.start(250);
      t0 = performance.now();
      const data = new Float32Array(analyser.fftSize);
      tick = setInterval(() => {
        const el = (performance.now() - t0) / 1000;
        ui.clock(recClock(el, maxSeconds));
        if (analyser) {
          analyser.getFloatTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += (data[i] as number) * (data[i] as number);
          ui.level(Math.min(100, Math.sqrt(sum / data.length) * 300));
        }
        if (el >= maxSeconds) finishRecording();
      }, 80);
      ui.msg(REC_TEXT.recording);
      ui.state('recording');
    } finally {
      busy = false;
      ui.starting(false);
    }
  };
  return {
    begin,
    idle,
    stop: finishRecording,
    dispose,
    /** A dialog that mounts again (StrictMode's second run) is alive again. */
    revive: (): void => { dead = false; },
    /** The result for 「用这段」, or null while there is no recording. */
    take: (title: string): RecorderResult | null => (wav ? { blob: wav, filename: stampName(new Date()), title: recTitle(title), seconds } : null),
  };
}

const MSG = 'muted text-muted font-bold';

/** The dialog 「录音」: asks for the microphone, records with a clock and a level meter, then lets the person listen, 重录 or 用这段. */
function Recorder({ maxSeconds, onUse, onClose }: { maxSeconds: number; onUse: (r: RecorderResult) => void; onClose: () => void }) {
  const [state, setState] = useState<State>('idle');
  const [msg, setMsg] = useState<string>(REC_TEXT.idle);
  const [clock, setClock] = useState(recClock(0, maxSeconds));
  const [level, setLevel] = useState(0);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const player = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<ReturnType<typeof makeEngine> | null>(null);
  engineRef.current ??= makeEngine(maxSeconds, {
    state: setState,
    msg: setMsg,
    clock: setClock,
    level: setLevel,
    starting: setStarting,
    stopping: setStopping,
    review: (u) => { setUrl(u); setName(stampTitle(new Date())); },
    pause: () => { player.current?.pause(); },
  });
  const engine = engineRef.current;

  // the microphone is let go however the dialog goes away
  useEffect(() => {
    engine.revive();
    return () => { engine.dispose(); };
  }, [engine]);
  // one sound at a time in the whole panel: the preview is one of them
  useEffect(() => {
    const a = player.current;
    if (!a) return undefined;
    const untrack = trackPlaying(a);
    return () => { a.pause(); untrack(); };
  }, [state]);

  const close = (): void => { engine.dispose(); onClose(); };
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const out = engine.take(name);
    if (!out) return;
    engine.dispose();
    onClose();
    onUse(out);
  };
  const review = state === 'review';
  return (
    <Modal
      title="录音"
      onClose={close}
      className="max-w-[460px]!"
      initialFocus={(box) => box.querySelector<HTMLElement>('[data-rec=start]')}
    >
      <form data-part="recorder" data-state={state} onSubmit={submit}>
        <ModalMessage data-rec="msg" className={MSG}>{msg}</ModalMessage>
        {!review && (
          <div data-part="recorder-live" className="gen-rec-live grid gap-2.5 mt-1.5 mb-3.5">
            <div data-part="recorder-meter" className="gen-rec-meter h-4 bg-(--meter-track) border-3 border-ink overflow-hidden">
              <div data-part="recorder-level" style={{ width: `${level}%` }} className="gen-rec-level h-full bg-mint transition-[width] duration-[80ms] ease-linear" />
            </div>
            <div data-part="recorder-timer" className="gen-rec-timer font-mono text-[22px] font-black text-center [font-variant-numeric:tabular-nums]">{clock}</div>
          </div>
        )}
        {review && (
          <div data-part="recorder-review" className="gen-rec-review grid gap-3 mt-1.5 mb-3.5">
            <audio ref={player} controls src={url || undefined} className="w-full" />
            <label className="block mb-4 text-[12px] tracking-[.06em] uppercase">
              {REC_TEXT.namePlaceholder}
              <Input
                type="text"
                data-rec="name"
                maxLength={80}
                placeholder={REC_TEXT.namePlaceholder}
                value={name}
                onChange={(e) => { setName(e.target.value); }}
                className="mt-0.5 mb-1.5 normal-case tracking-normal"
              />
            </label>
          </div>
        )}
        <Row end>
          <Button type="button" onClick={close}>取消</Button>
          {state === 'idle' && <Button type="button" variant="primary" data-rec="start" disabled={starting} onClick={() => { void engine.begin(); }}>开始录音</Button>}
          {state === 'recording' && <Button type="button" variant="primary" data-rec="stop" disabled={stopping} onClick={engine.stop}>停止</Button>}
          {review && <Button type="button" data-rec="redo" onClick={engine.idle}>重录</Button>}
          {review && <Button type="submit" variant="primary" data-rec="use">用这段</Button>}
        </Row>
      </form>
    </Modal>
  );
}

/**
 * Open the dialog 「录音」 (the old openRecorder): `maxSeconds` is the longest recording (it stops by itself there); `onUse` gets the mono
 * WAV once the person chose 用这段. The dialog has a root of its own, so no page has to carry a host for it.
 */
export function openRecorder(maxSeconds: number, onUse: (r: RecorderResult) => void): void {
  const host = document.createElement('div');
  host.dataset['part'] = 'recorder-host';
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = (): void => {
    setTimeout(() => { root.unmount(); host.remove(); }, 0);
  };
  root.render(<Recorder maxSeconds={maxSeconds} onUse={onUse} onClose={close} />);
}
