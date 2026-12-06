import type { Activity, ActivityType, Assignment, Project, RelType, Resource } from './types';
import { DEFAULT_SCHEDULE_OPTIONS } from './types';

export function sampleResources(): Resource[] {
  return [
    { id: 'res-eng', code: 'ENG', name: 'Design Engineer', type: 'Labor', unitOfMeasure: 'h', pricePerUnit: 45, maxUnitsPerHour: 3 },
    { id: 'res-pile', code: 'PILE-CREW', name: 'Piling Crew', type: 'Labor', unitOfMeasure: 'h', pricePerUnit: 120, maxUnitsPerHour: 2 },
    { id: 'res-crane', code: 'CRANE-150T', name: 'Crawler Crane 150T', type: 'Nonlabor', unitOfMeasure: 'h', pricePerUnit: 210, maxUnitsPerHour: 1 },
    { id: 'res-civil', code: 'CIVIL-CREW', name: 'Civil / Concrete Crew', type: 'Labor', unitOfMeasure: 'h', pricePerUnit: 80, maxUnitsPerHour: 3 },
    { id: 'res-steel', code: 'STEEL', name: 'Steel Piles', type: 'Material', unitOfMeasure: 't', pricePerUnit: 1150, maxUnitsPerHour: 0 },
  ];
}

