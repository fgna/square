'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Music, Video, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { RichTextEditor } from './rich-text-editor';
import { PostAttachmentsPicker, type PendingAttachment } from './post-attachments-picker';
import { useUpdatePost } from '@/hooks/use-feed';
import { useAuth } from '@/hooks/use-auth';
import { uploadLessonImage } from '@/hooks/use-course-editor';
import apiClient from '@/lib/api-client';
import { chipStyle } from '@/lib/chip-style';
import type { Post } from '@community/shared';

/** Posts written in the rich editor are stored as HTML; plain ones as text/markdown. */
export function isHtmlContent(content: string): boolean {
  return /^\s*</.test(content);
}

/** True when there is something left to read once the markup is removed. */
export function hasText(content: string): boolean {
  return content.replace(/<[^>]*>/g, '').trim().length > 0;
}

type Category = { id: string; name: string; icon?: string | null };
type PostWithCategories = Post & { categories?: { category: { id: string } }[] };

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * Edits a post in place: its text, its topics and, for admins, its images,
 * audio and videos. A scheduled post can be changed this way until it goes
 * out. Attachments added or removed here are applied on "Save", like the
 * text, so "Cancel" leaves the post as it was.
 */
export function EditPost({ post, onDone }: { post: Post; onDone: () => void }) {
  const t = useTranslations('feed');
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const rich = isHtmlContent(post.content);
  const [draft, setDraft] = useState(post.content);
  const update = useUpdatePost();
  const queryClient = useQueryClient();

  const initialCategories = ((post as PostWithCategories).categories ?? []).map((c) => c.category.id);
  const [categoryIds, setCategoryIds] = useState<string[]>(initialCategories);
  const { data: categories } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: () => apiClient.get('/categories').then((r) => r.data),
    staleTime: 60_000,
  });

  const [removed, setRemoved] = useState<string[]>([]);
  const [added, setAdded] = useState<PendingAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const kept = (post.attachments ?? []).filter((a) => !removed.includes(a.id));

  const next = rich ? draft : draft.trim();
  const categoriesChanged = !sameSet(categoryIds, initialCategories);
  const changed = next !== post.content || categoriesChanged || removed.length > 0 || added.length > 0;
  const busy = saving || update.isPending;
  const canSave = hasText(next) && changed && !busy;

  const toggleCategory = (id: string) =>
    setCategoryIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setFailed(false);
    try {
      await update.mutateAsync({
        postId: post.id,
        content: next,
        ...(categoriesChanged && { categoryIds }),
      });
      for (const id of removed) await apiClient.delete(`/posts/attachments/${id}`);
      for (const a of added) {
        await apiClient.post(`/posts/${post.id}/attachments`, { uploadId: a.uploadId, videoUrl: a.videoUrl });
      }
      queryClient.invalidateQueries({ queryKey: ['feed'] });
      queryClient.invalidateQueries({ queryKey: ['posts', 'scheduled'] });
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      {rich ? (
        <RichTextEditor
          content={post.content}
          onChange={setDraft}
          {...(isAdmin && { onUploadImage: uploadLessonImage, photoSearchApi: '/courses/covers' })}
        />
      ) : (
        <Textarea
          aria-label={t('edit.label')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={4}
          autoFocus
        />
      )}

      {categories && categories.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium" style={{ color: 'var(--theme-text-muted)' }}>{t('tags')}</p>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => toggleCategory(cat.id)}
                aria-pressed={categoryIds.includes(cat.id)}
                className="flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium transition-colors"
                style={chipStyle(categoryIds.includes(cat.id))}
              >
                {cat.icon && <span>{cat.icon}</span>}
                {cat.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="space-y-2">
          {kept.map((a) => (
            <div key={a.id} className="flex items-center gap-2 text-sm" style={{ color: 'var(--theme-text)' }}>
              {a.mimeType.startsWith('video/') ? <Video size={14} /> : <Music size={14} />}
              <span className="flex-1 truncate">{a.filename}</span>
              <button type="button" aria-label={t('attachments.remove')} onClick={() => setRemoved((r) => [...r, a.id])}>
                <X size={14} />
              </button>
            </div>
          ))}
          <PostAttachmentsPicker value={added} onChange={setAdded} />
        </div>
      )}

      {failed && (
        <p role="alert" className="text-xs" style={{ color: 'var(--theme-danger, #ef4444)' }}>{t('edit.failed')}</p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={busy}>
          {t('composer.cancel')}
        </Button>
        <Button type="button" size="sm" onClick={save} disabled={!canSave}>
          {busy && <Loader2 size={13} className="animate-spin mr-1" />}
          {t('edit.save')}
        </Button>
      </div>
    </div>
  );
}
