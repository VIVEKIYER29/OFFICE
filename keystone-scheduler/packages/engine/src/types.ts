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
  /** Admin → Admin Categories → Expense Categories */
  category?: string;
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
  /** View → Bottom Layout Options: Activity Details tabs shown, in order */
  detailTabs?: string[];
  /** View → Toolbars: icon groups hidden; Lock All Toolbars */
  hiddenToolbars?: string[];
  toolbarsLocked?: boolean;
  /** View → Status Bar / Hint Help / Progress Line */
  statusBar?: boolean;
  hintHelp?: boolean;
  progressLine?: boolean;
  /** View → Attachments → Curtain */
  curtains?: { id: string; from: string; to: string; color?: string; label?: string }[];
  /** View → Show on Top: Gantt Chart or Activity Usage Spreadsheet beside the table */
  topRight?: 'gantt' | 'usage';
  /** View → Show on Bottom: Activity Details or Activity Usage Spreadsheet */
  bottom?: 'details' | 'usage';
  /** Activity Usage Spreadsheet: fields (USAGE_FIELDS keys), time interval, column width */
  usage?: { fields: string[]; interval: 'Day' | 'Week' | 'Month' | 'Quarter' | 'Year'; colWidth?: number };
  /** height of the bottom pane (Activity Table + Usage Spreadsheet), px */
  bottomHeight?: number;
  /** WBS band colours: P6 classic (navy / green / maroon / blue / red …) or light */
  bandStyle?: 'classic' | 'light';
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
  /** responsible manager: OBS element id (Enterprise → OBS) */
  obsId?: string | null;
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
  /** primary role (Enterprise → Roles) */
  roleId?: string | null;
  /** Enterprise → Resource Shifts */
  shiftId?: string | null;
  /** resource code type id -> value id (Enterprise → Resource Codes) */
  codes?: Record<string, string>;
}