/** A small marine berth project used as a demo and for tests. Calendar: 6-day Sat–Thu, 8 h/day. */
export function sampleProject(): Project {
  const cal = 'cal-gulf6';
  const d = (days: number) => days * 8;
  const A = (
    code: string,
    name: string,
    wbsId: string,
    days: number,
    type: ActivityType = 'TaskDependent',
    extra: Partial<Activity> = {},
  ): Activity => ({
    id: `act-${code}`,
    code,
    name,
    wbsId,
    calendarId: cal,
    type,
    percentCompleteType: 'Duration',
    originalDuration: d(days),
    remainingDuration: d(days),
    status: 'NotStarted',
    physicalPercent: 0,
    constraint: 'None',
    ...extra,
  });
  const codeMap: Record<string, [string, string]> = {
    A1000: ['cv-pm', 'av-off'], A1010: ['cv-pm', 'av-off'], A2000: ['cv-eng', 'av-off'], A2010: ['cv-eng', 'av-off'], A2020: ['cv-eng', 'av-off'],
    A3000: ['cv-prc', 'av-yard'], A3010: ['cv-prc', 'av-yard'], A4000: ['cv-civ', 'av-berth'], A4010: ['cv-civ', 'av-berth'], A4100: ['cv-civ', 'av-berth'],
    A4110: ['cv-civ', 'av-yard'], A4120: ['cv-civ', 'av-berth'], A4130: ['cv-civ', 'av-berth'], A5000: ['cv-eng', 'av-berth'], A5010: ['cv-pm', 'av-berth'],
  };
  const activities: Activity[] = [
    A('A1000', 'Notice to Proceed', 'w-mgmt', 0, 'StartMilestone', { actualStart: '2026-09-05T08:00', actualFinish: '2026-09-05T08:00', status: 'Completed' }),
    A('A1010', 'Project Management & Supervision', 'w-mgmt', 200, 'LevelOfEffort', { actualStart: '2026-09-05T08:00', remainingDuration: d(145) }),
    A('A2000', 'Geotechnical Investigation Review', 'w-eng', 10, 'TaskDependent', { actualStart: '2026-09-05T08:00', actualFinish: '2026-09-17T17:00', remainingDuration: 0 }),
    A('A2010', 'Berth Structural Design', 'w-eng', 30, 'TaskDependent', { actualStart: '2026-09-19T08:00', remainingDuration: d(4) }),
    A('A2020', 'Design Approval by Engineer', 'w-eng', 0, 'FinishMilestone'),
    A('A3000', 'Procure Steel Piles', 'w-proc', 40, 'TaskDependent', { actualStart: '2026-10-03T08:00', remainingDuration: d(14) }),
    A('A3010', 'Mobilise Piling Equipment', 'w-proc', 12),
    A('A4000', 'Install Steel Piles', 'w-pile', 36),
    A('A4010', 'Pile Cut-off & Infill Concrete', 'w-pile', 12),
    A('A4100', 'Pile Caps', 'w-deck', 18),
    A('A4110', 'Precast Deck Beams', 'w-deck', 24),
    A('A4120', 'Deck Slab In-situ Concrete', 'w-deck', 20),
    A('A4130', 'Fenders & Bollards', 'w-deck', 10),
    A('A5000', 'Testing & Commissioning', 'w-comm', 8),
    A('A5010', 'Berth Handover', 'w-comm', 0, 'FinishMilestone', { constraint: 'FinishOnOrBefore', constraintDate: '2027-04-29T17:00' }),
  ];
  for (const a of activities) {
    const cm = codeMap[a.code];
    if (cm) a.codes = { 'ct-resp': cm[0], 'ct-area': cm[1] };
  }
  const piles = activities.find((a) => a.code === 'A4000')!;
  piles.percentCompleteType = 'Physical';
  piles.steps = [
    { id: 'st-1', name: 'Set up piling gate & template', weight: 10, percentComplete: 0 },
    { id: 'st-2', name: 'Pitch and drive piles', weight: 70, percentComplete: 0 },
    { id: 'st-3', name: 'Dynamic pile testing', weight: 20, percentComplete: 0 },
  ];
  piles.udf = { 'udf-sub': 'Gulf Piling Co.', 'udf-qty': 96 };
  activities.find((a) => a.code === 'A4120')!.udf = { 'udf-sub': 'In-house', 'udf-qty': 1450 };
  activities.find((a) => a.code === 'A2010')!.udf = { 'udf-sub': 'Design consultant' };
  const R = (p: string, s: string, type: RelType = 'FS', lagDays = 0) => ({
    id: `rel-${p}-${s}-${type}`,
    predId: `act-${p}`,
    succId: `act-${s}`,
    type,
    lag: d(lagDays),
  });
  const relationships = [
    R('A1000', 'A2000'),
    R('A1000', 'A1010', 'SS'),
    R('A2000', 'A2010'),
    R('A2010', 'A2020'),
    R('A2010', 'A3000', 'SS', 10),
    R('A2020', 'A3010'),
    R('A3000', 'A4000', 'SS', 15),
    R('A3010', 'A4000'),
    R('A3000', 'A4000', 'FF', 5),
    R('A4000', 'A4010', 'SS', 6),
    R('A4000', 'A4010', 'FF', 2),
    R('A4010', 'A4100'),
    R('A2020', 'A4110', 'FS', 5),
    R('A4100', 'A4120'),
    R('A4110', 'A4120'),
    R('A4120', 'A4130', 'SS', 10),
    R('A4120', 'A5000'),
    R('A4130', 'A5000'),
    R('A5000', 'A5010'),
    R('A5010', 'A1010', 'FF'),
  ];
  const assignments: Assignment[] = [
    ['A2000', 'res-eng', d(10), 1],
    ['A2010', 'res-eng', d(30) * 2, 1],
    ['A3000', 'res-steel', 850, 0],
    ['A3010', 'res-crane', d(4), 0],
    ['A4000', 'res-pile', d(36) * 2, 0],
    ['A4000', 'res-crane', d(36), 0],
    ['A4010', 'res-civil', d(12) * 2, 0],
    ['A4100', 'res-civil', d(18) * 3, 0],
    ['A4110', 'res-crane', d(24), 0],
    ['A4120', 'res-civil', d(20) * 3, 0],
    ['A4130', 'res-civil', d(10), 0],
    ['A5000', 'res-eng', d(8), 0],
    ['A1010', 'res-eng', d(160), 0],
  ].map(([act, res, units], i) => {
    const price = sampleResources().find((r) => r.id === res)!.pricePerUnit;
    const a = activities.find((x) => x.code === act)!;
    const done = a.status === 'Completed';
    const frac = done ? 1 : a.actualStart ? 1 - a.remainingDuration / a.originalDuration : 0;
    const bu = units as number;
    return {
      id: `asg-${i + 1}`,
      activityId: a.id,
      resourceId: res as string,
      budgetedUnits: bu,
      actualUnits: Math.round(bu * frac * 1.08),
      remainingUnits: Math.round(bu * (1 - frac)),
      pricePerUnit: price,
    };
  });
  return {
    id: 'demo-berth',
    code: 'DEMO-BERTH',
    name: 'Demo – Marine Berth Construction',
    plannedStart: '2026-09-05T08:00',
    mustFinishBy: null,
    dataDate: '2026-11-08T08:00',
    defaultCalendarId: cal,
    wbs: [
      { id: 'w-mgmt', parentId: null, code: '1', name: 'Project Management', seq: 1 },
      { id: 'w-eng', parentId: null, code: '2', name: 'Engineering', seq: 2 },
      { id: 'w-proc', parentId: null, code: '3', name: 'Procurement & Mobilisation', seq: 3 },
      { id: 'w-cons', parentId: null, code: '4', name: 'Construction', seq: 4 },
      { id: 'w-pile', parentId: 'w-cons', code: '4.1', name: 'Piling', seq: 1 },
      { id: 'w-deck', parentId: 'w-cons', code: '4.2', name: 'Deck & Furniture', seq: 2 },
      { id: 'w-comm', parentId: null, code: '5', name: 'Commissioning & Handover', seq: 5 },
    ],
    activities,
    relationships,
    assignments,
    scheduleOptions: { ...DEFAULT_SCHEDULE_OPTIONS },
    baselineId: null,
    currency: 'OMR',
    codeTypes: [
      {
        id: 'ct-resp',
        name: 'Responsibility',
        values: [
          { id: 'cv-eng', code: 'ENG', description: 'Engineering Dept.', color: '#4f7cc2' },
          { id: 'cv-prc', code: 'PRC', description: 'Procurement', color: '#b07ac9' },
          { id: 'cv-civ', code: 'CIV', description: 'Civil / Marine Works', color: '#2f9c63' },
          { id: 'cv-pm', code: 'PM', description: 'Project Management', color: '#888888' },
        ],
      },
      {
        id: 'ct-area',
        name: 'Area',
        values: [
          { id: 'av-off', code: 'OFF', description: 'Offices / Design' },
          { id: 'av-yard', code: 'YARD', description: 'Fabrication Yard' },
          { id: 'av-berth', code: 'BERTH', description: 'Berth Line' },
        ],
      },
    ],
    udfs: [
      { id: 'udf-sub', name: 'Subcontractor', dataType: 'Text' },
      { id: 'udf-qty', name: 'Quantity', dataType: 'Number' },
      { id: 'udf-rempct', name: 'Remaining %', dataType: 'Formula', formula: '[Remaining Duration] / [Original Duration] * 100', format: 'Percent', decimals: 1 },
      { id: 'udf-slip', name: 'Slip vs BL (cal days)', dataType: 'Formula', formula: 'IF(ISBLANK([BL Project Finish]), BLANK(), [Finish] - [BL Project Finish])', format: 'Number', decimals: 0 },
    ],
    costAccounts: [
      { id: 'acc-1', code: '100', name: 'Direct Costs' },
      { id: 'acc-11', code: '110', name: 'Plant & Marine Spread', parentId: 'acc-1' },
      { id: 'acc-2', code: '200', name: 'Indirect Costs' },
    ],
    expenses: [
      { id: 'exp-1', activityId: 'act-A3010', name: 'Barge transport of piling rig', costAccountId: 'acc-11', budgetCost: 18000, actualCost: 0, remainingCost: 18000 },
      { id: 'exp-2', activityId: 'act-A2010', name: 'Third-party design check', costAccountId: 'acc-2', budgetCost: 6500, actualCost: 4000, remainingCost: 2500 },
    ],
  };
}
