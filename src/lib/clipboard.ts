import { notify } from '@/state/notify-store';

/** Copy text; false, with a message for the user, when the browser doesn't allow it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    // Undefined on plain http, which lands in the catch as well.
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    notify("Couldn't copy to the clipboard");
    return false;
  }
}
