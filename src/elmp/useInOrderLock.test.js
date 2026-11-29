import { inOrderLock, lessonOrder, lockedLessons } from './useInOrderLock';

jest.mock('@elmp/classroom-kit', () => ({ getPortalClient: jest.fn(), usePortal: jest.fn() }));

// Plan 7 · CL-3 (8.03): lesson 2 opens only after lesson 1 is complete, when the course says "in order".
describe('lessons in order (CL-3)', () => {
  // object key order is NOT course order: the course's sectionIds decide
  const sections = { c2: { sequenceIds: ['s3'] }, c1: { sequenceIds: ['s1', 's2'] } };
  const sectionOrder = ['c1', 'c2'];
  const seqs = (done) => ({
    s1: { id: 's1', title: 'Spot the risk', complete: done.includes('s1') },
    s2: { id: 's2', title: 'Make the bed area safe', complete: done.includes('s2') },
    s3: { id: 's3', title: 'Final quiz', complete: done.includes('s3') },
  });
  const base = {
    inOrder: true, isStaff: false, sectionOrder, sections,
  };

  it('orders lessons by the course, not by object keys', () => {
    expect(lessonOrder({ sectionOrder, sections })).toEqual(['s1', 's2', 's3']);
  });

  it('locks a lesson whose previous lesson is not complete, and names that lesson', () => {
    expect(inOrderLock({ ...base, sequences: seqs([]), sequenceId: 's1' })).toEqual({ locked: false });
    expect(inOrderLock({ ...base, sequences: seqs([]), sequenceId: 's2' }))
      .toEqual({ locked: true, prevId: 's1', prevTitle: 'Spot the risk' });
    expect(inOrderLock({ ...base, sequences: seqs(['s1']), sequenceId: 's2' }).locked).toBe(false);
    // across modules: the first lesson of module 2 waits for the last lesson of module 1
    expect(inOrderLock({ ...base, sequences: seqs(['s1']), sequenceId: 's3' }))
      .toEqual({ locked: true, prevId: 's2', prevTitle: 'Make the bed area safe' });
  });

  it('never locks when the course is free, for staff, or for an unknown lesson', () => {
    expect(inOrderLock({
      ...base, inOrder: false, sequences: seqs([]), sequenceId: 's2',
    }).locked).toBe(false);
    expect(inOrderLock({
      ...base, isStaff: true, sequences: seqs([]), sequenceId: 's2',
    }).locked).toBe(false);
    expect(inOrderLock({ ...base, sequences: seqs([]), sequenceId: 'nope' }).locked).toBe(false);
  });

  it('marks every lesson after the first unfinished one for the outline', () => {
    expect([...lockedLessons({ ...base, sequences: seqs([]) })]).toEqual(['s2', 's3']);
    expect([...lockedLessons({ ...base, sequences: seqs(['s1']) })]).toEqual(['s3']);
    expect([...lockedLessons({ ...base, sequences: seqs(['s1', 's2']) })]).toEqual([]);
    expect([...lockedLessons({ ...base, inOrder: false, sequences: seqs([]) })]).toEqual([]);
    expect([...lockedLessons({ ...base, isStaff: true, sequences: seqs([]) })]).toEqual([]);
  });
});
