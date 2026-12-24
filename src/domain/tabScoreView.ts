export type TabScoreView = 'tab' | 'staff' | 'both';

export function isTabScoreView(raw: unknown): raw is TabScoreView {
  return raw === 'tab' || raw === 'staff' || raw === 'both';
}

export function normalizeTabScoreView(raw: unknown): TabScoreView {
  return isTabScoreView(raw) ? raw : 'tab';
}
