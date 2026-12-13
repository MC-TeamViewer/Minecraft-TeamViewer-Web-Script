import { parseMcDisplayName } from '../utils/overlayUtils';

type TextSpan = { text: string; colorArgb?: number; bold?: boolean; italic?: boolean };

export type TabPlayerInfo = {
  name: string;
  teamText: string;
  serverLabel?: string;
  scoreboardColor: string | null;
  spans: Partial<Record<'displayNameRaw' | 'scoreboardPrefix' | 'scoreboardSuffix', TextSpan[]>>;
  teamColor: string | null;
  autoName: string | null;
  displayNameRaw: string;
  scoreboardTeamId: string;
  scoreboardPrefix: string;
  scoreboardSuffix: string;
  matchedBy: 'uuid';
};

export type TabPlayerLabelCandidate = {
  info: TabPlayerInfo;
  labelQuality: number;
  observedAt: number;
  sourceId: string;
};

function readText(value: unknown) {
  return String(value || '').trim();
}

function readColor(node: Record<string, any>) {
  const color = Number(
    node.formattedDisplayName?.spans?.[0]?.colorArgb
    ?? node.formattedScoreboardPrefix?.spans?.[0]?.colorArgb,
  );
  return Number.isFinite(color)
    ? `#${(color & 0xffffff).toString(16).padStart(6, '0')}`
    : null;
}

export function createTabPlayerInfoFromNode(node: unknown): TabPlayerInfo | null {
  if (!node || typeof node !== 'object') return null;
  const value = node as Record<string, any>;
  const playerId = readText(value.uuid || value.id);
  if (!playerId) return null;

  const prefix = readText(value.scoreboardPrefix) || readText(value.formattedScoreboardPrefix?.plainText) || readText(value.prefixedName);
  const suffixName = readText(value.scoreboardSuffix || value.formattedScoreboardSuffix?.plainText);
  const displayNameRaw = readText(value.displayName || value.formattedDisplayName?.plainText);
  const name = readText(value.name);
  const parsedDisplay = parseMcDisplayName(displayNameRaw);

  return {
    name,
    // Relation matching and source selection must not depend on display preferences.
    teamText: parsedDisplay.teamText,
    teamColor: parsedDisplay.color || readColor(value),
    autoName: name || parsedDisplay.plain || displayNameRaw || prefix || null,
    displayNameRaw,
    scoreboardTeamId: readText(value.scoreboardTeamId || value.teamId),
    scoreboardPrefix: prefix,
    spans: {
      displayNameRaw: value.formattedDisplayName?.spans,
      scoreboardPrefix: value.formattedScoreboardPrefix?.spans,
      scoreboardSuffix: value.formattedScoreboardSuffix?.spans,
    },
    scoreboardColor: typeof value.scoreboardColorRgb === 'number'
      ? `#${(value.scoreboardColorRgb & 0xffffff).toString(16).padStart(6, '0')}` : null,
    scoreboardSuffix: suffixName,
    matchedBy: 'uuid',
  };
}

export function createTabPlayerLabelCandidate(
  info: TabPlayerInfo,
  sourceId: string,
  observedAt: unknown,
): TabPlayerLabelCandidate {
  const timestamp = Number(observedAt);
  return {
    info,
    labelQuality: info.teamText ? 2 : (info.displayNameRaw ? 1 : 0),
    observedAt: Number.isFinite(timestamp) ? timestamp : 0,
    sourceId: String(sourceId || ''),
  };
}

export function selectTabPlayerLabel(candidates: TabPlayerLabelCandidate[]) {
  return candidates.reduce<TabPlayerLabelCandidate | null>((best, candidate) => {
    if (!best) return candidate;
    if (candidate.labelQuality !== best.labelQuality) {
      return candidate.labelQuality > best.labelQuality ? candidate : best;
    }
    if (candidate.observedAt !== best.observedAt) {
      return candidate.observedAt > best.observedAt ? candidate : best;
    }
    return candidate.sourceId.localeCompare(best.sourceId) < 0 ? candidate : best;
  }, null)?.info || null;
}
