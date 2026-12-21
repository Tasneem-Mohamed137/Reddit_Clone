import { useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, ImageOff, ShieldAlert } from 'lucide-react';
import { isVideoUrl } from '../../utils/format';
import Lightbox from '../ui/Lightbox';

// Rounded media box preserving natural aspect ratios for both portrait & landscape images/videos.
// NSFW / Spoiler posts show an explicit sensitive-content disclaimer requiring acceptance to reveal.
export default function PostMedia({ urls, tags = [] }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(() => new Set());
  const [revealed, setRevealed] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [lightbox, setLightbox] = useState(null); // index inside `images`, or null
  if (!urls?.length) return null;

  const current = Math.min(index, urls.length - 1); // the list can shrink after an edit
  const url = urls[current];
  const video = isVideoUrl(url);
  const broken = failed.has(url);
  const isNsfw = tags.includes('nsfw');
  const isSpoiler = tags.includes('spoiler');
  const covered = (isNsfw || isSpoiler) && !revealed;
  const images = urls.filter((u) => !isVideoUrl(u)); // the lightbox shows pictures only
  const markFailed = () => setFailed((set) => new Set(set).add(url));
  const go = (delta) => () => setIndex((i) => (Math.min(i, urls.length - 1) + delta + urls.length) % urls.length);
  const arrow = 'absolute top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80';

  if (covered && declined) {
    return (
      <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-line bg-input/50 px-4 py-3 text-xs text-muted">
        <span className="flex items-center gap-2">
          <EyeOff size={16} />
          Sensitive {isNsfw ? 'NSFW' : 'spoiler'} media kept hidden.
        </span>
        <button
          type="button"
          onClick={() => setDeclined(false)}
          className="shrink-0 font-semibold text-link hover:underline"
        >
          Review disclaimer
        </button>
      </div>
    );
  }

  return (
    <div className="relative mt-3 flex justify-center overflow-hidden rounded-2xl bg-black/90">
      {broken ? (
        <div className="relative flex h-44 w-full flex-col items-center justify-center gap-2 text-sm text-muted">
          <ImageOff size={32} /> Could not load this {video ? 'video' : 'image'}
        </div>
      ) : video ? (
        <video
          key={url}
          src={url}
          controls={!covered}
          playsInline
          preload="metadata"
          onError={markFailed}
          className={`relative block h-auto max-h-[min(75vh,680px)] w-auto max-w-full object-contain ${
            covered ? 'min-h-[200px] w-full scale-105 opacity-20 blur-2xl pointer-events-none' : ''
          }`}
        />
      ) : (
        <img
          key={url}
          src={url}
          alt=""
          onError={markFailed}
          onClick={() => !covered && setLightbox(images.indexOf(url))}
          className={`relative block h-auto max-h-[min(75vh,680px)] w-auto max-w-full object-contain ${
            covered ? 'min-h-[200px] max-h-[260px] w-full scale-105 opacity-25 blur-2xl pointer-events-none' : 'cursor-zoom-in'
          }`}
        />
      )}

      {!covered && urls.length > 1 && (
        <>
          <button onClick={go(-1)} className={`${arrow} left-2`} aria-label="Previous"><ChevronLeft size={20} /></button>
          <button onClick={go(1)} className={`${arrow} right-2`} aria-label="Next"><ChevronRight size={20} /></button>
          <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white">
            {current + 1}/{urls.length}
          </span>
        </>
      )}

      {covered && (
        <div className="absolute inset-0 z-10 flex min-h-[200px] flex-col items-center justify-center gap-2.5 bg-black/65 px-4 text-center backdrop-blur-md">
          <ShieldAlert size={26} className={isNsfw ? 'text-danger' : 'text-brand'} />
          <div className="text-sm font-bold text-white">
            {isNsfw ? 'Sensitive Content Warning (NSFW)' : 'Spoiler Warning'}
          </div>
          <p className="max-w-xs text-xs text-white/80">
            {isNsfw
              ? 'This media may contain sensitive or mature content. Do you want to view it?'
              : 'This media is marked as a spoiler. Do you want to reveal it?'}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setDeclined(true)}
              className="h-8 rounded-full border border-white/30 px-4 text-xs font-semibold text-white hover:bg-white/10"
            >
              No, keep hidden
            </button>
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className={`h-8 rounded-full px-4 text-xs font-semibold text-white hover:opacity-90 ${
                isNsfw ? 'bg-danger' : 'bg-brand'
              }`}
            >
              Yes, view content
            </button>
          </div>
        </div>
      )}

      {lightbox !== null && <Lightbox urls={images} index={lightbox} onChange={setLightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}
