import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Dialog, DialogContent, DialogTitle } from './dialog';

// Overlay and content share one tier (z-50); what paints on top is decided by document order.
// Each dialog renders its overlay before its content, and a nested dialog's portal comes after
// its parent, so a child's backdrop covers the parent dialog and its own content covers the backdrop.
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('Radix dialog stacking', () => {
  it('renders its content after its backdrop in the same tier, so visible actions are not obscured', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Test dialog</DialogTitle>
          <button type="button">Continue</button>
        </DialogContent>
      </Dialog>,
    );

    const content = screen.getByRole('dialog');
    const backdrop = document.querySelector('.fixed.inset-0');
    expect(backdrop).not.toBeNull();
    expect(backdrop).toHaveClass('z-50');
    expect(content).toHaveClass('z-50');
    expect(follows(backdrop!, content)).toBe(true);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });

  it('puts a nested dialog and its backdrop above the parent dialog', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Lesson editor</DialogTitle>
          <Dialog defaultOpen>
            <DialogContent>
              <DialogTitle>Insert link</DialogTitle>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>,
    );

    const parent = screen.getByText('Lesson editor').closest('[role="dialog"]')!;
    const child = screen.getByText('Insert link').closest('[role="dialog"]')!;
    const backdrops = Array.from(document.querySelectorAll('.fixed.inset-0'));
    expect(backdrops).toHaveLength(2);
    const childBackdrop = backdrops[1];
    for (const layer of [parent, child, ...backdrops]) {
      expect(layer).toHaveClass('z-50');
      expect(layer.className).not.toMatch(/\bz-\[/);
    }
    expect(follows(parent, childBackdrop)).toBe(true);
    expect(follows(childBackdrop, child)).toBe(true);
  });
});
