import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUp, MessageCircleQuestionMark, X } from 'lucide-react';
import '@fontsource/instrument-serif';

export function AskLecturer({ slide, onClose }: { slide?: number; onClose: () => void }) {
  const [items, setItems] = useState([{ id: 1, slide: 7, time: '10:34 AM', text: 'Apa maksud dari preorder, inorder, dan postorder?', name: 'Anonymous Student' }]);
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(true);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim()) return;
    const time = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    setItems([{ id: Date.now(), slide: slide ?? 1, time, text: text.trim(), name: anonymous ? 'Anonymous Student' : 'You' }, ...items]);
    setText('');
  }

  return <aside className="assistant" aria-label="Ask lecturer">
    <header>
      <div><h1>Ask Lecturer</h1>
        <label><input type="checkbox" checked={anonymous} onChange={e => setAnonymous(e.target.checked)} /> Ask anonymously</label></div>
      <button type="button" aria-label="Close" onClick={onClose}><X size={18} /></button>
    </header>
    <span className="chip">Slide {String(slide ?? 1).padStart(2, '0')}</span>
    <form onSubmit={send}>
      <textarea aria-label="Question for the lecturer" rows={1} maxLength={300} placeholder="Ask about this slide…" value={text} onChange={e => setText(e.target.value)} />
      <button type="submit" aria-label="Send" disabled={!text.trim()}><ArrowUp size={18} /></button>
    </form>
    <div className="assistant-body">
      <div className="queue-title">
        <span><MessageCircleQuestionMark size={16} color="#ffffff" /></span>
        Question Queue ({items.length})
      </div>
      {items.map(q => <p className="message" key={q.id}><small className="message-info">Slide {q.slide} · {q.time}</small><br />{q.text}<br /><small>{q.name}</small></p>)}
    </div>
  </aside>;
}