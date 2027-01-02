import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { MessageCircle, X } from 'lucide-react';

export function QuestionPopover({ count, ended, children, open, setOpen }: {
  count?: number; ended?: boolean; children: ReactNode; open: boolean; setOpen: (open: boolean) => void;
}) {
  const panelId = useId();
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const badge = count === undefined ? null : <span className="questions-count">{count} {ended ? 'unanswered' : 'new'}</span>;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className="lecturer-question-popover">
    <button ref={trigger} className="questions-trigger" type="button" aria-expanded={open}
      aria-controls={open ? panelId : undefined} onClick={() => { if (open) close(); else setOpen(true); }}>
      <MessageCircle size={18} aria-hidden="true" /> Questions {badge}
    </button>
    {open && <aside id={panelId} className="assistant lec-queue lecturer-questions" aria-labelledby={titleId}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); close(); }
      }}>
      <header>
        <div className="questions-heading">
          <MessageCircle size={18} aria-hidden="true" />
          <h2 id={titleId}>Questions Queue</h2>
        </div>
        <button type="button" aria-label="Close questions" autoFocus onClick={close}><X size={17} aria-hidden="true" /></button>
      </header>
      <div className="lec-list">{children}</div>
    </aside>}
  </div>;
}
