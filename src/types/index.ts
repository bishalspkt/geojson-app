export type {
  FeatureId,
  LayerId,
  LayerOrigin,
  DataLayer,
  GeometryCategory,
  IdentifiedFeature,
  LayerDisplay,
  HeatmapDisplay,
} from './geojson';

export type { TemporalConfig, TimeExtent } from './time';
export type { LegendSpec, LegendSwatch, LegendSwatchShape } from './legend';
export type {
  ImageryId,
  ImageryLayer,
  ImagerySource,
  XyzImagerySource,
  ImageImagerySource,
  ImageryTimeConfig,
  ImageryAdjustments,
  LngLatPair,
} from './imagery';

export { categorizeGeometry } from './geojson';

export type {
  MapFocusTarget,
  MeasurePoint,
  MapTheme,
  MapProjection,
  MapSettings,
} from './map';

export { MAP_THEMES, MAP_PROJECTIONS } from './map';

export type { PanelType } from './panels';

export type {
  StoryDocument,
  StoryLayer,
  StoryGeoJsonLayer,
  StoryImageryLayer,
  StoryChapter,
  StoryCamera,
  StoryTime,
  StoryFollow,
  StoryCompare,
  StoryStat,
  StoryChart,
  StoryBarChart,
  StoryLineChart,
  StorySource,
} from './story';
