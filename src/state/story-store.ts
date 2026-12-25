import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type { StoryDocument } from '@/types';

export type StoryStatus = 'idle' | 'loading' | 'ready' | 'error';

/** The open story (plain data) and where the reader is in it. */
export interface StoryState {
  status: StoryStatus;
  /** Document URL of the open story. */
  url: string | null;
  story: StoryDocument | null;
  chapterIndex: number;
  error: string | null;
  /** Story layers that failed to load (the story still opens without them). */
  layerErrors: string[];
  /** Data layers still loading in the background. */
  pendingLayers: number;
  /** How many loads have started: tells an import whether a story was asked for after it. */
  loadsStarted: number;

  /** Another story is on its way; an open one stays as it is until `clearStory`. */
  setLoading(): void;
  /** The open story makes way for the one that is loading (which an older one, opened meanwhile, may have marked ready). */
  clearStory(): void;
  setReady(story: StoryDocument, url: string | null): void;
  /** Loading failed: back to the story that is still open, if any. */
  setError(message: string): void;
  setChapterIndex(index: number): void;
  setPendingLayers(count: number): void;
  addLayerError(message: string): void;
  close(): void;
}

export const useStoryStore = create<StoryState>()(
  subscribeWithSelector((set) => ({
    status: 'idle',
    url: null,
    story: null,
    chapterIndex: 0,
    error: null,
    layerErrors: [],
    pendingLayers: 0,
    loadsStarted: 0,

    setLoading: () => set((s) => ({ status: 'loading', error: null, loadsStarted: s.loadsStarted + 1 })),
    clearStory: () => set({ status: 'loading', url: null, story: null, chapterIndex: 0, layerErrors: [], pendingLayers: 0 }),
    setReady: (story, url) => set({ status: 'ready', story, url, error: null }),
    setError: (message) => set((s) => (s.story ? { status: 'ready' } : { status: 'error', error: message })),
    setChapterIndex: (chapterIndex) => set({ chapterIndex }),
    setPendingLayers: (pendingLayers) => set({ pendingLayers }),
    addLayerError: (message) => set((s) => ({ layerErrors: [...s.layerErrors, message] })),
    close: () =>
      set({ status: 'idle', url: null, story: null, chapterIndex: 0, error: null, layerErrors: [], pendingLayers: 0 }),
  })),
);
