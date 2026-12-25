import { describe, expect, it } from 'vitest';
import { contextMenuRegistry } from '../registry';
import { registerBuiltinContextMenuActions } from './actions';

registerBuiltinContextMenuActions();

const itemIds = (isEmbed: boolean) =>
  contextMenuRegistry.getItemsForContext({ feature: null, lngLat: { lng: 0, lat: 0 }, isEmbed }).map((i) => i.id);

describe('built-in context-menu actions', () => {
  it('offers measuring only where its panel can be shown', () => {
    expect(itemIds(false)).toContain('measure-distance');
    // No embed renders the measure panel, so nobody could read the result or leave the tool.
    expect(itemIds(true)).not.toContain('measure-distance');
  });
});
