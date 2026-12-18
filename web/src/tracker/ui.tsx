import { useEffect, type ReactNode } from 'react';

export interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide,
  footer,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
}): ReactNode {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="tt-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`tt-modal${wide ? ' tt-modal-wide' : ''}`} role="dialog" aria-modal="true">
        {(title !== undefined || subtitle !== undefined) && (
          <div className="tt-modal-head">
            <div className="tt-modal-title-wrap">
              <div className="tt-modal-title">{title}</div>
              {subtitle && <div className="tt-modal-subtitle">{subtitle}</div>}
            </div>
            <button type="button" className="tt-icon-btn" onClick={onClose} aria-label="Закрыть">
              <Icon name="close" size={18} />
            </button>
          </div>
        )}
        <div className="tt-modal-body">{children}</div>
        {footer && <div className="tt-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}): ReactNode {
  if (toasts.length === 0) return null;
  return (
    <div className="tt-toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`tt-toast tt-toast-${toast.kind}`}>
          <span>{toast.text}</span>
          <button
            type="button"
            className="tt-toast-x"
            onClick={() => onDismiss(toast.id)}
            aria-label="Скрыть"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

export function Lightbox({
  url,
  caption,
  onClose,
}: {
  url: string;
  caption?: string;
  onClose: () => void;
}): ReactNode {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="tt-overlay tt-lightbox-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="tt-lightbox">
        <button
          type="button"
          className="tt-icon-btn tt-lightbox-close"
          onClick={onClose}
          aria-label="Закрыть"
        >
          <Icon name="close" size={20} />
        </button>
        <img src={url} alt={caption ?? 'Вложение'} />
        {caption && <div className="tt-lightbox-caption">{caption}</div>}
      </div>
    </div>
  );
}

export type IconName =
  | 'close'
  | 'plus'
  | 'robot'
  | 'lock'
  | 'spark'
  | 'paperclip'
  | 'warning'
  | 'copy'
  | 'sun'
  | 'moon'
  | 'external'
  | 'refresh'
  | 'trash'
  | 'check'
  | 'search'
  | 'clock'
  | 'panel'
  | 'chevron'
  | 'send'
  | 'wrench'
  | 'workspace'
  | 'arrow-left';

export function Icon({ name, size = 16 }: { name: IconName; size?: number }): ReactNode {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (name) {
    case 'close':
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'robot':
      return (
        <svg {...common}>
          <rect x="4" y="8" width="16" height="11" rx="3" />
          <path d="M12 4v4M8 13h.01M16 13h.01M9 16h6M2 12v3M22 12v3" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 018 0v3" />
        </svg>
      );
    case 'spark':
      return (
        <svg {...common}>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
        </svg>
      );
    case 'paperclip':
      return (
        <svg {...common}>
          <path d="M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 6" />
        </svg>
      );
    case 'warning':
      return (
        <svg {...common}>
          <path d="M12 4l9 16H3L12 4zM12 10v4M12 17h.01" />
        </svg>
      );
    case 'copy':
      return (
        <svg {...common}>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V6a2 2 0 012-2h9" />
        </svg>
      );
    case 'sun':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      );
    case 'moon':
      return (
        <svg {...common}>
          <path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />
        </svg>
      );
    case 'external':
      return (
        <svg {...common}>
          <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...common}>
          <path d="M20 11a8 8 0 10-2.3 6M20 5v6h-6" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="M5 12l5 5L20 7" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l3 2" />
        </svg>
      );
    case 'panel':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M15 4v16" />
        </svg>
      );
    case 'chevron':
      return (
        <svg {...common}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      );
    case 'send':
      return (
        <svg {...common}>
          <path d="M4 12l16-8-6 16-3-6-7-2z" />
        </svg>
      );
    case 'wrench':
      return (
        <svg {...common}>
          <path d="M14.7 6.3a4 4 0 105.3 5.3l-1.4-2 1.4-1.4-1.4-1.4-1.4 1.4-2-1.4zM13 11l-8 8-2-2 8-8" />
        </svg>
      );
    case 'workspace':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.6" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6" />
        </svg>
      );
    case 'arrow-left':
      return (
        <svg {...common}>
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
      );
    default:
      return null;
  }
}
