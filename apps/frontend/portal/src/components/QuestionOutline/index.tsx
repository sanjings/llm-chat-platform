import { useState } from 'react';
import { UnorderedListOutlined } from '@ant-design/icons';
import './index.scss';
import { Button, Drawer } from 'antd';
import { parseFileBlocks } from '@/utils/fileContext';
import type { Message } from '@/store/chat';

export default function QuestionOutline({ messages }: { messages: Message[] }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const questions = messages
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => m.role === 'user')
    .map(({ m, index }) => {
      const text = parseFileBlocks(m.content || '').text || m.content || '';
      const firstLine =
        text
          .split(/\n/)
          .find((l) => l.trim())
          ?.trim() || '提问';
      return { id: String(m.localId || m.id || `q-${index}`), label: firstLine.slice(0, 40), index };
    });

  const scrollTo = (id: string) => {
    const el = document.getElementById(`chat-msg-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('message-flash');
      window.setTimeout(() => el.classList.remove('message-flash'), 1600);
    }
    setDrawerOpen(false);
  };

  if (questions.length === 0) return null;

  const list = (
    <div className="question-outline__list">
      {questions.map((q) => (
        <button
          key={q.id}
          type="button"
          className="question-outline__item"
          onClick={() => scrollTo(q.id)}
          title={q.label}>
          {q.label}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div className="question-outline question-outline--floating" aria-label="我的提问">
        <div className="question-outline__title">我的提问 · {questions.length}</div>
        {list}
      </div>
      <div className="question-outline question-outline--trigger">
        <Button size="small" icon={<UnorderedListOutlined />} onClick={() => setDrawerOpen(true)}>
          提问目录（{questions.length}）
        </Button>
        <Drawer title="我的提问" open={drawerOpen} onClose={() => setDrawerOpen(false)} placement="bottom" height="60%">
          {list}
        </Drawer>
      </div>
    </>
  );
}
