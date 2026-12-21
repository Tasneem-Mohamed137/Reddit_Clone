import { Snoo } from './Logo';

/** Reddit-style pulsing orange Snoo loading indicator. */
export default function SnooLoader({ label = 'Loading...', size = 40, compact = false }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 text-muted ${compact ? 'py-6' : 'py-14'}`} role="status" aria-live="polite">
      <div className="relative flex items-center justify-center">
        <span className="absolute h-full w-full scale-125 animate-ping rounded-full bg-brand/25" />
        <div className="animate-bounce">
          <Snoo size={size} />
        </div>
      </div>
      {label && <span className="text-xs font-medium">{label}</span>}
    </div>
  );
}
