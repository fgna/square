'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Newspaper, CheckCircle, Trash2, Eye, Pencil, Plus, Send } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { ImageUploadField } from '@/components/common/image-upload-field';
import { CoverPicker, type CoverCredit } from '@/components/events/cover-picker';

interface DigestTemplate {
  id: string;
  name: string;
  subject: string;
  headerHtml: string;
  footerHtml: string;
  sections: string[];
  accentColor: string;
  logoUrl: string | null;
  coverUrl?: string | null;
  coverCredit?: CoverCredit;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

const AVAILABLE_SECTIONS = [
  { value: 'new_posts', label: 'New Posts' },
  { value: 'upcoming_events', label: 'Upcoming Events' },
  { value: 'new_courses', label: 'New Courses' },
  { value: 'community_stats', label: 'Community Stats' },
];

function useDigestTemplates() {
  return useQuery<DigestTemplate[]>({
    queryKey: ['admin', 'digest-templates'],
    queryFn: () => apiClient.get('/digest-templates').then((r) => r.data),
  });
}

function TemplateFormDialog({
  open,
  onClose,
  template,
}: {
  open: boolean;
  onClose: () => void;
  template?: DigestTemplate | null;
}) {
  const t = useTranslations('adminDigestsUI');
  const queryClient = useQueryClient();
  const isEdit = !!template;

  const [name, setName] = useState(template?.name ?? '');
  const [subject, setSubject] = useState(template?.subject ?? '');
  const [headerHtml, setHeaderHtml] = useState(template?.headerHtml ?? '');
  const [footerHtml, setFooterHtml] = useState(template?.footerHtml ?? '');
  const [accentColor, setAccentColor] = useState(template?.accentColor ?? '#c5a880');
  const [logoUrl, setLogoUrl] = useState<string | null>(template?.logoUrl ?? null);
  const [coverUrl, setCoverUrl] = useState<string | null>(template?.coverUrl ?? null);
  const [coverCredit, setCoverCredit] = useState<CoverCredit>(template?.coverCredit ?? null);
  const [sections, setSections] = useState<string[]>(template?.sections ?? ['new_posts', 'upcoming_events']);

  const mutation = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      isEdit
        ? apiClient.patch(`/digest-templates/${template!.id}`, data)
        : apiClient.post('/digest-templates', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'digest-templates'] });
      onClose();
    },
  });

  const handleSubmit = () => {
    mutation.mutate({
      name,
      subject,
      headerHtml,
      footerHtml,
      accentColor,
      // null removes a logo or cover that was set before.
      logoUrl: logoUrl || null,
      coverUrl: coverUrl || null,
      coverCredit: coverUrl ? coverCredit : null,
      sections,
    });
  };

  const toggleSection = (value: string) => {
    setSections((prev) =>
      prev.includes(value)
        ? prev.filter((s) => s !== value)
        : [...prev, value],
    );
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? t('editTemplate') : t('newDigest')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="dt-name">{t('templateName')}</Label>
            <Input
              id="dt-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('nameExample')}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dt-subject">{t('emailSubject')}</Label>
            <Input
              id="dt-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={t('subjectExample')}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dt-header">{t('headerHtml')}</Label>
            <Textarea
              id="dt-header"
              value={headerHtml}
              onChange={(e) => setHeaderHtml(e.target.value)}
              rows={3}
              placeholder='<div style="font-size: 20px; font-weight: 600;">My Community</div>'
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dt-footer">{t('footerHtml')}</Label>
            <Textarea
              id="dt-footer"
              value={footerHtml}
              onChange={(e) => setFooterHtml(e.target.value)}
              rows={3}
              placeholder='<div style="font-size: 12px; text-align: center;">Unsubscribe link here</div>'
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="dt-accent">{t('accentColor')}</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  id="dt-accent"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
                />
                <Input
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="flex-1"
                  placeholder="#c5a880"
                />
              </div>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t('logoOptional')}</Label>
            <ImageUploadField label={t('logoOptional')} value={logoUrl} onChange={setLogoUrl} previewClassName="h-12 w-40" />
          </div>
          <div className="space-y-1.5">
            <Label>{t('coverOptional')}</Label>
            <CoverPicker
              api="/digest-templates/covers"
              url={coverUrl}
              onChange={(url, credit) => { setCoverUrl(url); setCoverCredit(credit); }}
            />
            <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('coverHint')}</p>
          </div>
          <div className="space-y-2">
            <Label>{t('sections')}</Label>
            <div className="grid grid-cols-2 gap-2">
              {AVAILABLE_SECTIONS.map(({ value, label }) => (
                <label
                  key={value}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer text-sm transition-colors"
                  style={{
                    background: sections.includes(value) ? 'rgba(197,168,128,0.15)' : 'rgba(255,255,255,0.03)',
                    border: `1px solid ${sections.includes(value) ? 'rgba(197,168,128,0.4)' : 'var(--theme-border)'}`,
                    color: 'var(--theme-text)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={sections.includes(value)}
                    onChange={() => toggleSection(value)}
                    className="rounded"
                  />
                  {t(({new_posts:'sectionNewPosts',upcoming_events:'sectionUpcomingEvents',new_courses:'sectionNewCourses',community_stats:'sectionCommunityStats'} as const)[value as 'new_posts' | 'upcoming_events' | 'new_courses' | 'community_stats'])}
                </label>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t('cancel')}</Button>
          <Button
            size="sm"
            onClick={handleSubmit}
            disabled={!name.trim() || !subject.trim() || mutation.isPending}
            style={{ background: 'var(--theme-primary)', color: 'var(--theme-on-primary, var(--theme-background))' }}
          >
            {mutation.isPending ? t('saving') : isEdit ? t('saveChanges') : t('createTemplate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PreviewDialog({ open, onClose, templateId }: { open: boolean; onClose: () => void; templateId: string }) {
  const t = useTranslations('adminDigestsUI');
  const { data: previewHtml, isLoading } = useQuery({
    queryKey: ['admin', 'digest-templates', 'preview', templateId],
    queryFn: () =>
      apiClient.get(`/digest-templates/preview/${templateId}`, { responseType: 'text' }).then((r) => r.data),
    enabled: open && !!templateId,
  });

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>{t('preview')}</DialogTitle>
        </DialogHeader>
        <div
          className="rounded-lg overflow-hidden"
          style={{ background: '#090d16', border: '1px solid var(--theme-border)' }}
        >
          {isLoading ? (
            <div className="p-8 flex items-center justify-center">
              <Skeleton className="h-64 w-full" />
            </div>
          ) : (
            <iframe
              srcDoc={previewHtml}
              title={t('previewFrame')}
              className="w-full border-0"
              style={{ height: '500px' }}
              sandbox=""
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t('close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The admin's words for the next weekly digest only. Kept apart from the
 * template, which also shapes the daily digest, and cleared by the server
 * once that weekly digest went out, so nothing has to be deleted by hand.
 */
function WeeklyNoteCard({ when }: { when: { day: string; time: string } | null }) {
  const t = useTranslations('adminDigestsUI');
  const queryClient = useQueryClient();
  const { data } = useQuery<{ note: string }>({
    queryKey: ['admin', 'digest-templates', 'weekly-note'],
    queryFn: () => apiClient.get('/digest-templates/weekly-note').then((r) => r.data),
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const value = draft ?? data?.note ?? '';
  const save = useMutation({
    mutationFn: (note: string) => apiClient.put('/digest-templates/weekly-note', { note }).then((r) => r.data as { note: string }),
    onSuccess: (r, sent) => {
      queryClient.setQueryData(['admin', 'digest-templates', 'weekly-note'], r);
      // Template previews include the note; drop cached ones so they show the saved text.
      queryClient.invalidateQueries({ queryKey: ['admin', 'digest-templates', 'preview'] });
      // Keep what was typed while saving; only the saved text gives way to the server's.
      setDraft((d) => (d === sent ? null : d));
      setStatus(r.note ? t('weeklyNoteSaved') : t('weeklyNoteCleared'));
    },
    onError: () => setStatus(t('weeklyNoteFailed')),
  });
  return (
    <section className="rounded-xl p-4 space-y-2" style={{ background: 'var(--theme-card)', border: '1px solid var(--theme-border)' }}>
      <Label htmlFor="weekly-note" className="text-sm font-semibold">{t('weeklyNoteTitle')}</Label>
      {when && <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('weeklyNoteHint', when)}</p>}
      <Textarea
        id="weekly-note"
        value={value}
        onChange={(e) => { setDraft(e.target.value); setStatus(null); }}
        rows={5}
        maxLength={5000}
        placeholder={t('weeklyNotePlaceholder')}
      />
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={() => save.mutate(value)} disabled={save.isPending || draft === null}>
          {t('weeklyNoteSave')}
        </Button>
        {status && <p role="status" className="text-sm" style={{ color: 'var(--theme-text)' }}>{status}</p>}
      </div>
    </section>
  );
}

export default function AdminDigestsPage() {
  const t = useTranslations('adminDigestsUI');
  const queryClient = useQueryClient();
  const { data: templates, isLoading } = useDigestTemplates();
  const [formOpen, setFormOpen] = useState(false);
  const [editTemplate, setEditTemplate] = useState<DigestTemplate | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const activateMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/digest-templates/${id}/activate`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'digest-templates'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/digest-templates/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'digest-templates'] }),
  });

  // When digests go out (set by the operator: DIGEST_DAILY_TIME, DIGEST_WEEKLY).
  const { data: schedule } = useQuery<{ daily: { hour: number; minute: number }; weekly: { day: number; hour: number; minute: number }; timeZone: string }>({
    queryKey: ['admin', 'digest-templates', 'schedule'],
    queryFn: () => apiClient.get('/digest-templates/schedule').then((r) => r.data),
  });
  const clock = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

  // Sends the weekly digest with real content to the signed-in admin.
  const [testResult, setTestResult] = useState<string | null>(null);
  const testMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/digest-templates/${id}/test`).then((r) => r.data as { sent: boolean; to: string }),
    onSuccess: (r) => setTestResult(r.sent ? t('testSent', { to: r.to }) : t('testFailed')),
    onError: () => setTestResult(t('testFailed')),
  });

  const handleEdit = (template: DigestTemplate) => {
    setEditTemplate(template);
    setFormOpen(true);
  };

  const handleCloseForm = () => {
    setFormOpen(false);
    setEditTemplate(null);
  };

  return (
    <div className="space-y-6">
      {/* Mounted per opening and keyed by template: the form takes its values
          from the template when it mounts, so editing used to show empty fields. */}
      {formOpen && (
        <TemplateFormDialog
          key={editTemplate?.id ?? 'new'}
          open={formOpen}
          onClose={handleCloseForm}
          template={editTemplate}
        />
      )}
      {previewId && (
        <PreviewDialog
          open={!!previewId}
          onClose={() => setPreviewId(null)}
          templateId={previewId}
        />
      )}

      <div className="flex items-start justify-between">
        <PageHeader
          title={t('templates')}
          description={t('count', {count: templates?.length ?? 0})}
          icon={Newspaper}
        />
        <Button
          size="sm"
          style={{ background: 'var(--theme-primary)', color: 'var(--theme-on-primary, var(--theme-background))' }}
          onClick={() => { setEditTemplate(null); setFormOpen(true); }}
        >
          <Plus size={14} className="mr-1" />
          {t('newTemplate')}
        </Button>
      </div>

      {schedule && (
        <p className="text-sm" style={{ color: 'var(--theme-text-muted)' }}>
          {t('schedule', {
            day: t(`weekday${schedule.weekly.day}`),
            weekly: clock(schedule.weekly.hour, schedule.weekly.minute),
            daily: clock(schedule.daily.hour, schedule.daily.minute),
            zone: schedule.timeZone,
          })}
        </p>
      )}
      {testResult && (
        <p role="status" className="text-sm" style={{ color: 'var(--theme-text)' }}>{testResult}</p>
      )}

      <WeeklyNoteCard
        when={schedule ? { day: t(`weekday${schedule.weekly.day}`), time: clock(schedule.weekly.hour, schedule.weekly.minute) } : null}
      />

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-48 rounded-xl" />
          ))}
        </div>
      ) : !templates || templates.length === 0 ? (
        <div
          className="rounded-xl p-12 text-center"
          style={{ background: 'var(--theme-card)', border: '1px solid var(--theme-border)' }}
        >
          <Newspaper size={40} className="mx-auto mb-4" style={{ color: 'var(--theme-text-muted)' }} />
          <p className="text-lg font-medium" style={{ color: 'var(--theme-text)' }}>
            {t('emptyTitle')}
          </p>
          <p className="text-sm mt-1 mb-4" style={{ color: 'var(--theme-text-muted)' }}>
            {t('emptyDescription')}
          </p>
          <Button
            size="sm"
            style={{ background: 'var(--theme-primary)', color: 'var(--theme-on-primary, var(--theme-background))' }}
            onClick={() => setFormOpen(true)}
          >
            <Plus size={14} className="mr-1" />
            {t('createTemplate')}
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl p-5 relative"
              style={{
                background: 'var(--theme-card)',
                border: tpl.isActive
                  ? '1px solid rgba(197,168,128,0.5)'
                  : '1px solid var(--theme-border)',
              }}
            >
              {/* Status badge */}
              <div className="flex items-start justify-between mb-3">
                <div className="flex-1 min-w-0">
                  <h3
                    className="font-semibold text-base truncate"
                    style={{ color: 'var(--theme-text)' }}
                  >
                    {tpl.name}
                  </h3>
                  <p
                    className="text-xs mt-0.5 truncate"
                    style={{ color: 'var(--theme-text-muted)' }}
                  >
                    {t('subject', {subject: tpl.subject})}
                  </p>
                </div>
                {tpl.isActive && (
                  <Badge
                    className="ml-2 flex-shrink-0 text-xs"
                    style={{
                      background: 'rgba(34,197,94,0.15)',
                      color: '#22c55e',
                      border: '1px solid rgba(34,197,94,0.3)',
                    }}
                  >
                    {t('active')}
                  </Badge>
                )}
              </div>

              {/* Accent color & sections */}
              <div className="flex items-center gap-2 mb-3">
                <div
                  className="w-4 h-4 rounded-full flex-shrink-0"
                  style={{ background: tpl.accentColor }}
                  title={t('accent', {color: tpl.accentColor})}
                />
                <div className="flex flex-wrap gap-1">
                  {(tpl.sections as string[]).map((s) => (
                    <span
                      key={s}
                      className="text-xs px-2 py-0.5 rounded-full"
                      style={{
                        background: 'rgba(255,255,255,0.05)',
                        color: 'var(--theme-text-muted)',
                        border: '1px solid var(--theme-border)',
                      }}
                    >
                      {({new_posts:t('sectionNewPosts'),upcoming_events:t('sectionUpcomingEvents'),new_courses:t('sectionNewCourses'),community_stats:t('sectionCommunityStats')} as Record<string,string>)[s] ?? s}
                    </span>
                  ))}
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-2 pt-3" style={{ borderTop: '1px solid var(--theme-border)' }}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs gap-1"
                  style={{ color: 'var(--theme-text-muted)' }}
                  onClick={() => setPreviewId(tpl.id)}
                >
                  <Eye size={13} />
                  {t('view')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs gap-1"
                  style={{ color: 'var(--theme-text-muted)' }}
                  disabled={testMutation.isPending}
                  onClick={() => { setTestResult(null); testMutation.mutate(tpl.id); }}
                >
                  <Send size={13} />
                  {t('sendTest')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs gap-1"
                  style={{ color: 'var(--theme-text-muted)' }}
                  onClick={() => handleEdit(tpl)}
                >
                  <Pencil size={13} />
                  {t('edit')}
                </Button>
                {!tpl.isActive && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    style={{ color: '#22c55e' }}
                    onClick={() => activateMutation.mutate(tpl.id)}
                    disabled={activateMutation.isPending}
                  >
                    <CheckCircle size={13} />
                    {t('activate')}
                  </Button>
                )}
                <div className="flex-1" />
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs gap-1 text-red-400 hover:text-red-300"
                  onClick={() => {
                    if (confirm(t('confirmDelete', {name: tpl.name}))) {
                      deleteMutation.mutate(tpl.id);
                    }
                  }}
                  disabled={deleteMutation.isPending}
                >
                  <Trash2 size={13} />
                  {t('delete')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
