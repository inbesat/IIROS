/** Two releases side by side, and the second one has a piece out of place. src/app/icon.svg draws the same mark. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="15" fill="var(--color-accent)" />
      <path fill="var(--color-page)" d="M14 13h13v38H14zM33 13h13v21H33zM39 38h13v13H39z" />
    </svg>
  );
}

export function Brand({ className = "" }: { className?: string }) {
  return (
    <p className={"brand " + className} title="Is It Really Opensource?">
      <LogoMark />
      IIROS
    </p>
  );
}
