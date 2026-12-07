'use client';

import { useEffect } from 'react';
import { X } from 'lucide-react';
import styles from './Modal.module.css';

let openModalCount = 0;

export default function Modal({
  isOpen,
  onClose,
  title,
  titleIcon,
  children,
  footer,
  large = false,
  disableClose = false,
}) {
  useEffect(() => {
    if (!isOpen) return;
    openModalCount += 1;
    document.body.style.overflow = 'hidden';
    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = '';
      }
    };
  }, [isOpen]);

  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape' && !disableClose) {
        onClose?.();
      }
    };
    if (isOpen) window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose, disableClose]);

  if (!isOpen) return null;

  return (
    <div
      className={styles.overlay}
      onClick={() => {
        if (!disableClose) onClose?.();
      }}
    >
      <div
        className={`${styles.modal} ${large ? styles.modalLarge : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.title}>
            {titleIcon && <div className={styles.titleIcon}>{titleIcon}</div>}
            {title}
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Yopish"
            disabled={disableClose}
            onClick={() => {
              if (!disableClose) onClose?.();
            }}
          >
            <X size={18} />
          </button>
        </div>
        <div className={styles.body}>{children}</div>
        {footer && <div className={styles.footer}>{footer}</div>}
      </div>
    </div>
  );
}
