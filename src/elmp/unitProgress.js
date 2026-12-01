// ELMP (owner 2026-12-01): one truth for "is this page done?" — the tick in the outline, the module %, the course % and
// the card at the end of the page all read it.
//  - Page completion = Open edX `get_completion`. Upstream asks it only on some clicks, and not for units its own
//    model already calls complete, so the outline stayed behind. Here it is asked while the page is open, when the
//    learner does something, and once more when the page is left.
//  - Graded page (quiz): Open edX counts a wrong answer as "complete". A quiz page is done only when the subsection's
//    points reach the course pass mark (course_home progress API).
import { useCallback, useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { getConfig } from '@edx/frontend-platform';
import { getAuthenticatedHttpClient } from '@edx/frontend-platform/auth';
import { logError } from '@edx/frontend-platform/logging';
import { getPortalClient } from '@elmp/classroom-kit';

import { getBlockCompletion } from '../courseware/data/api';
import { getCourseOutline } from '../courseware/data/selectors';
import { updateCourseOutlineCompletion } from '../courseware/data/slice';
import { updateModel } from '../generic/model-store';
import { lessonFrame } from './lessonBridge';

export const FAST_MS = 3000;
export const SLOW_MS = 15000;
const FAST_TRIES = 12;

// course_home progress → { <subsection id>: { earned, possible, pass } } for graded subsections only.
export const gradedScores = (data) => {
  const pass = Math.min(...Object.values(data?.grading_policy?.grade_range || { Pass: 0.6 }));
  return Object.fromEntries((data?.section_scores || [])
    .flatMap((s) => s.subsections || [])
    .filter((s) => s.has_graded_assignment && s.num_points_possible > 0)
    .map((s) => [s.block_key, { earned: s.num_points_earned, possible: s.num_points_possible, pass }]));
};

export const isPassed = (score) => !score || score.earned / score.possible >= score.pass - 1e-9;

// Small store: the outline, the top bar and the end card sit in different slots.
let scores = {}; // { [courseId]: { [sequenceId]: score } }
const listeners = new Set();
export const getScores = (courseId) => scores[courseId];
export const setScores = (courseId, value) => {
  scores = { ...scores, [courseId]: value };
  listeners.forEach((f) => f());
};
export const resetScores = () => { scores = {}; };
export const subscribeScores = (f) => { listeners.add(f); return () => listeners.delete(f); };

// Open edX ticks a reading page when its top and its end were on screen (5 s in all), and hears about the position only
// from scroll events. Say it again while the page is open: a page that needs no scrolling is ticked too.
export const sendVisibility = (frame, origin) => {
  if (!frame || !origin) { return; }
  try {
    frame.contentWindow?.postMessage({
      type: 'unit.visibilityStatus',
      data: { topPosition: frame.getBoundingClientRect().top, viewportHeight: window.innerHeight },
    }, origin);
  } catch (e) { /* frame gone */ }
};

export async function fetchScores(courseId) {
  const { data } = await getAuthenticatedHttpClient().get(`${getConfig().LMS_BASE_URL}/api/course_home/progress/${courseId}`);
  const value = gradedScores(data);
  setScores(courseId, value);
  return value;
}

// Outline with honest ticks: a graded page not passed yet is not done.
export const withScores = (units, sequences, courseScores) => {
  if (!courseScores) { return units; }
  const next = { ...units };
  Object.entries(sequences || {}).forEach(([id, seq]) => {
    if (isPassed(courseScores[id])) { return; }
    (seq.unitIds || []).forEach((u) => { if (next[u]?.complete) { next[u] = { ...next[u], complete: false }; } });
  });
  return next;
};

export default function useUnitProgress({ courseId, unitId, origin }) {
  const dispatch = useDispatch();
  const outline = useSelector(getCourseOutline);
  const { units = {}, sequences = {} } = outline || {};
  const sequenceId = Object.keys(sequences).find((id) => sequences[id].unitIds?.includes(unitId));
  const known = Boolean(sequenceId && units[unitId]);
  const inModel = useSelector((state) => Boolean(state.models.units?.[unitId]?.complete));
  const ticked = Boolean(units[unitId]?.complete);

  // the sequence data can already know the page is done when the outline does not: tell the outline
  useEffect(() => {
    if (known && inModel && !ticked) {
      dispatch(updateCourseOutlineCompletion({ sequenceId, unitId, isComplete: true }));
    }
  }, [known, inModel, ticked, sequenceId, unitId, dispatch]);

  // scores once per course (all quiz pages in the outline need them, not only this one)
  useEffect(() => {
    if (courseId) { fetchScores(courseId).catch((e) => logError(e)); }
  }, [courseId]);

  const live = useRef({});
  live.current = {
    ticked, known, sequenceId, busy: live.current.busy,
  };

  const check = useCallback(async () => {
    const me = live.current;
    if (!me.known || me.busy) { return; }
    const score = getScores(courseId)?.[me.sequenceId];
    if (me.ticked && isPassed(score)) { return; }
    me.busy = true;
    live.current.busy = true;
    try {
      let newly = false;
      if (!me.ticked && await getBlockCompletion(courseId, me.sequenceId, unitId)) {
        dispatch(updateModel({ modelType: 'units', model: { id: unitId, complete: true } }));
        dispatch(updateCourseOutlineCompletion({ sequenceId: me.sequenceId, unitId, isComplete: true }));
        newly = true;
      }
      if (score && !isPassed(score)) {
        const fresh = (await fetchScores(courseId))[me.sequenceId];
        if (isPassed(fresh)) { newly = true; }
      }
      // My Learning, Grades and Progress read the Portal: let it fetch the new state (it allows once a minute)
      if (newly) { getPortalClient().refreshProgress(courseId)?.catch?.(() => {}); }
    } catch (e) {
      logError(e);
    } finally {
      live.current.busy = false;
    }
  }, [courseId, unitId, dispatch]);

  useEffect(() => {
    if (!known) { return undefined; }
    let tries = 0;
    let timer;
    let soon;
    const loop = () => {
      tries += 1;
      if (!document.hidden) {
        if (!live.current.ticked) { sendVisibility(lessonFrame(), origin); }
        check();
      }
      timer = setTimeout(loop, tries < FAST_TRIES ? FAST_MS : SLOW_MS);
    };
    timer = setTimeout(loop, FAST_MS);
    // the learner did something in the lesson (click, answer): look again soon after
    const onMessage = (event) => {
      if (!origin || event.origin !== origin) { return; }
      const type = event.data?.type;
      if (type === 'elmp.activity' || type === 'elmp.requirements') {
        tries = 0;
        clearTimeout(soon);
        soon = setTimeout(() => { check(); }, 1500);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      clearTimeout(timer);
      clearTimeout(soon);
      window.removeEventListener('message', onMessage);
      check(); // leaving the page by any way: arrows, outline, Next card, browser back
    };
  }, [known, check, origin]);

  return { sequenceId, ticked };
}
