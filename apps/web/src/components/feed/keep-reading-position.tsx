import { Component, createRef, type ReactNode } from 'react';

interface Props {
  /** Changes whenever the list was loaded again. */
  revision: number;
  className?: string;
  children: ReactNode;
}

type Anchor = { el: Element; top: number } | null;

/**
 * Keeps the card being read, or commented on, where it is when a background
 * reload puts new posts above it. Browsers do this only some of the time.
 * At the top of the list nothing is held, so new posts come into view.
 * A class, because hooks cannot measure the page before React changes it.
 */
export class KeepReadingPosition extends Component<Props> {
  private list = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(prev: Props): Anchor {
    const list = this.list.current;
    if (!list || prev.revision === this.props.revision) return null;
    const cards = Array.from(list.children);
    const focused = cards.find((card) => card.contains(document.activeElement));
    const scrolledIn = list.getBoundingClientRect().top < 0;
    const el = focused ?? (scrolledIn ? cards.find((card) => card.getBoundingClientRect().bottom > 0) : undefined);
    return el ? { el, top: el.getBoundingClientRect().top } : null;
  }

  componentDidUpdate(_prev: Props, _state: unknown, anchor: Anchor) {
    if (!anchor?.el.isConnected) return;
    const moved = anchor.el.getBoundingClientRect().top - anchor.top;
    if (moved) window.scrollBy({ top: moved, behavior: 'instant' });
  }

  render() {
    return (
      <div ref={this.list} className={this.props.className}>
        {this.props.children}
      </div>
    );
  }
}
