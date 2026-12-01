import { act, renderHook, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { mergeConfig } from '@edx/frontend-platform';
import { getAuthenticatedHttpClient } from '@edx/frontend-platform/auth';

import { getBlockCompletion } from '../courseware/data/api';
import { reducer as courseware } from '../courseware/data/slice';
import { reducer as models } from '../generic/model-store';
import { drawerOutline, outlineProgress } from './OutlineDrawer';
import useUnitProgress, {
  FAST_MS, gradedScores, isPassed, resetScores, sendVisibility, withScores,
} from './unitProgress';

const mockRefresh = jest.fn(() => Promise.resolve());
jest.mock('@elmp/classroom-kit', () => ({
  ...jest.requireActual('@elmp/classroom-kit'), getPortalClient: () => ({ refreshProgress: mockRefresh }),
}));
jest.mock('@edx/frontend-platform/auth', () => ({
  ...jest.requireActual('@edx/frontend-platform/auth'), getAuthenticatedHttpClient: jest.fn(),
}));
jest.mock('@edx/frontend-platform/logging', () => ({ logError: jest.fn(), logInfo: jest.fn() }));
jest.mock('../courseware/data/api', () => ({
  ...jest.requireActual('../courseware/data/api'), getBlockCompletion: jest.fn(),
}));

const progress = (earned) => ({
  grading_policy: { grade_range: { Pass: 0.6 } },
  section_scores: [{
    subsections: [
      {
        block_key: 'read', has_graded_assignment: false, num_points_earned: 0, num_points_possible: 0,
      },
      {
        block_key: 'quiz', has_graded_assignment: true, num_points_earned: earned, num_points_possible: 3,
      },
    ],
  }],
});

const outline = (done = {}) => ({
  sections: { c: { sequenceIds: ['read', 'quiz'], completionStat: { completed: 0, total: 2 } } },
  sequences: {
    read: {
      id: 'read', title: 'Read', unitIds: ['u1'], completionStat: { completed: 0, total: 1 },
    },
    quiz: {
      id: 'quiz', title: 'Quiz', unitIds: ['u2'], completionStat: { completed: 0, total: 1 },
    },
  },
  units: { u1: { title: 'Read', complete: Boolean(done.u1) }, u2: { title: 'Quiz', complete: Boolean(done.u2) } },
});

const setup = ({ unitId, done, modelDone = false }) => {
  const store = configureStore({
    reducer: { courseware, models },
    preloadedState: {
      courseware: { ...courseware(undefined, { type: 'x' }), courseOutline: outline(done) },
      models: { units: { [unitId]: { id: unitId, complete: modelDone } } },
    },
  });
  // eslint-disable-next-line react/prop-types
  const wrapper = ({ children }) => <Provider store={store}>{children}</Provider>;
  const hook = renderHook(() => useUnitProgress({ courseId: 'cid', unitId, origin: 'http://lms' }), { wrapper });
  return { store, ...hook };
};
const ticked = (store, id) => store.getState().courseware.courseOutline.units[id].complete;

describe('unit progress (owner 2026-12-01: outline and end card agree)', () => {
  let earned;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    resetScores();
    earned = 0;
    mergeConfig({ LMS_BASE_URL: 'http://lms' });
    getAuthenticatedHttpClient.mockReturnValue({ get: jest.fn(() => Promise.resolve({ data: progress(earned) })) });
    getBlockCompletion.mockResolvedValue(false);
  });
  afterEach(() => { jest.useRealTimers(); });
  const pass = async (ms) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };

  it('ticks the outline while the page is open and tells the Portal once', async () => {
    const { store } = setup({ unitId: 'u1' });
    await pass(FAST_MS + 10);
    expect(ticked(store, 'u1')).toBe(false);
    getBlockCompletion.mockResolvedValue(true);
    await pass(FAST_MS + 10);
    expect(ticked(store, 'u1')).toBe(true);
    await pass(FAST_MS * 3);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('asks once more when the page is left (any way)', async () => {
    const { store, unmount } = setup({ unitId: 'u1' });
    getBlockCompletion.mockResolvedValue(true);
    unmount();
    await pass(1);
    expect(ticked(store, 'u1')).toBe(true);
  });

  it('a unit the sequence already calls complete is ticked in the outline too (the upstream gap)', async () => {
    const { store } = setup({ unitId: 'u1', modelDone: true });
    await waitFor(() => expect(ticked(store, 'u1')).toBe(true));
  });

  it('a failed quiz is not done until the points reach the pass mark', async () => {
    const { store } = setup({ unitId: 'u2', done: { u2: true } });
    await pass(FAST_MS + 10);
    const shown = () => {
      const { courseOutline } = store.getState().courseware;
      return drawerOutline({
        courseId: 'cid',
        unitId: 'u2',
        sectionOrder: ['c'],
        ...courseOutline,
        scores: { quiz: { earned, possible: 3, pass: 0.6 } },
      });
    };
    expect(outlineProgress(shown())).toBe(0);
    earned = 2;
    await pass(FAST_MS + 10);
    expect(outlineProgress(shown())).toBe(50);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('helpers: only graded subsections, pass mark, visibility message', () => {
    expect(gradedScores(progress(1))).toEqual({ quiz: { earned: 1, possible: 3, pass: 0.6 } });
    const points = (n) => ({ earned: n, possible: 3, pass: 0.6 });
    expect([undefined, points(1), points(2)].map(isPassed)).toEqual([true, false, true]);
    const units = { u2: { complete: true } };
    expect(withScores(units, { quiz: { unitIds: ['u2'] } }, undefined)).toBe(units);
    const post = jest.fn();
    sendVisibility({ contentWindow: { postMessage: post }, getBoundingClientRect: () => ({ top: 80 }) }, 'http://lms');
    expect(post).toHaveBeenCalledWith({ type: 'unit.visibilityStatus', data: { topPosition: 80, viewportHeight: window.innerHeight } }, 'http://lms');
  });
});
