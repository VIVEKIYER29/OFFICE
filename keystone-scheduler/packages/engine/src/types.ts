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
/** P6 duration types: which of duration / units / units-per-time is held fixed when another changes */
export type DurationType = 'FixedDurationUnits' | 'FixedDurationUnitsTime' | 'FixedUnits' | 'FixedUnitsTime';

/** Activity code type (P6 "Activity Codes" dictionary) with its values */
export interface ActivityCodeType {
  id: string;
  name: string;
  /** values form a tree via parentId (like P6 hierarchical codes) */
  values: ActivityCodeValue[];
}
export interface ActivityCodeValue {
  id: string;
  code: string;
  description: string;
  parentId?: string | null;
  color?: string;
}

export type UdfDataType = 'Text' | 'Number' | 'Cost' | 'Date' | 'Indicator' | 'Formula';
/** User Defined Field on activities. A Formula UDF is calculated from other fields, e.g. "[Remaining Duration]/[Original Duration]*100" */
export interface UdfDef {
  id: string;
  name: string;
  dataType: UdfDataType;
  formula?: string;
  /** for Formula UDFs: how to show the result */
  format?: 'Number' | 'Percent' | 'Cost' | 'Days';
  decimals?: number;
}

export interface ActivityStep {
  id: string;
  name: string;
  weight: number;
  percentComplete: number; // 0..100
}

export interface CostAccount {
  id: string;
  code: string;
  name: string;
  parentId?: string | null;
}

/** P6 project expense item on an activity */
export interface Expense {
  id: string;
  activityId: string;
  name: string;
  costAccountId?: string | null;
  budgetCost: number;
  actualCost: number;
  remainingCost: number;
}

/** P6 "Store Period Performance": cumulative actuals per activity captured at a period end */
export interface PeriodRecord {
  id: string;
  name: string;
  periodEnd: string; // data date at storage time
  createdAt: string;
  activities: Record<string, { actualCost: number; actualUnits: number; earnedValue: number; percentComplete: number }>;
}

/** Saved grid + Gantt layout (P6 "Layouts") */
export interface LayoutColumn {
  key: string;
  width: number;
}
export interface FilterRule {
  field: string;
  op: 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'contains' | 'notcontains' | 'empty' | 'notempty' | 'within';
  value?: string;
}
export interface Filter {
  id: string;
  name: string;
  match: 'all' | 'any';
  rules: FilterRule[];
}
export interface Layout {
  id: string;
  name: string;
  columns: LayoutColumn[];
  groupBy: string; // 'wbs' | 'none' | 'code:<typeId>' | field key
  sort: { key: string; dir: 'asc' | 'desc' }[];
  filterIds: string[];
  filterMatch: 'all' | 'any';
  pixelsPerDay: number;
  bars: { relationships: boolean; float: boolean; baseline: boolean; progress: boolean; labels: boolean; spotlight: boolean };
  /** width of the activity table pane in pixels (the divider between table and Gantt) */
  tableWidth?: number;
  /** which parts of the Activities view are shown (P6 View > Show on Top / Bottom) */
  panes?: { table: boolean; gantt: boolean; details: boolean };
  /** scroll the Gantt chart to the selected activity's bar */
  followSelection?: boolean;
  /** right-click → Line Numbers / Table Font and Row */
  lineNumbers?: boolean;
  fontSize?: number;
  rowHeight?: number;
  baselineCompareId?: string | null;
}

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
  durationType?: DurationType;
  constraint: ConstraintType;
  constraintDate?: string | null;
  secondaryConstraint?: ConstraintType;
  secondaryConstraintDate?: string | null;
  notes?: string;
  /** activity code type id -> value id */
  codes?: Record<string, string>;
  /** UDF id -> value (Formula UDFs are calculated, not stored) */
  udf?: Record<string, string | number | boolean | null>;
  steps?: ActivityStep[];
  /** P6 levelling priority 1 (top) .. 5 (lowest), default 3 */
  levelingPriority?: number;
  /** Suspend / resume dates (P6) - informational */
  suspendDate?: string | null;
  resumeDate?: string | null;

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
  /** Multiple float paths: 1 = most critical (driving) path */
  floatPath?: number | null;
  floatPathOrder?: number | null;
  /** Start delay applied by resource levelling (cleared by an ordinary F9 schedule) */
  levelStart?: string | null;
  /** Early dates before resource levelling, when levelled */
  unleveledStart?: string | null;
  unleveledFinish?: string | null;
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
  /** P6 "Calculate multiple float paths" */
  calcMultipleFloatPaths?: boolean;
  floatPathMode?: 'FreeFloat' | 'TotalFloat';
  floatPathEndActivityId?: string | null;
  floatPathCount?: number;
  /** P6 "Use Expected Finish Dates" is not modelled; "Activity % complete based on steps" is */
  percentFromSteps?: boolean;
  /** P6 "Schedule automatically when a change affects dates" */
  autoSchedule?: boolean;
  /** P6 "Level resources during scheduling" */
  levelResources?: boolean;
  /** Levelling: only delay activities within their total float */
  levelWithinFloat?: boolean;
}

