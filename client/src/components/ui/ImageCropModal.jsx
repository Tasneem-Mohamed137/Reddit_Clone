import { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';

/**
 * Lightweight, zero-dependency interactive crop & zoom modal for avatars/icons/banners.
 * Exports a cropped JPEG/PNG File via `onConfirm(file)`.
 */
export default function ImageCropModal({ file, aspect = 1, round = true, onCancel, onConfirm }) {
  const [src, setSrc] = useState(null);
  const [imgSize, setImgSize] = useState({ w: 1, h: 1 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const imgRef = useRef(null);

  const boxW = aspect >= 1 ? 280 : Math.round(280 * aspect);
  const boxH = aspect >= 1 ? Math.round(280 / aspect) : 280;

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const onLoad = (e) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    setImgSize({ w, h });
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  // Scale so the image always covers the crop box at zoom = 1.
  const baseScale = Math.max(boxW / imgSize.w, boxH / imgSize.h);
  const scale = baseScale * zoom;
  const drawW = imgSize.w * scale;
  const drawH = imgSize.h * scale;

  const clampOffset = (x, y, s = scale) => {
    const maxX = Math.max(0, (imgSize.w * s - boxW) / 2);
    const maxY = Math.max(0, (imgSize.h * s - boxH) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  };

  const handlePointerMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragStart.current.x;
    const dy = e.clientY - dragStart.current.y;
    setOffset(clampOffset(dragStart.current.ox + dx, dragStart.current.oy + dy));
  };

  const handlePointerUp = () => setDragging(false);

  const handleZoom = (nextZoom) => {
    const clamped = Math.max(1, Math.min(3, nextZoom));
    setZoom(clamped);
    setOffset((o) => clampOffset(o.x, o.y, baseScale * clamped));
  };

  const confirm = () => {
    const img = imgRef.current;
    if (!img) return;
    const outW = aspect >= 1 ? 512 : Math.round(512 * aspect);
    const outH = aspect >= 1 ? Math.round(512 / aspect) : 512;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imgLeft = boxW / 2 - drawW / 2 + offset.x;
    const imgTop = boxH / 2 - drawH / 2 + offset.y;
    const sx = (0 - imgLeft) / scale;
    const sy = (0 - imgTop) / scale;
    const sw = boxW / scale;
    const sh = boxH / scale;

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const cropped = new File([blob], file.name || 'cropped.jpg', { type: mime });
        onConfirm(cropped);
      },
      mime,
      0.92,
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onCancel}>
      <div className="w-full max-w-sm rounded-2xl bg-card p-4 shadow-2xl ring-1 ring-line" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">Crop image</h2>
          <button type="button" onClick={onCancel} className="rounded-full p-1 hover:bg-hover" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="flex justify-center">
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{ width: boxW, height: boxH }}
            className={`relative cursor-grab overflow-hidden bg-black touch-none select-none active:cursor-grabbing ${
              round ? 'rounded-full' : 'rounded-xl'
            } ring-2 ring-white/40`}
          >
            {src && (
              <img
                ref={imgRef}
                src={src}
                alt=""
                onLoad={onLoad}
                draggable={false}
                style={{
                  width: drawW,
                  height: drawH,
                  left: boxW / 2 - drawW / 2 + offset.x,
                  top: boxH / 2 - drawH / 2 + offset.y,
                }}
                className="pointer-events-none absolute max-w-none"
              />
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-3 px-2">
          <button type="button" onClick={() => handleZoom(zoom - 0.2)} className="rounded-full p-1.5 hover:bg-hover" aria-label="Zoom out">
            <ZoomOut size={16} />
          </button>
          <input
            type="range"
            min="1"
            max="3"
            step="0.05"
            value={zoom}
            onChange={(e) => handleZoom(Number(e.target.value))}
            className="flex-1 accent-brand"
            aria-label="Zoom"
          />
          <button type="button" onClick={() => handleZoom(zoom + 0.2)} className="rounded-full p-1.5 hover:bg-hover" aria-label="Zoom in">
            <ZoomIn size={16} />
          </button>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="h-9 rounded-full px-4 text-sm font-semibold hover:bg-hover">
            Cancel
          </button>
          <button type="button" onClick={confirm} className="h-9 rounded-full bg-btn px-5 text-sm font-semibold text-white hover:opacity-90">
            Crop & Upload
          </button>
        </div>
      </div>
    </div>
  );
}
