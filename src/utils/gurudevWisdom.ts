import knowledge from '../data/gurudevKnowledge.json';

export type GurudevKnowledgePoint = (typeof knowledge)[number];

const historyKeyPrefix = 'arvind-llm:gurudev-wisdom:seen:';

export function getNextWisdomPoint(userId: string): GurudevKnowledgePoint {
  const key = `${historyKeyPrefix}${encodeURIComponent(userId)}`;
  const savedHistory = window.localStorage.getItem(key);
  const knownIds = new Set(knowledge.map((point) => point.id));
  const history: string[] = savedHistory === null ? [] : JSON.parse(savedHistory);

  if (!Array.isArray(history) || history.some((id) => typeof id !== 'string')) {
    throw new Error('Wisdom history is invalid. Please clear this user’s wisdom history and try again.');
  }

  const seenIds = new Set(history.filter((id) => knownIds.has(id)));
  const unseenPoints = knowledge.filter((point) => !seenIds.has(point.id));
  const candidates = unseenPoints.length > 0 ? unseenPoints : knowledge;
  const point = candidates[Math.floor(Math.random() * candidates.length)];
  const nextHistory = unseenPoints.length > 0 ? [...seenIds, point.id] : [point.id];

  window.localStorage.setItem(key, JSON.stringify(nextHistory));
  return point;
}
