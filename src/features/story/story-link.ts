import { useStoryStore, type StoryState } from '@/state/story-store';
import { readableSearch, storyRefFor } from '@/stories/ref';

/**
 * The page address for the story being read: `?story=bhotekoshi-2026&chapter=timure`.
 * It stays as it is while a story loads or after it failed, so reloading
 * retries it; a closed story leaves it.
 */
export function storyLink(href: string, { status, url, story, chapterIndex }: Pick<StoryState, 'status' | 'url' | 'story' | 'chapterIndex'>): string {
  if (status === 'loading' || status === 'error') return href;
  const next = new URL(href);
  const chapter = story?.chapters[chapterIndex];
  if (url && chapter) {
    next.searchParams.set('story', storyRefFor(url, next.origin));
    next.searchParams.set('chapter', chapter.id);
  } else {
    next.searchParams.delete('story');
    next.searchParams.delete('chapter');
  }
  next.search = readableSearch(next.search);
  return next.toString();
}

/**
 * Keep the address bar on the open story's chapter, so any chapter can be
 * shared. Follows changes only: at startup no story is open yet, and the
 * `?story=` that is about to be loaded must survive that.
 */
export function syncStoryLink(): () => void {
  return useStoryStore.subscribe((state) => {
    const href = window.location.href;
    const next = storyLink(href, state);
    if (next !== href) window.history.replaceState(window.history.state, '', next);
  });
}
