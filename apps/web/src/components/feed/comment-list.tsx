'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Send } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useCreateComment, usePost } from '@/hooks/use-feed';
import { getInitials } from '@community/shared';
import { useFormatters } from '@/lib/use-formatters';
import type { Comment, Post } from '@community/shared';

interface CommentListProps {
  post: Post;
}

/** Who is being answered: the thread it goes into and the name to start with. */
interface ReplyTarget {
  threadId: string;
  name: string;
}

/**
 * Splits the comments into threads: top-level comments, oldest first, each
 * with its replies. A reply whose comment is not in the list is shown at the
 * top level, so nothing goes missing.
 */
export function toThreads(comments: Comment[]): { comment: Comment; replies: Comment[] }[] {
  const ids = new Set(comments.map((c) => c.id));
  const replies = new Map<string, Comment[]>();
  const top: Comment[] = [];
  for (const c of comments) {
    if (c.parentId && ids.has(c.parentId)) {
      replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c]);
    } else {
      top.push(c);
    }
  }
  return top.map((comment) => ({ comment, replies: replies.get(comment.id) ?? [] }));
}

/**
 * The comments under a post, oldest first, with a field for one more. The
 * feed list carries only the number of comments, so they are loaded here
 * (GET /posts/:id) when the list is opened; a new comment reloads it.
 * Every comment can be answered; replies sit indented under their comment,
 * one level deep, and a reply to a reply starts with the name it answers.
 */
export function CommentList({ post }: CommentListProps) {
  const t = useTranslations('feed');
  const createComment = useCreateComment(post.id);
  const full = usePost(post.id);
  const comments: Comment[] = full.data?.comments ?? post.comments ?? [];
  const expected = post._count?.comments ?? 0;
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);

  return (
    <div className="space-y-3 pt-2">
      {full.isPending && expected > 0 && comments.length === 0 && (
        <p role="status" className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('comments.loading')}</p>
      )}
      {full.isError && expected > 0 && comments.length === 0 && (
        <p role="alert" className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('comments.loadError')}</p>
      )}
      {toThreads(comments).map(({ comment, replies }) => (
        <div key={comment.id} className="space-y-2">
          <CommentRow comment={comment} onReply={() => setReplyTo({ threadId: comment.id, name: comment.author.name })} />
          {(replies.length > 0 || replyTo?.threadId === comment.id) && (
            <div className="ml-9 space-y-2">
              {replies.map((r) => (
                <CommentRow
                  key={r.id}
                  comment={r}
                  small
                  onReply={() => setReplyTo({ threadId: comment.id, name: r.author.name })}
                />
              ))}
              {replyTo?.threadId === comment.id && (
                <CommentForm
                  key={`${replyTo.threadId}:${replyTo.name}`}
                  initial={`@${replyTo.name} `}
                  placeholder={t('comments.replyPlaceholder')}
                  busy={createComment.isPending}
                  autoFocus
                  onCancel={() => setReplyTo(null)}
                  onSend={async (content) => {
                    await createComment.mutateAsync({ content, parentId: comment.id });
                    setReplyTo(null);
                  }}
                />
              )}
            </div>
          )}
        </div>
      ))}

      <CommentForm
        placeholder={t('comments.placeholder')}
        busy={createComment.isPending}
        onSend={(content) => createComment.mutateAsync(content)}
      />
    </div>
  );
}

function CommentRow({ comment, small, onReply }: { comment: Comment; small?: boolean; onReply: () => void }) {
  const t = useTranslations('feed');
  const { timeAgo } = useFormatters();
  const size = small ? 'h-6 w-6' : 'h-7 w-7';
  return (
    <div className="flex gap-2.5">
      <Avatar className={`${size} flex-shrink-0`}>
        <AvatarImage src={comment.author.avatarUrl || undefined} />
        <AvatarFallback className="text-[10px]">{getInitials(comment.author.name)}</AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <div
          className="px-3 py-2 rounded-lg text-sm"
          style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid var(--theme-border)' }}
        >
          <span className="font-medium mr-2" style={{ color: 'var(--theme-text)' }}>
            {comment.author.name}
          </span>
          <span className="whitespace-pre-wrap break-words" style={{ color: 'var(--theme-text)' }}>{comment.content}</span>
        </div>
        <div className="flex items-center gap-3 px-1 pt-0.5 text-xs" style={{ color: 'var(--theme-text-muted)' }}>
          <span>{timeAgo(comment.createdAt)}</span>
          <button type="button" onClick={onReply} className="font-medium hover:underline">
            {t('comments.reply')}
          </button>
        </div>
      </div>
    </div>
  );
}

function CommentForm({
  initial = '',
  placeholder,
  busy,
  autoFocus,
  onSend,
  onCancel,
}: {
  initial?: string;
  placeholder: string;
  busy: boolean;
  autoFocus?: boolean;
  onSend: (content: string) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const t = useTranslations('feed');
  const [text, setText] = useState(initial);
  const ready = text.trim().length > 0 && text.trim() !== initial.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    await onSend(text.trim());
    setText('');
  };

  return (
    <form onSubmit={handleSubmit} className="flex gap-2 pt-1">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel?.()}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        className="flex-1 min-w-0 px-3 py-2 rounded-lg text-sm"
        style={{
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid var(--theme-border)',
          color: 'var(--theme-text)',
          outline: 'none',
        }}
      />
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="px-2 rounded-lg text-xs"
          style={{ color: 'var(--theme-text-muted)' }}
        >
          {t('comments.cancelReply')}
        </button>
      )}
      <button
        type="submit"
        aria-label={t('comments.send')}
        disabled={!ready || busy}
        className="p-2 rounded-lg transition-colors"
        style={{
          background: ready ? 'var(--theme-primary)' : 'rgba(255,255,255,0.06)',
          color: ready ? 'var(--theme-background)' : 'var(--theme-text-muted)',
        }}
      >
        <Send size={14} />
      </button>
    </form>
  );
}
