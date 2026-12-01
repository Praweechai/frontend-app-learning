import { useSyncExternalStore } from 'react';

import { getScores, subscribeScores } from './unitProgress';

// Graded points of the course (undefined until loaded).
export default function useScores(courseId) {
  return useSyncExternalStore(subscribeScores, () => getScores(courseId));
}
