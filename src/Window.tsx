import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

export type WindowVariant = 'default' | 'alert' | 'winamp';

export interface WindowFrameStyle {
  borderColor?: string;
  background?: string;
  headerBg?: string;
  headerBorder?: string;
  headerColor?: string;
}

export interface WindowProps {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  zIndex: number;
  active?: boolean;
  flush?: boolean;
  variant?: WindowVariant;
  frameStyle?: WindowFrameStyle;
  onFocus: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onClose?: (id: string) => void;
  onMinimize?: (id: string) => void;
  children: ComponentChildren;
}

export function Window({
  id,
  title,
  x,
  y,
  width,
  zIndex,
  active,
  flush,
  variant = 'default',
  frameStyle,
  onFocus,
  onMove,
  onClose,
  onMinimize,
  children,
}: WindowProps) {
  const dragRef = useRef<{ ox: number; oy: number } | null>(null);

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const nx = Math.max(4, Math.min(window.innerWidth - 120, e.clientX - d.ox));
      const ny = Math.max(4, Math.min(window.innerHeight - 80, e.clientY - d.oy));
      onMove(id, nx, ny);
    };
    const handleUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [id, onMove]);

  return (
    <section
      id={`win-${id}`}
      className={`os-window os-window-${variant} ${active ? 'os-window-active' : ''}`}
      role="region"
      aria-label={title}
      style={{
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        zIndex,
        ...(frameStyle?.borderColor ? { borderColor: frameStyle.borderColor } : {}),
        ...(frameStyle?.background ? { background: frameStyle.background } : {}),
      }}
      onPointerDown={() => onFocus(id)}
    >
      <header
        className="os-titlebar"
        style={{
          ...(frameStyle?.headerBg ? { background: frameStyle.headerBg } : {}),
          ...(frameStyle?.headerBorder ? { borderBottomColor: frameStyle.headerBorder } : {}),
          ...(frameStyle?.headerColor ? { color: frameStyle.headerColor } : {}),
        }}
        onPointerDown={(e) => {
          if (window.innerWidth < 768) return;
          if ((e.target as HTMLElement).closest('button')) return;
          onFocus(id);
          dragRef.current = { ox: e.clientX - x, oy: e.clientY - y };
        }}
      >
        <span className="os-title-text">{title}</span>
        <div className="os-title-btns">
          {onMinimize && (
            <button
              type="button"
              className="os-btn"
              aria-label={`Minimize ${title}`}
              onClick={() => onMinimize(id)}
            >
              _
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="os-btn os-btn-close"
              aria-label={`Close ${title}`}
              onClick={() => onClose(id)}
            >
              x
            </button>
          )}
        </div>
      </header>
      <div className={`os-window-body ${flush ? 'os-window-body-flush' : ''}`}>{children}</div>
    </section>
  );
}
