/*
 * Small icons for the machine header's buttons, drawn on a 16 × 16 grid in the button's text colour.
 * They follow the symbolic GTK icons the AXIS Tools tab's toolbar uses (web_tab.py), so the GRBL
 * header and the LinuxCNC toolbar look alike. Decorative: the button text says what it does.
 */
function Svg({ children, ...props }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="btn-icon" {...props}>
      {children}
    </svg>
  );
}

/** Cycle start / Resume (media-playback-start) */
export function PlayIcon() {
  return <Svg><path d="M4.5 2.5v11l9-5.5z" fill="currentColor" stroke="none" /></Svg>;
}

/** Pause (media-playback-pause) */
export function PauseIcon() {
  return <Svg><path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor" stroke="none" /></Svg>;
}

/** Stop (media-playback-stop) */
export function StopIcon() {
  return <Svg><rect x="3" y="3" width="10" height="10" rx="1" fill="currentColor" stroke="none" /></Svg>;
}

/** Send to the machine (document-send): a paper plane */
export function SendIcon() {
  return <Svg><path d="M14.5 1.5l-13 5.5 5 2 2 5z" /><path d="M14.5 1.5l-8 7.5" /></Svg>;
}

/** Back to the tools page (the house, like AXIS's go-home) */
export function HomeIcon() {
  return <Svg><path d="M2 7.5L8 2l6 5.5" /><path d="M3.5 6.5v7h3.5v-4h2v4h3.5v-7" /></Svg>;
}

/** Home the machine's axes ($H): a target with its centre mark */
export function HomingIcon() {
  return <Svg><circle cx="8" cy="8" r="5" /><path d="M8 1v3M8 12v3M1 8h3M12 8h3" /><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" /></Svg>;
}

/** Unlock an alarm: an open padlock */
export function UnlockIcon() {
  return <Svg><rect x="3" y="7.5" width="10" height="7" rx="1" /><path d="M5.5 7.5V5a2.5 2.5 0 0 1 4.9-.7" /></Svg>;
}

/** Warnings and errors: a triangle with an exclamation mark (dialog-warning) */
export function WarnIcon() {
  return <Svg><path d="M8 1.8l6.6 11.7H1.4z" /><path d="M8 6v3.6" /><circle cx="8" cy="11.6" r=".6" fill="currentColor" stroke="none" /></Svg>;
}

/** Connect over USB: a plug */
export function PlugIcon() {
  return <Svg><path d="M6 1.5v3.5M10 1.5v3.5M4 5h8v2.5a4 4 0 0 1-8 0zM8 11.5v3" /></Svg>;
}

/** Disconnect: a plug with a gap */
export function UnplugIcon() {
  return <Svg><path d="M6 1.5v3.5M10 1.5v3.5M4 5h8v2.5a4 4 0 0 1-8 0zM8 11.5v3" /><path d="M2 14L14 2" /></Svg>;
}