export const DEFAULT_SCHEDULE_OPTIONS: ScheduleOptions = {
  outOfSequence: 'RetainedLogic',
  criticalDefinition: 'TotalFloat',
  criticalFloatThreshold: 0,
  totalFloatMode: 'Finish',
  lagCalendar: 'Predecessor',
  makeOpenEndedCritical: false,
  ignoreExternalRelationships: true,
  calcMultipleFloatPaths: false,
  floatPathMode: 'FreeFloat',
  floatPathEndActivityId: null,
  floatPathCount: 10,
  percentFromSteps: true,
  autoSchedule: true,
  levelResources: false,
  levelWithinFloat: false,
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
  /** secondary / tertiary baselines for comparison (P6 project baselines) */
  baselineId2?: string | null;
  baselineId3?: string | null;
  currency?: string;
  codeTypes?: ActivityCodeType[];
  udfs?: UdfDef[];
  costAccounts?: CostAccount[];
  expenses?: Expense[];
  periods?: PeriodRecord[];
  layouts?: Layout[];
  filters?: Filter[];
  activeLayoutId?: string | null;
  // ---- P6 project details (General / Dates / Notebook / Defaults / Settings tabs) ----
  status?: 'Planned' | 'Active' | 'Inactive' | 'What-If';
  responsibleManager?: string;
  client?: string;
  location?: string;
  description?: string;
  notebook?: string;
  anticipatedStart?: string | null;
  anticipatedFinish?: string | null;
  defaults?: ProjectDefaults;
  /** the layout currently shown in the Activities view (auto-saved) */
  workingLayout?: Layout | null;
  /** last levelling run */
  leveled?: boolean;
  // calculated
  lastScheduled?: string | null;
  scheduledFinish?: string | null;
}

/** P6 Project → Defaults tab: values used for new activities and auto-numbering */
export interface ProjectDefaults {
  durationType: DurationType;
  percentCompleteType: PercentCompleteType;
  activityType: ActivityType;
  costAccountId?: string | null;
  /** Activity ID prefix (e.g. A), suffix = starting number (e.g. 1000), increment (e.g. 10) */
  idPrefix: string;
  idSuffix: number;
  idIncrement: number;
  /** increment the new Activity ID from the selected activity instead of the highest ID */
  incrementFromSelected: boolean;
  /** default original duration of new activities, in days */
  durationDays: number;
}

export const DEFAULT_PROJECT_DEFAULTS: ProjectDefaults = {
  durationType: 'FixedDurationUnits',
  percentCompleteType: 'Duration',
  activityType: 'TaskDependent',
  costAccountId: null,
  idPrefix: 'A',
  idSuffix: 1000,
  idIncrement: 10,
  incrementFromSelected: true,
  durationDays: 5,
};

export interface BaselineActivity {
  id: string;
  code: string;
  start: string | null;
  finish: string | null;
  originalDuration: number;
  remainingDuration?: number;
  budgetCost: number;
  calendarId: string;
  totalFloat?: number | null;
}

export interface Baseline {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  dataDate: string;
  activities: BaselineActivity[];
  /** full copy of the project when the baseline was taken (for comparisons / windows analysis) */
  snapshot?: Project;
  scheduledFinish?: string | null;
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
