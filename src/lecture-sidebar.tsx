import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { History, Plus, X } from 'lucide-react';

export type LectureLibraryPanel = 'new-lecture' | 'history';
export type LectureSidebarControl = {
  newLecture: HTMLElement | null;
  history: HTMLElement | null;
  active: LectureLibraryPanel | null;
  setOpen: (panel: LectureLibraryPanel, open: boolean) => void;
};

function SidebarPopover({ panel, title, open, setOpen, children }: {
  panel: LectureLibraryPanel; title: string; open: boolean; setOpen: (open: boolean) => void; children: ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const Icon = panel === 'new-lecture' ? Plus : History;
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return <>
    <button ref={trigger} className="lec-nav lecture-sidebar-trigger" type="button" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => { if (open) close(); else setOpen(true); }}>
      <Icon size={15} aria-hidden="true" /> {title}
    </button>
    {open && <aside id={id} className="lecture-panel lecture-sidebar-popover" aria-labelledby={`${id}-title`}
      onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); close(); } }}>
      <header className="lecture-panel-header">
        <h2 id={`${id}-title`}>{title}</h2>
        <button className="lecture-icon-button" type="button" aria-label={`Close ${title}`} onClick={close}><X size={17} aria-hidden="true" /></button>
      </header>
      {children}
    </aside>}
  </>;
}

export function LectureSidebarPopovers({ sidebar, create, history, error }: {
  sidebar: LectureSidebarControl; create: ReactNode; history: ReactNode; error?: string;
}) {
  const feedback = error && <p role="alert" className="lecture-panel-feedback">{error}</p>;
  return <>
    {sidebar.newLecture && createPortal(<SidebarPopover panel="new-lecture" title="New Lecture" open={sidebar.active === 'new-lecture'}
      setOpen={open => sidebar.setOpen('new-lecture', open)}>{feedback}{create}</SidebarPopover>, sidebar.newLecture)}
    {sidebar.history && createPortal(<SidebarPopover panel="history" title="History" open={sidebar.active === 'history'}
      setOpen={open => sidebar.setOpen('history', open)}>{feedback}{history}</SidebarPopover>, sidebar.history)}
  </>;
}
