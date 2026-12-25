import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotifyStore } from '@/state/notify-store';
import { copyText } from './clipboard';

const messages = () => useNotifyStore.getState().notices.map((n) => n.message);

describe('copyText', () => {
  beforeEach(() => useNotifyStore.setState({ notices: [] }));
  afterEach(() => vi.unstubAllGlobals());

  it('copies without a message', async () => {
    const copied: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: async (t: string) => void copied.push(t) } });
    await expect(copyText('{}')).resolves.toBe(true);
    expect(copied).toEqual(['{}']);
    expect(messages()).toEqual([]);
  });

  it.each([
    ['refuses', { clipboard: { writeText: () => Promise.reject(new Error('Write permission denied.')) } }],
    ['has no clipboard (plain http)', {}],
  ])('tells the user when the browser %s', async (_, navigator) => {
    vi.stubGlobal('navigator', navigator);
    await expect(copyText('{}')).resolves.toBe(false);
    expect(messages()).toEqual(["Couldn't copy to the clipboard"]);
  });
});
