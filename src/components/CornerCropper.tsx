import { useEffect, useRef, useState } from 'react';
import { clamp, isConvexQuad, type Point, type QuadCorners } from '../lib/scannerEngine';

interface CornerCropperProps {
  imageUrl: string;
  corners: QuadCorners;
  onChange: (next: QuadCorners) => void;
}

const CORNER_LABELS = ['Kiri Atas', 'Kanan Atas', 'Kanan Bawah', 'Kiri Bawah'];

function lerpPoint(a: Point, b: Point, t: number): Point {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

export function CornerCropper({ imageUrl, corners, onChange }: CornerCropperProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);

  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    const updateRect = () => {
      const el = imgRef.current;
      if (!el) return;
      setImgSize({ w: el.clientWidth, h: el.clientHeight });
    };

    updateRect();
    const observer = new ResizeObserver(updateRect);
    if (imgRef.current) observer.observe(imgRef.current);
    window.addEventListener('resize', updateRect);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateRect);
    };
  }, [imageUrl]);

  // Draw zoomed magnifier loupe around active corner while dragging
  useEffect(() => {
    if (activeIndex === null) return;
    const canvas = loupeCanvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !img.naturalWidth || !img.naturalHeight) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const pt = corners[activeIndex];
    const srcX = pt.x * img.naturalWidth;
    const srcY = pt.y * img.naturalHeight;
    const zoomSpan = Math.min(img.naturalWidth, img.naturalHeight) * 0.16;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      img,
      srcX - zoomSpan / 2,
      srcY - zoomSpan / 2,
      zoomSpan,
      zoomSpan,
      0,
      0,
      size,
      size,
    );

    // Crosshair reticle
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 5, 0, Math.PI * 2);
    ctx.stroke();
  }, [activeIndex, corners]);

  const updateCornerFromPointer = (index: number, clientX: number, clientY: number) => {
    const el = imgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((clientY - rect.top) / rect.height, 0, 1);

    const candidate: QuadCorners = [
      { ...corners[0] },
      { ...corners[1] },
      { ...corners[2] },
      { ...corners[3] },
    ];
    candidate[index] = { x: nx, y: ny };

    if (isConvexQuad(candidate)) {
      onChange(candidate);
    }
  };

  const handlePointerDown = (index: number, e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveIndex(index);
    updateCornerFromPointer(index, e.clientX, e.clientY);
  };

  const handlePointerMove = (index: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (activeIndex !== index) return;
    e.preventDefault();
    updateCornerFromPointer(index, e.clientX, e.clientY);
  };

  const handlePointerUp = (index: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (activeIndex !== index) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setActiveIndex(null);
  };

  const w = imgSize.w;
  const h = imgSize.h;
  const pxPts = corners.map((p) => ({ x: p.x * w, y: p.y * h }));
  const polyString = pxPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // Even-odd path dims area outside selected quad
  const maskPath =
    w > 0 && h > 0
      ? `M 0 0 H ${w} V ${h} H 0 Z M ${pxPts[0].x} ${pxPts[0].y} L ${pxPts[1].x} ${pxPts[1].y} L ${pxPts[2].x} ${pxPts[2].y} L ${pxPts[3].x} ${pxPts[3].y} Z`
      : '';

  // Alignment 3x3 grid lines inside quad
  const gridLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  if (w > 0 && h > 0) {
    for (const t of [1 / 3, 2 / 3]) {
      const top = lerpPoint(pxPts[0], pxPts[1], t);
      const bot = lerpPoint(pxPts[3], pxPts[2], t);
      gridLines.push({ x1: top.x, y1: top.y, x2: bot.x, y2: bot.y });

      const left = lerpPoint(pxPts[0], pxPts[3], t);
      const right = lerpPoint(pxPts[1], pxPts[2], t);
      gridLines.push({ x1: left.x, y1: left.y, x2: right.x, y2: right.y });
    }
  }

  // Position magnifier loupe on the opposite side of active corner
  const loupeRight = activeIndex !== null && corners[activeIndex].x < 0.5;

  return (
    <div ref={stageRef} className="cropper-stage">
      <div className="cropper-image-wrap">
        <img
          ref={imgRef}
          src={imageUrl}
          alt="Pratinjau dokumen untuk potong sudut"
          className="cropper-image"
          draggable={false}
          onLoad={(e) => {
            setImgSize({ w: e.currentTarget.clientWidth, h: e.currentTarget.clientHeight });
          }}
        />

        {w > 0 && h > 0 && (
          <svg
            className="cropper-svg"
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            aria-hidden="true"
          >
            <path d={maskPath} fill="rgba(15, 23, 42, 0.56)" fillRule="evenodd" />
            {gridLines.map((line, i) => (
              <line
                key={i}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke="rgba(56, 189, 248, 0.45)"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            ))}
            <polygon
              points={polyString}
              fill="none"
              stroke="#38bdf8"
              strokeWidth={2.5}
              strokeLinejoin="round"
            />
          </svg>
        )}

        {w > 0 &&
          h > 0 &&
          pxPts.map((pt, idx) => (
            <button
              key={idx}
              type="button"
              className={`cropper-handle ${activeIndex === idx ? 'active' : ''}`}
              style={{ left: `${pt.x}px`, top: `${pt.y}px` }}
              aria-label={`Geser sudut ${CORNER_LABELS[idx]}`}
              onPointerDown={(e) => handlePointerDown(idx, e)}
              onPointerMove={(e) => handlePointerMove(idx, e)}
              onPointerUp={(e) => handlePointerUp(idx, e)}
              onPointerCancel={(e) => handlePointerUp(idx, e)}
            />
          ))}
      </div>

      {activeIndex !== null && (
        <div className={`cropper-loupe ${loupeRight ? 'right' : 'left'}`} aria-hidden="true">
          <canvas ref={loupeCanvasRef} width={116} height={116} />
          <span className="cropper-loupe-label">{CORNER_LABELS[activeIndex]}</span>
        </div>
      )}
    </div>
  );
}
