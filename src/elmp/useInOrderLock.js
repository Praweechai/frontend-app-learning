// ELMP Plan 7 · CL-3 (D-143, spike S8-6): "lessons one after another" for Course Maker courses.
// The Portal's course context says `in_order` (the setting of the live publish). When it is on, a lesson
// (subsection) is locked until the lesson before it — in course order — is complete. Staff are never locked.
// The check runs whenever a lesson renders, so the outline, Next/Previous and a direct link are all covered.
// Limit (accepted in D-143): the lock is in the Classroom page, not in Open edX itself.
import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { getPortalClient, usePortal } from '@elmp/classroom-kit';

import { FAILED, LOADED } from '@src/constants';
import { getCourseOutline, getCourseOutlineStatus } from '@src/courseware/data/selectors';
import { getCourseOutlineStructure } from '@src/courseware/data/thunks';

/** Lessons in course order: sections in the course's order, then each section's lessons. */
export const lessonOrder = ({ sectionOrder, sections = {} }) => {
  const order = sectionOrder?.length ? sectionOrder : Object.keys(sections);
  return order.flatMap((id) => sections[id]?.sequenceIds || []);
};

/** Pure rule (tested): locked when the lesson just before this one is not complete. */
export const inOrderLock = ({
  inOrder, isStaff, sectionOrder, sections, sequences = {}, sequenceId,
}) => {
  if (!inOrder || isStaff) { return { locked: false }; }
  const order = lessonOrder({ sectionOrder, sections });
  const i = order.indexOf(sequenceId);
  if (i <= 0) { return { locked: false }; }
  const prev = sequences[order[i - 1]];
  if (!prev || prev.complete) { return { locked: false }; }
  return { locked: true, prevId: prev.id || order[i - 1], prevTitle: prev.title || '' };
};

/** Locked lessons for the outline drawer: every lesson after the first incomplete one. */
export const lockedLessons = ({
  inOrder, isStaff, sectionOrder, sections, sequences = {},
}) => {
  const out = new Set();
  if (!inOrder || isStaff) { return out; }
  let open = true;
  lessonOrder({ sectionOrder, sections }).forEach((id) => {
    if (!open) { out.add(id); }
    if (!sequences[id]?.complete) { open = false; }
  });
  return out;
};

/** Course context once per course page (the hero already asks the same; the Portal answers from cache). */
export const useInOrder = (courseId) => {
  const ctx = usePortal((opts) => getPortalClient().courseContext(courseId, opts), [courseId]);
  return { inOrder: Boolean(ctx.data?.data?.in_order), pending: ctx.status === 'loading' };
};

export default function useInOrderLock(courseId, sequenceId, isStaff) {
  const dispatch = useDispatch();
  const { inOrder, pending } = useInOrder(courseId);
  const outline = useSelector(getCourseOutline) || {};
  const outlineStatus = useSelector(getCourseOutlineStatus);
  const sectionOrder = useSelector((state) => state.models.coursewareMeta?.[courseId]?.sectionIds);

  // The outline (with `complete` per lesson) is normally loaded by the outline drawer; on phones it may not be.
  useEffect(() => {
    if (inOrder && !isStaff && outlineStatus !== LOADED) { dispatch(getCourseOutlineStructure(courseId)); }
  }, [inOrder, isStaff, courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A failed outline never blocks learning (same rule as a Portal that does not answer: the course stays free).
  const waiting = inOrder && !isStaff && outlineStatus !== LOADED && outlineStatus !== FAILED;
  if (pending || waiting) { return { locked: false, pending: true }; }
  return {
    ...inOrderLock({
      inOrder, isStaff, sectionOrder, sections: outline.sections, sequences: outline.sequences, sequenceId,
    }),
    pending: false,
  };
}