export interface Assignment {
  id: string;
  activityId: string;
  resourceId: string;
  budgetedUnits: number;
  actualUnits: number;
  remainingUnits: number;
  pricePerUnit: number;
  /** role the resource works as on this activity (Enterprise → Roles) */
  roleId?: string | null;
  /** distribution of units over the activity (Enterprise → Resource Curves); linear when empty */
  curveId?: string | null;
  /** assignment code type id -> value id (Enterprise → Assignment Codes) */
  codes?: Record<string, string>;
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
  // ---- P6 Project menu registers ----
  thresholds?: Threshold[];
  issues?: Issue[];
  risks?: Risk[];
  documents?: WorkProduct[];
  /** Project funding (Enterprise → Funding Sources) */
  funding?: FundingAssignment[];
  /** project code type id -> value id (Enterprise → Project Codes) */
  projectCodes?: Record<string, string>;
  /** Enterprise Project Structure node */
  epsId?: string | null;
  /** responsible manager as an OBS element id */
  obsId?: string | null;
  /** Tools → Summarize */
  summary?: ProjectSummary | null;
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

// ---------------------------------------------------------------------------------------------
// P6 Project menu registers: Thresholds, Issues, Risks, WPs & Docs, Funding
// ---------------------------------------------------------------------------------------------
export type ThresholdParam =
  | 'TotalFloat'
  | 'FreeFloat'
  | 'RemainingDuration'
  | 'StartVariance'
  | 'FinishVariance'
  | 'DurationVariance'
  | 'CostVariance'
  | 'ScheduleVariance'
  | 'CPI'
  | 'SPI';
export type IssuePriority = 'Top' | 'High' | 'Normal' | 'Low' | 'Lowest';
export interface Threshold {
  id: string;
  parameter: ThresholdParam;
  /** values in days for durations / float / variances, money for cost, ratio for CPI / SPI */
  lower?: number | null;
  upper?: number | null;
  /** only activities under this WBS (null = whole project) */
  wbsId?: string | null;
  responsible?: string;
  priority: IssuePriority;
  enabled: boolean;
}
export interface Issue {
  id: string;
  name: string;
  priority: IssuePriority;
  status: 'Open' | 'On Hold' | 'Closed';
  activityId?: string | null;
  wbsId?: string | null;
  responsible?: string;
  identified: string; // YYYY-MM-DD
  resolved?: string | null;
  /** set when the issue was raised by Monitor Thresholds */
  thresholdId?: string | null;
  /** actual value of the threshold parameter when it was raised */
  actual?: number | null;
  notes?: string;
}
export type RiskResponse = 'Avoid' | 'Transfer' | 'Reduce' | 'Accept' | 'Exploit' | 'Enhance' | 'Share';
export interface Risk {
  id: string;
  code: string;
  title: string;
  type?: string;
  status: 'Proposed' | 'Open' | 'Active' | 'Managed' | 'Impacted' | 'Rejected' | 'Closed';
  owner?: string;
  /** 1 (very low) .. 5 (very high) */
  probability: number;
  scheduleImpact: number;
  costImpact: number;
  /** cost exposure if it happens */
  exposure?: number;
  /** schedule exposure if it happens, days */
  scheduleExposure?: number;
  response: RiskResponse;
  responsePlan?: string;
  activityIds?: string[];
  identified?: string;
}
export interface WorkProduct {
  id: string;
  title: string;
  referenceNo?: string;
  category?: string;
  version?: string;
  status?: 'Preliminary' | 'In Review' | 'Approved' | 'Rejected' | 'Superseded';
  author?: string;
  /** file path or URL */
  location?: string;
  deliverable?: boolean;
  activityIds?: string[];
  notes?: string;
}
export interface FundingAssignment {
  id: string;
  sourceId: string;
  amount: number;
  /** share of the project budget, % */
  fundShare?: number;
}
/** Tools → Summarize: project totals stored for enterprise views (Projects, Tracking) */
export interface ProjectSummary {
  summarizedAt: string;
  start: string | null;
  finish: string | null;
  percentComplete: number;
  budgetCost: number;
  actualCost: number;
  remainingCost: number;
  atCompletionCost: number;
  earnedValue: number;
  plannedValue: number;
  activities: number;
  notStarted: number;
  inProgress: number;
  completed: number;
  critical: number;
  totalFloatDays: number | null;
}

// ---------------------------------------------------------------------------------------------
// Enterprise dictionaries (shared by all projects; stored by key on the server)
// ---------------------------------------------------------------------------------------------
/** EPS, OBS, Funding Sources: simple trees */
export interface TreeItem {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  description?: string;
}
export interface Role {
  id: string;
  code: string;
  name: string;
  pricePerUnit: number;
  maxUnitsPerHour: number;
  description?: string;
  codes?: Record<string, string>;
}
/** 21 points: % of the activity's units at 0 %, 5 % … 100 % of its duration (a density profile) */
export interface ResourceCurve {
  id: string;
  name: string;
  values: number[];
}
export interface ResourceShift {
  id: string;
  name: string;
  /** shift periods: start hour (0-23) and max units/time during that shift */
  periods: { startHour: number; maxUnits: number }[];
}
export interface StepTemplate {
  id: string;
  name: string;
  steps: { name: string; weight: number }[];
}
export interface StoredImage {
  id: string;
  name: string;
  dataUrl: string;
}
export interface Currency {
  id: string;
  code: string;
  name: string;
  symbol: string;
  /** units of this currency per 1 unit of the base currency */
  rate: number;
  base?: boolean;
  decimals?: number;
}
export interface FinancialPeriod {
  id: string;
  name: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}
export interface AdminCategories {
  baselineTypes: string[];
  expenseCategories: string[];
  documentCategories: string[];
  documentStatus: string[];
  riskTypes: string[];
  unitsOfMeasure: string[];
  notebookTopics: string[];
}
export interface AdminPreferences {
  /** time periods used to show durations in weeks / months / years */
  hoursPerDay: number;
  hoursPerWeek: number;
  hoursPerMonth: number;
  hoursPerYear: number;
  /** Earned Value: percent complete technique for EV */
  evTechnique: 'ActivityPercent' | 'WbsMilestones' | '0/100' | '50/50';
  /** maximum baselines kept per project */
  maxBaselines: number;
  /** default price/unit for new resources */
  defaultPrice: number;
}
export interface ExternalApp {
  id: string;
  name: string;
  url: string;
}
export interface Portfolio {
  id: string;
  name: string;
  projectIds: string[];
}
export const DEFAULT_ADMIN_CATEGORIES: AdminCategories = {
  baselineTypes: ['Initial Planning', 'What-If', 'Monthly Update', 'Revised Programme'],
  expenseCategories: ['Materials', 'Subcontract', 'Equipment Hire', 'Travel', 'Other'],
  documentCategories: ['Drawing', 'Specification', 'Method Statement', 'Report', 'Correspondence'],
  documentStatus: ['Preliminary', 'In Review', 'Approved', 'Rejected', 'Superseded'],
  riskTypes: ['Technical', 'Commercial', 'Weather', 'Supply Chain', 'Design', 'HSE', 'Client'],
  unitsOfMeasure: ['Hours', 'Days', 'm3', 'm2', 'm', 'tonne', 'nos', 'lot'],
  notebookTopics: ['General', 'Delays', 'Assumptions', 'Scope', 'Instructions'],
};
export const DEFAULT_ADMIN_PREFERENCES: AdminPreferences = {
  hoursPerDay: 8,
  hoursPerWeek: 48,
  hoursPerMonth: 208,
  hoursPerYear: 2496,
  evTechnique: 'ActivityPercent',
  maxBaselines: 50,
  defaultPrice: 0,
};
/** keys of the enterprise dictionaries the server stores */
export const ENTERPRISE_KEYS = [
  'eps',
  'obs',
  'roles',
  'resourceCodes',
  'projectCodes',
  'roleCodes',
  'assignmentCodes',
  'fundingSources',
  'resourceCurves',
  'resourceShifts',
  'stepTemplates',
  'storedImages',
  'currencies',
  'financialPeriods',
  'adminCategories',
  'adminPreferences',
  'externalApps',
  'portfolios',
] as const;
export type EnterpriseKey = (typeof ENTERPRISE_KEYS)[number];
/** built-in P6 resource curves (21-point density profiles) */
export const BUILTIN_CURVES: ResourceCurve[] = [
  { id: 'curve-linear', name: 'Linear', values: Array(21).fill(5) },
  { id: 'curve-bell', name: 'Bell Shaped', values: [0, 0.5, 1, 2, 3.5, 5, 6.5, 8, 9, 9.5, 10, 9.5, 9, 8, 6.5, 5, 3.5, 2, 1, 0.5, 0] },
  { id: 'curve-front', name: 'Front Loaded', values: [10, 10, 9.5, 9, 8.5, 8, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5, 0] },
  { id: 'curve-back', name: 'Back Loaded', values: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 8, 8.5, 9, 9.5, 10, 10] },
  { id: 'curve-double', name: 'Double Peak', values: [0, 2, 4, 6, 8, 9, 8, 6, 4, 3, 2, 3, 4, 6, 8, 9, 8, 6, 4, 2, 0] },
];
