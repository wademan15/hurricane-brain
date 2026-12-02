/**
 * Info mode. One (i) in the shell turns it on; then a tap on anything that carries `data-info`
 * shows what it is, instead of doing what it does. A tap on the (i) again, Escape, or the bubble's
 * close turns it off. Explanations live here, never as paragraphs on the screen.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

interface Bubble { text: string; x: number; y: number; below: boolean }
const Ctx = createContext<{ on: boolean; toggle: () => void }>({ on: false, toggle: () => {} });
export const useInfoMode = () => useContext(Ctx);

export function InfoModeProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false);
  const [bubble, setBubble] = useState<Bubble | null>(null);
  const toggle = useCallback(() => {
    setOn((v) => !v);
    setBubble(null);
  }, []);
  useEffect(() => {
    const r = document.documentElement;
    if (on) r.dataset.info = 'on';
    else delete r.dataset.info;
    if (!on) return;
    const click = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.closest('.info-toggle, .info-bubble')) return;
      const el = t.closest<HTMLElement>('[data-info]');
      e.preventDefault();
      e.stopPropagation();
      if (!el) {
        setBubble({ text: 'Nothing to add here.', x: Math.min(Math.max(16, e.clientX), window.innerWidth - 16), y: e.clientY - 10, below: false });
        setTimeout(() => setBubble((b) => (b && b.text === 'Nothing to add here.' ? null : b)), 1000);
        return;
      }
      const box = el.getBoundingClientRect();
      const below = box.top < window.innerHeight * 0.55;
      setBubble({ text: el.dataset.info ?? '', x: Math.min(Math.max(16, box.left + box.width / 2), window.innerWidth - 16), y: below ? box.bottom + 10 : box.top - 10, below });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOn(false);
        setBubble(null);
      }
    };
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key);
    };
  }, [on]);
  return (
    <Ctx.Provider value={{ on, toggle }}>
      {children}
      {on ? (
        <div className="info-banner" role="status">
          Tap anything to learn what it is
          <button type="button" className="info-toggle info-done" onClick={toggle}>Done</button>
        </div>
      ) : null}
      {on && bubble ? (
        <div className={`info-bubble ${bubble.below ? 'below' : 'above'}`} role="dialog" aria-label="About this" style={{ left: bubble.x, top: bubble.y }}>
          <p>{bubble.text}</p>
        </div>
      ) : null}
    </Ctx.Provider>
  );
}

/** The shell's (i): turns info mode on and off. */
export function InfoToggle() {
  const { on, toggle } = useInfoMode();
  return (
    <button type="button" className="info-toggle" aria-pressed={on} aria-label={on ? 'Leave info mode' : 'Info: tap anything to learn what it is'} onClick={toggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="12" cy="7.6" r="1.3" fill="currentColor" />
        <path d="M12 11v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  );
}
