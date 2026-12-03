// Core data model. All durations, lags and floats are stored in WORKING HOURS
// (as P6 does internally); the UI converts to days using the calendar's hours/day.
// Dates are local wall-clock strings "YYYY-MM-DDTHH:mm" (no time zone), like P6.

export type RelType = 'FS' | 'SS' | 'FF' | 'SF';

export type ActivityType =
  | 'TaskDependent'
  | 'ResourceDependent'
  | 'StartMilestone'
  | 'FinishMilestone'
  | 'LevelOfEffort'
  | 'WBSSummary';

export type ConstraintType =
  | 'None'
  | 'StartOnOrAfter'
  | 'StartOnOrBefore'
  | 'FinishOnOrAfter'
  | 'FinishOnOrBefore'
  | 'StartOn'
  | 'FinishOn'
  | 'MandatoryStart'
  | 'MandatoryFinish'
  | 'AsLateAsPossible';

export type ActivityStatus = 'NotStarted' | 'InProgress' | 'Completed';
export type PercentCompleteType = 'Duration' | 'Physical' | 'Units';

/** Work interval in minutes from midnight, e.g. {start: 480, end: 720} = 08:00-12:00 */
export interface WorkInterval {
  start: number;
  end: number;
}

export interface Calendar {
  id: string;
  name: string;
  hoursPerDay: number;
  /** index 0 = Sunday ... 6 = Saturday */
  week: WorkInterval[][];
  /** 'YYYY-MM-DD' -> intervals for that date ([] = non-work day / holiday) */
  exceptions: Record<string, WorkInterval[]>;
}

export interface WBSNode {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  seq: number;
}

export interface Activity {
  id: string;
  code: string;
  name: string;
  wbsId: string | null;
  calendarId: string;
  type: ActivityType;
  percentCompleteType: PercentCompleteType;
  originalDuration: number; // hours
  remainingDuration: number; // hours
  status: ActivityStatus;
  actualStart?: string | null;
  actualFinish?: string | null;
  physicalPercent: number; // 0..100
  constraint: ConstraintType;
  constraintDate?: string | null;
  secondaryConstraint?: ConstraintType;
  secondaryConstraintDate?: string | null;
  notes?: string;

  // ---- calculated by the scheduler (read-only for users) ----
  earlyStart?: string | null;
  earlyFinish?: string | null;
  lateStart?: string | null;
  lateFinish?: string | null;
  remainingEarlyStart?: string | null;
  start?: string | null; // actual start or early start
  finish?: string | null; // actual finish or early finish
  totalFloat?: number | null; // hours
  freeFloat?: number | null; // hours
  critical?: boolean;
  longestPath?: boolean;
  /** Derived duration for LOE / WBS summary (hours) */
  derivedDuration?: number | null;
}

export interface Relationship {
  id: string;
  predId: string;
  succId: string;
  type: RelType;
  lag: number; // hours (negative = lead)
  // calculated
  driving?: boolean;
  /** Relationship free float in hours (gap between the lagged predecessor date and successor date) */
  relFreeFloat?: number | null;
}

export type ResourceType = 'Labor' | 'Nonlabor' | 'Material';

export interface Resource {
  id: string;
  code: string;
  name: string;
  type: ResourceType;
  unitOfMeasure: string;
  pricePerUnit: number;
  maxUnitsPerHour: number; // e.g. 1 = one person full time
  calendarId?: string | null;
}

export interface Assignment {
  id: string;
  activityId: string;
  resourceId: string;
  budgetedUnits: number;
  actualUnits: number;
  remainingUnits: number;
  pricePerUnit: number;
}

export type OutOfSequenceMode = 'RetainedLogic' | 'ProgressOverride' | 'ActualDates';
export type TotalFloatMode = 'Finish' | 'Start' | 'Smallest';
export type LagCalendarMode = 'Predecessor' | 'Successor' | '24Hour' | 'ProjectDefault';

export interface ScheduleOptions {
  outOfSequence: OutOfSequenceMode;
  criticalDefinition: 'TotalFloat' | 'LongestPath';
  /** Activities with TF <= this (hours) are critical */
  criticalFloatThreshold: number;
  totalFloatMode: TotalFloatMode;
  lagCalendar: LagCalendarMode;
  /** P6 "Make open-ended activities critical" */
  makeOpenEndedCritical: boolean;
  /** P6 "Ignore relationships to and from other projects" – single-project system, kept for parity */
  ignoreExternalRelationships: boolean;
}

export const DEFAULT_SCHEDULE_OPTIONS: ScheduleOptions = {
  outOfSequence: 'RetainedLogic',
  criticalDefinition: 'TotalFloat',
  criticalFloatThreshold: 0,
  totalFloatMode: 'Finish',
  lagCalendar: 'Predecessor',
  makeOpenEndedCritical: false,
  ignoreExternalRelationships: true,
};

export interface Project {
  id: string;
  code: string;
  name: string;
  plannedStart: string;
  mustFinishBy?: string | null;
  dataDate: string;
  defaultCalendarId: string;
  wbs: WBSNode[];
  activities: Activity[];
  relationships: Relationship[];
  assignments: Assignment[];
  scheduleOptions: ScheduleOptions;
  baselineId?: string | null;
  currency?: string;
  // calculated
  lastScheduled?: string | null;
  scheduledFinish?: string | null;
}

export interface BaselineActivity {
  id: string;
  code: string;
  start: string | null;
  finish: string | null;
  originalDuration: number;
  budgetCost: number;
  calendarId: string;
}

export interface Baseline {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  dataDate: string;
  activities: BaselineActivity[];
}

export type LogLevel = 'info' | 'warning' | 'error';
export interface LogEntry {
  level: LogLevel;
  category: string;
  message: string;
  activityIds?: string[];
}

export interface ScheduleResult {
  project: Project;
  log: LogEntry[];
  ok: boolean;
}
