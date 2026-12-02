import type { Planner, PlannerState } from '../types';

/**
 * Planner states that are active and available to downstream workflows
 * such as Assignments extraction and Agendas (excludes private DRAFTs and ARCHIVED).
 */
export const SELECTABLE_PLANNER_STATES: ReadonlySet<PlannerState> = new Set<PlannerState>([
  'SUBMITTED',
  'APPROVED',
]);

/**
 * Normalizes a planner state string from backend/Sheets storage so
 * minor casing or whitespace variations never drop a valid planner.
 */
export function normalizePlannerState(state?: string | null): string {
  return String(state || '').trim().toUpperCase();
}

/**
 * Returns true if the planner is either SUBMITTED or APPROVED.
 */
export function isSubmittedOrApprovedPlanner(planner?: Pick<Planner, 'state'> | null): boolean {
  if (!planner) return false;
  return SELECTABLE_PLANNER_STATES.has(normalizePlannerState(planner.state) as PlannerState);
}

/**
 * Filters planners to active SUBMITTED/APPROVED entries and sorts them
 * chronologically descending (newest month/year first).
 */
export function getSelectablePlanners(planners: Planner[]): Planner[] {
  return planners
    .filter(isSubmittedOrApprovedPlanner)
    .sort((a, b) => {
      const yearDiff = Number(b.year || 0) - Number(a.year || 0);
      if (yearDiff !== 0) return yearDiff;
      const monthDiff = Number(b.month || 0) - Number(a.month || 0);
      if (monthDiff !== 0) return monthDiff;
      return String(b.updated_date || '').localeCompare(String(a.updated_date || ''));
    });
}
