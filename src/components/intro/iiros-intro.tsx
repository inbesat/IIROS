"use client";

import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";

import { markIntroDone } from "./intro-state.ts";

type Phase = "enter" | "expand" | "exit";

const ACRONYM = "IIROS".split("");
const WORDS = ["Is", "It", "Really", "Opensource?"];
const SOUND = "/audio/iiros-intro-beep.mp3";
// Offsets in ms from the moment playback starts.
const EXPAND_AT = 820;
const EXIT_AT = 2650;
const EXIT_MS = 580;
const VOLUME = 0.65;

type Control = {
  sound: HTMLAudioElement;
  timers: number[];
  started: boolean;
  exiting: boolean;
  start: () => void;
};

/**
 * Brand curtain shown once per full page load over the supplied gradient film: "IIROS" unfolds into
 * "Is It Really Opensource?". Browsers block sound before the first interaction, so when autoplay is
 * refused the film keeps looping and the curtain waits for a click or key press that starts the beep.
 * Reduced motion skips it entirely.
 */
export function IirosIntro() {
  // Rendered from the first paint; CSS hides it under reduced motion and when scripting is off.
  const [active, setActive] = useState(true);
  const [phase, setPhase] = useState<Phase>("enter");
  const [waiting, setWaiting] = useState(false);
  const control = useRef<Control | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const finish = useCallback(() => {
    const ctrl = control.current;
    if (ctrl) {
      ctrl.timers.forEach(id => window.clearTimeout(id));
      ctrl.timers = [];
      ctrl.sound.pause();
    }
    document.documentElement.classList.remove("iiros-intro-open");
    document.documentElement.style.removeProperty("--iiros-gutter");
    markIntroDone();
    setActive(false);
  }, []);

  const skip = useCallback(() => {
    const ctrl = control.current;
    if (!ctrl || ctrl.exiting) return;
    ctrl.exiting = true;
    ctrl.timers.forEach(id => window.clearTimeout(id));
    ctrl.timers = [];
    ctrl.sound.pause();
    setWaiting(false);
    setPhase("exit");
    markIntroDone();
    ctrl.timers.push(window.setTimeout(finish, EXIT_MS + 40));
  }, [finish]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { markIntroDone(); return; }
    let disposed = false;
    const sound = new Audio(SOUND);
    sound.preload = "auto";
    sound.volume = VOLUME;

    const video = videoRef.current;
    const ctrl: Control = { sound, timers: [], started: false, exiting: false, start: () => {} };
    const later = (fn: () => void, ms: number) => {
      ctrl.timers.push(window.setTimeout(() => { if (!disposed) fn(); }, ms));
    };
    const run = () => {
      if (disposed || ctrl.started) return;
      ctrl.started = true;
      setWaiting(false);
      // The film loops while waiting for a gesture; once the beep starts, begin it again so both are in step.
      if (video) {
        try { video.currentTime = 0; } catch { /* not seekable until metadata has loaded */ }
        void video.play().catch(() => {});
      }
      later(() => setPhase("expand"), EXPAND_AT);
      // The page starts revealing itself as the curtain begins to lift.
      later(() => { setPhase("exit"); markIntroDone(); }, EXIT_AT);
      later(() => { ctrl.exiting = true; finish(); }, EXIT_AT + EXIT_MS);
    };
    // Called by the first click or key press when autoplay was refused. That gesture unlocks sound.
    const start = () => {
      if (disposed || ctrl.started) return;
      sound.currentTime = 0;
      void sound.play().catch(() => {});
      run();
    };
    ctrl.start = start;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { skip(); return; }
      if (event.key === "Tab" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(".iiros-intro-skip")) return;
      if (ctrl.started) skip(); else start();
    };

    control.current = ctrl;
    // Measure the reserved scrollbar gutter before releasing it, so the page underneath keeps the same width.
    // A fixed element spanning left to right sits inside the page's reserved gutter; the window includes it.
    const root = document.documentElement;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;inset:0 0 auto 0;height:0;visibility:hidden;pointer-events:none";
    document.body.appendChild(probe);
    const gutter = Math.max(0, window.innerWidth - probe.getBoundingClientRect().width);
    probe.remove();
    root.style.setProperty("--iiros-gutter", `${gutter}px`);
    root.classList.add("iiros-intro-open");
    // The film is muted, so it can loop from the first paint even when sound waits for a gesture.
    if (video) {
      video.muted = true;
      void video.play().catch(() => {});
    }
    void sound.play().then(run, () => { if (!disposed) setWaiting(true); });
    window.addEventListener("keydown", onKeyDown);

    return () => {
      disposed = true;
      window.removeEventListener("keydown", onKeyDown);
      ctrl.timers.forEach(id => window.clearTimeout(id));
      sound.pause();
      video?.pause();
      root.classList.remove("iiros-intro-open");
      root.style.removeProperty("--iiros-gutter");
      if (control.current === ctrl) control.current = null;
    };
  }, [finish, skip]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const ctrl = control.current;
    if (!ctrl || ctrl.exiting) return;
    if (event.target instanceof Element && event.target.closest(".iiros-intro-skip")) return;
    if (!ctrl.started) ctrl.start();
    else skip();
  }

  if (!active) return null;

  return (
    <div className="iiros-intro" data-phase={phase} onPointerDown={onPointerDown}>
      <div className="iiros-intro-backdrop" aria-hidden="true">
        <video ref={videoRef} className="iiros-intro-video" poster="/video/iiros-intro-waves-poster.jpg"
          preload="none" muted loop playsInline tabIndex={-1} disablePictureInPicture>
          <source src="/video/iiros-intro-waves.mp4" type="video/mp4" />
        </video>
      </div>
      <div className="iiros-intro-stage">
        <div className="iiros-intro-lockup" aria-hidden="true">
          <p className="iiros-intro-acronym">
            {ACRONYM.map((letter, i) => (
              <span key={i} style={{ "--i": i } as CSSProperties}>{letter}</span>
            ))}
          </p>
          <p className="iiros-intro-phrase">
            {WORDS.map((word, i) => (
              <span key={word} className="iiros-intro-mask">
                <span className="iiros-intro-word" style={{ "--i": i } as CSSProperties}>{word}</span>
              </span>
            ))}
          </p>
        </div>
        <span className="iiros-intro-rule" aria-hidden="true" />
        <p className="iiros-intro-hint" role="status">
          {waiting && phase !== "exit" ? "Click or press any key to play" : ""}
        </p>
      </div>
      <button type="button" className="iiros-intro-skip" onClick={skip}>Skip intro</button>
    </div>
  );
}
