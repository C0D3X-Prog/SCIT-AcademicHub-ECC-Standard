import {
  Activity,
  ActivityScore,
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  ComponentLabels,
  ComponentWeights,
  ComputedPeriodGrade,
  ComputedSemestralGrade,
  Department,
  GradeRemarks,
  GRADING_PERIODS,
  GradingPeriod,
  GradingRubricItem,
  IncStatus,
  PeriodGradeInput,
  PeriodMaxConfig,
  PeriodWeights,
  SystemSettings,
} from '../types/academic';

export const DEFAULT_COMPONENT_WEIGHTS: ComponentWeights = {
  qa: 30,
  attendance: 20,
  exam: 50,
};

export const DEFAULT_COMPONENT_LABELS: ComponentLabels = {
  qa: 'Q/A & Activities',
  attendance: 'Attendance',
  exam: 'Exam',
};

export const DEFAULT_GRADING_RUBRIC: GradingRubricItem[] = [
  {
    id: 'rubric-qa',
    name: 'Q/A & Activities',
    category: 'qa',
    weight: 30,
    description: 'Quizzes, assignments, activities, and scored checklists',
  },
  {
    id: 'rubric-att',
    name: 'Attendance',
    category: 'attendance',
    weight: 20,
    description: 'Class attendance and attitude participation',
  },
  {
    id: 'rubric-exam',
    name: 'Exam',
    category: 'exam',
    weight: 50,
    description: 'Periodic major examinations',
  },
];

export const DEFAULT_PERIOD_WEIGHTS: PeriodWeights = {
  Prelim: 20,
  Premid: 20,
  Midterm: 20,
  Prefinal: 20,
  Final: 20,
};

export const DEFAULT_PERIOD_MAX: PeriodMaxConfig = {
  qaMax: 50,
  profMax: 0,
  attMax: 3,
  attitudeMax: 15,
  examMax: 50,
};

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Institutional 60/40 transmutation formula observed across all class record sheets:
 * Equivalent = (rawTotal / maxTotal) * 60 + 40
 * Zero or missing raw score yields 40.00.
 */
export function computeEquivalent(rawTotal: number, maxTotal: number): number {
  if (!Number.isFinite(maxTotal) || maxTotal <= 0 || !Number.isFinite(rawTotal) || rawTotal <= 0) {
    return 40;
  }
  const ratio = Math.min(1, Math.max(0, rawTotal / maxTotal));
  return round2(ratio * 60 + 40);
}

export interface ChecklistBucketContribution {
  points: number;
  maxPoints: number;
}

export function computePeriodGrade(
  input: PeriodGradeInput,
  maxConfig: PeriodMaxConfig,
  weights: ComponentWeights = DEFAULT_COMPONENT_WEIGHTS,
  passingGrade = 75,
  _isIncomplete = false,
  checklistBucket?: ChecklistBucketContribution
): ComputedPeriodGrade {
  const checklistPoints = checklistBucket
    ? Math.max(0, Number(checklistBucket.points) || 0)
    : 0;
  const checklistMax = checklistBucket
    ? Math.max(0, Number(checklistBucket.maxPoints) || 0)
    : 0;
  const qaRaw = round2(Math.max(0, input.qaScore) + checklistPoints);
  const qaMax = round2(Math.max(0, maxConfig.qaMax) + checklistMax);
  const qaEquivalent = computeEquivalent(qaRaw, qaMax);
  const qaWeighted = round2(qaEquivalent * (weights.qa / 100));

  const attRaw = round2(Math.max(0, input.attScore) + Math.max(0, input.attitudeScore));
  const attMax = round2(Math.max(0, maxConfig.attMax) + Math.max(0, maxConfig.attitudeMax));
  const attEquivalent = computeEquivalent(attRaw, attMax);
  const attWeighted = round2(attEquivalent * (weights.attendance / 100));

  const examRaw = round2(Math.max(0, input.examScore));
  const examMax = round2(Math.max(0, maxConfig.examMax));
  const examEquivalent = computeEquivalent(examRaw, examMax);
  const examWeighted = round2(examEquivalent * (weights.exam / 100));

  const withDecimal = round2(qaWeighted + attWeighted + examWeighted);
  const roundOff = Math.round(withDecimal);
  const adjustment = round2(input.adjustment || 0);
  const exactFinal = round2(withDecimal + adjustment);
  const grade = Math.round(exactFinal);

  const remarks: GradeRemarks = exactFinal >= passingGrade ? 'Passed' : 'Failed';

  return {
    qaRaw,
    qaMax,
    qaEquivalent,
    qaWeighted,
    attRaw,
    attMax,
    attEquivalent,
    attWeighted,
    examRaw,
    examMax,
    examEquivalent,
    examWeighted,
    withDecimal,
    roundOff,
    adjustment,
    exactFinal,
    grade,
    remarks,
  };
}

export function computeSemestralGrade(
  periodResults: Record<GradingPeriod, ComputedPeriodGrade>,
  finalAdjustment = 0,
  periodWeights: PeriodWeights = DEFAULT_PERIOD_WEIGHTS,
  passingGrade = 75,
  incStatus: IncStatus = 'INCOMPLETE'
): ComputedSemestralGrade {
  let weightedSum = 0;
  for (const period of GRADING_PERIODS) {
    const res = periodResults[period];
    const w = periodWeights[period] ?? 20;
    weightedSum += (res ? res.exactFinal : 40) * (w / 100);
  }

  const semestralWithDecimal = round2(weightedSum);
  const roundOff = Math.round(semestralWithDecimal);
  const adj = round2(finalAdjustment || 0);
  const finalExact = round2(semestralWithDecimal + adj);
  const finalGrade = Math.round(finalExact);

  const remarks: GradeRemarks = finalExact >= passingGrade ? 'Passed' : 'Failed';

  return {
    semestralWithDecimal,
    roundOff,
    finalAdjustment: adj,
    finalExact,
    finalGrade,
    remarks,
    incStatus,
  };
}

export function attendancePointsForStatus(status: AttendanceStatus): number {
  switch (status) {
    case 'Present':
      return 1;
    case 'Excused':
      return 1;
    case 'Late':
      return 0.75;
    case 'Absent':
      return 0;
  }
}

export function computeAttendanceSummaryForStudent(
  sessions: AttendanceSession[],
  records: AttendanceRecord[],
  studentId: string
): {
  present: number;
  late: number;
  excused: number;
  absent: number;
  points: number;
  maxPoints: number;
  ratePercent: number;
} {
  const finalizedSessions = sessions.filter((s) => s.status !== 'open');
  const sessionIds = new Set(finalizedSessions.map((s) => s.id));
  const bySession = new Map<string, AttendanceStatus>();
  for (const r of records) {
    if (r.studentId === studentId && sessionIds.has(r.sessionId)) {
      bySession.set(r.sessionId, r.status);
    }
  }

  let present = 0;
  let late = 0;
  let excused = 0;
  let absent = 0;
  let points = 0;

  for (const s of finalizedSessions) {
    const status = bySession.get(s.id) ?? 'Present';
    if (status === 'Present') present++;
    else if (status === 'Late') late++;
    else if (status === 'Excused') excused++;
    else absent++;
    points += attendancePointsForStatus(status);
  }

  const maxPoints = finalizedSessions.length;
  const roundedPoints = round2(points);
  const ratePercent = maxPoints > 0 ? round2((roundedPoints / maxPoints) * 100) : 100;

  return {
    present,
    late,
    excused,
    absent,
    points: roundedPoints,
    maxPoints,
    ratePercent,
  };
}

export function aggregateActivitiesForStudent(
  activities: Activity[],
  scores: ActivityScore[],
  studentId: string
): {
  qaScore: number;
  qaMax: number;
  profScore: number;
  profMax: number;
  attitudeScore: number;
  attitudeMax: number;
  examScore: number;
  examMax: number;
} {
  const scoreMap = new Map<string, number>();
  for (const s of scores) {
    if (s.studentId === studentId) {
      scoreMap.set(s.activityId, s.score);
    }
  }

  let qaScore = 0;
  let qaMax = 0;
  let profScore = 0;
  let profMax = 0;
  let attitudeScore = 0;
  let attitudeMax = 0;
  let examScore = 0;
  let examMax = 0;

  for (const a of activities) {
    const val = scoreMap.get(a.id) ?? 0;
    if (a.type === 'Quiz' || a.type === 'Assignment') {
      qaScore += val;
      qaMax += a.maxScore;
    } else if (a.type === 'Professionalism') {
      profScore += val;
      profMax += a.maxScore;
    } else if (a.type === 'Participation') {
      attitudeScore += val;
      attitudeMax += a.maxScore;
    } else if (a.type === 'Examination') {
      examScore += val;
      examMax += a.maxScore;
    }
  }

  return {
    qaScore: round2(qaScore),
    qaMax: round2(qaMax),
    profScore: round2(profScore),
    profMax: round2(profMax),
    attitudeScore: round2(attitudeScore),
    attitudeMax: round2(attitudeMax),
    examScore: round2(examScore),
    examMax: round2(examMax),
  };
}

export function validateWeightsSum(weights: number[]): boolean {
  const total = round2(weights.reduce((acc, n) => acc + n, 0));
  return Math.abs(total - 100) < 0.01;
}

export function deriveComponentPolicyFromRubric(rubric: GradingRubricItem[]): {
  componentWeights: ComponentWeights;
  componentLabels: ComponentLabels;
} {
  const namesByCat: Record<'qa' | 'attendance' | 'exam', string[]> = {
    qa: [],
    attendance: [],
    exam: [],
  };
  const sumsByCat: Record<'qa' | 'attendance' | 'exam', number> = {
    qa: 0,
    attendance: 0,
    exam: 0,
  };

  for (const item of rubric) {
    const cat = item.category;
    const trimmedName = item.name.trim();
    if (trimmedName) {
      namesByCat[cat].push(trimmedName);
    }
    sumsByCat[cat] = round2(sumsByCat[cat] + (Number(item.weight) || 0));
  }

  return {
    componentWeights: {
      qa: sumsByCat.qa,
      attendance: sumsByCat.attendance,
      exam: sumsByCat.exam,
    },
    componentLabels: {
      qa: namesByCat.qa.length > 0 ? namesByCat.qa.join(' + ') : DEFAULT_COMPONENT_LABELS.qa,
      attendance:
        namesByCat.attendance.length > 0
          ? namesByCat.attendance.join(' + ')
          : DEFAULT_COMPONENT_LABELS.attendance,
      exam:
        namesByCat.exam.length > 0
          ? namesByCat.exam.join(' + ')
          : DEFAULT_COMPONENT_LABELS.exam,
    },
  };
}

export function buildRubricFromComponentPolicy(
  componentWeights: ComponentWeights,
  componentLabels: ComponentLabels
): GradingRubricItem[] {
  return [
    {
      id: 'rubric-qa',
      name: componentLabels.qa.trim() || DEFAULT_COMPONENT_LABELS.qa,
      category: 'qa',
      weight: componentWeights.qa,
      description: 'Quizzes, assignments, activities, and scored checklists',
    },
    {
      id: 'rubric-att',
      name: componentLabels.attendance.trim() || DEFAULT_COMPONENT_LABELS.attendance,
      category: 'attendance',
      weight: componentWeights.attendance,
      description: 'Class attendance and attitude participation',
    },
    {
      id: 'rubric-exam',
      name: componentLabels.exam.trim() || DEFAULT_COMPONENT_LABELS.exam,
      category: 'exam',
      weight: componentWeights.exam,
      description: 'Periodic major examinations',
    },
  ];
}

export function resolveDepartmentWeights(
  department?: Pick<
    Department,
    'componentWeights' | 'periodWeights' | 'componentLabels' | 'gradingRubric'
  > | null,
  settings?: Pick<SystemSettings, 'defaultComponentWeights' | 'defaultPeriodWeights'> | null
): {
  componentWeights: ComponentWeights;
  periodWeights: PeriodWeights;
  componentLabels: ComponentLabels;
  gradingRubric: GradingRubricItem[];
} {
  const pwSource =
    department?.periodWeights ??
    settings?.defaultPeriodWeights ??
    DEFAULT_PERIOD_WEIGHTS;

  const periodWeights: PeriodWeights = {
    Prelim: pwSource.Prelim,
    Premid: pwSource.Premid,
    Midterm: pwSource.Midterm,
    Prefinal: pwSource.Prefinal,
    Final: pwSource.Final,
  };

  if (Array.isArray(department?.gradingRubric) && department.gradingRubric.length > 0) {
    const gradingRubric = department.gradingRubric.map((item, idx) => {
      const trimmedName = item.name.trim();
      const normalizedName =
        trimmedName === 'Q/A & Prof'
          ? DEFAULT_COMPONENT_LABELS.qa
          : trimmedName || `Component ${idx + 1}`;
      const rawDesc = item.description?.trim() ?? '';
      const normalizedDesc =
        rawDesc === 'Quizzes, assignments, activities, and professionalism'
          ? 'Quizzes, assignments, activities, and scored checklists'
          : rawDesc;
      return {
        id: item.id || `rubric-${idx + 1}`,
        name: normalizedName,
        category: item.category,
        weight: Number(item.weight) || 0,
        description: normalizedDesc,
      };
    });
    const derived = deriveComponentPolicyFromRubric(gradingRubric);
    return {
      componentWeights: derived.componentWeights,
      componentLabels: derived.componentLabels,
      periodWeights,
      gradingRubric,
    };
  }

  const cwSource =
    department?.componentWeights ??
    settings?.defaultComponentWeights ??
    DEFAULT_COMPONENT_WEIGHTS;
  const labelSource = department?.componentLabels;

  const componentWeights: ComponentWeights = {
    qa: cwSource.qa,
    attendance: cwSource.attendance,
    exam: cwSource.exam,
  };
  const rawQaLabel = labelSource?.qa?.trim() ?? '';
  const componentLabels: ComponentLabels = {
    qa:
      rawQaLabel && rawQaLabel !== 'Q/A & Prof'
        ? rawQaLabel
        : DEFAULT_COMPONENT_LABELS.qa,
    attendance: labelSource?.attendance?.trim() || DEFAULT_COMPONENT_LABELS.attendance,
    exam: labelSource?.exam?.trim() || DEFAULT_COMPONENT_LABELS.exam,
  };

  return {
    componentWeights,
    periodWeights,
    componentLabels,
    gradingRubric: buildRubricFromComponentPolicy(componentWeights, componentLabels),
  };
}

export function weightsMatch(
  a: { componentWeights: ComponentWeights; periodWeights: PeriodWeights },
  b: { componentWeights: ComponentWeights; periodWeights: PeriodWeights }
): boolean {
  const compMatches =
    round2(a.componentWeights.qa) === round2(b.componentWeights.qa) &&
    round2(a.componentWeights.attendance) === round2(b.componentWeights.attendance) &&
    round2(a.componentWeights.exam) === round2(b.componentWeights.exam);

  if (!compMatches) return false;

  return GRADING_PERIODS.every(
    (p) => round2(a.periodWeights[p]) === round2(b.periodWeights[p])
  );
}

export interface StudentRecordSummary {
  periodGrades: Partial<Record<GradingPeriod, ComputedPeriodGrade>>;
  recordedPeriodsCount: number;
  isCompleteSemestral: boolean;
  exactAverage: number | null;
  roundedAverage: number | null;
  remarks: GradeRemarks | null;
}

export function computeStudentRecordSummary(params: {
  studentId: string;
  grades: ReadonlyArray<PeriodGradeInput & { studentId: string; period: GradingPeriod }>;
  periodMaxScores: Record<GradingPeriod, PeriodMaxConfig>;
  componentWeights: ComponentWeights;
  periodWeights: PeriodWeights;
  passingGrade: number;
  finalAdjustment?: number;
  incStatus?: IncStatus;
  checklistBuckets?: Partial<Record<GradingPeriod, ChecklistBucketContribution>>;
}): StudentRecordSummary {
  const {
    studentId,
    grades,
    periodMaxScores,
    componentWeights,
    periodWeights,
    passingGrade,
    finalAdjustment = 0,
    incStatus = 'INCOMPLETE',
    checklistBuckets,
  } = params;

  const periodGrades: Partial<Record<GradingPeriod, ComputedPeriodGrade>> = {};
  let recordedPeriodsCount = 0;

  for (const period of GRADING_PERIODS) {
    const row = grades.find((g) => g.studentId === studentId && g.period === period);
    const bucket = checklistBuckets?.[period];
    const hasChecklistMax = Boolean(bucket && bucket.maxPoints > 0);
    if (!row && !hasChecklistMax) continue;
    const input: PeriodGradeInput = row ?? {
      qaScore: 0,
      profScore: 0,
      attScore: 0,
      attitudeScore: 0,
      examScore: 0,
      adjustment: 0,
    };
    periodGrades[period] = computePeriodGrade(
      input,
      periodMaxScores[period],
      componentWeights,
      passingGrade,
      false,
      bucket
    );
    recordedPeriodsCount++;
  }

  if (recordedPeriodsCount === 0) {
    return {
      periodGrades,
      recordedPeriodsCount: 0,
      isCompleteSemestral: false,
      exactAverage: null,
      roundedAverage: null,
      remarks: null,
    };
  }

  if (recordedPeriodsCount === GRADING_PERIODS.length) {
    const sem = computeSemestralGrade(
      periodGrades as Record<GradingPeriod, ComputedPeriodGrade>,
      finalAdjustment,
      periodWeights,
      passingGrade,
      incStatus
    );
    return {
      periodGrades,
      recordedPeriodsCount,
      isCompleteSemestral: true,
      exactAverage: sem.finalExact,
      roundedAverage: sem.finalGrade,
      remarks: sem.remarks,
    };
  }

  let weightedSum = 0;
  let weightTotal = 0;
  for (const period of GRADING_PERIODS) {
    const comp = periodGrades[period];
    if (!comp) continue;
    const w = periodWeights[period] ?? 20;
    weightedSum += comp.exactFinal * w;
    weightTotal += w;
  }

  const baseAverage = weightTotal > 0 ? weightedSum / weightTotal : 0;
  const exactAverage = round2(baseAverage + (finalAdjustment || 0));
  const roundedAverage = Math.round(exactAverage);
  const remarks: GradeRemarks = exactAverage >= passingGrade ? 'Passed' : 'Failed';

  return {
    periodGrades,
    recordedPeriodsCount,
    isCompleteSemestral: false,
    exactAverage,
    roundedAverage,
    remarks,
  };
}

export interface StudentSemestralStanding {
  evaluatedPeriods: GradingPeriod[];
  periodGrades: Partial<Record<GradingPeriod, ComputedPeriodGrade>>;
  exactStanding: number | null;
  roundedStanding: number | null;
  remarks: GradeRemarks | null;
  isPassing: boolean;
}

export function computeStudentSemestralStanding(params: {
  studentId: string;
  grades: ReadonlyArray<PeriodGradeInput & { studentId: string; period: GradingPeriod }>;
  evaluatedPeriods: readonly GradingPeriod[];
  periodMaxScores: Record<GradingPeriod, PeriodMaxConfig>;
  componentWeights: ComponentWeights;
  periodWeights: PeriodWeights;
  passingGrade: number;
  finalAdjustment?: number;
  incStatus?: IncStatus;
  checklistBuckets?: Partial<Record<GradingPeriod, ChecklistBucketContribution>>;
}): StudentSemestralStanding {
  const {
    studentId,
    grades,
    evaluatedPeriods,
    periodMaxScores,
    componentWeights,
    periodWeights,
    passingGrade,
    finalAdjustment = 0,
    incStatus = 'INCOMPLETE',
    checklistBuckets,
  } = params;

  const gradeByPeriod = new Map<GradingPeriod, PeriodGradeInput>();
  for (const g of grades) {
    if (g.studentId === studentId) {
      gradeByPeriod.set(g.period, g);
    }
  }

  const periodGrades: Partial<Record<GradingPeriod, ComputedPeriodGrade>> = {};
  let weightedSum = 0;
  let weightTotal = 0;

  for (const period of evaluatedPeriods) {
    const input = gradeByPeriod.get(period) ?? {
      qaScore: 0,
      profScore: 0,
      attScore: 0,
      attitudeScore: 0,
      examScore: 0,
      adjustment: 0,
    };
    const comp = computePeriodGrade(
      input,
      periodMaxScores[period],
      componentWeights,
      passingGrade,
      false,
      checklistBuckets?.[period]
    );
    periodGrades[period] = comp;
    const w = periodWeights[period] ?? 20;
    weightedSum += comp.exactFinal * w;
    weightTotal += w;
  }

  if (evaluatedPeriods.length === 0 || weightTotal <= 0) {
    return {
      evaluatedPeriods: [...evaluatedPeriods],
      periodGrades,
      exactStanding: null,
      roundedStanding: null,
      remarks: null,
      isPassing: false,
    };
  }

  const exactStanding = round2(weightedSum / weightTotal + (finalAdjustment || 0));
  const roundedStanding = Math.round(exactStanding);
  const remarks: GradeRemarks =
    incStatus === 'DROPPED' || incStatus === 'FAILED'
      ? 'Failed'
      : exactStanding >= passingGrade
        ? 'Passed'
        : 'Failed';
  const isPassing =
    incStatus !== 'DROPPED' &&
    incStatus !== 'FAILED' &&
    exactStanding >= passingGrade;

  return {
    evaluatedPeriods: [...evaluatedPeriods],
    periodGrades,
    exactStanding,
    roundedStanding,
    remarks,
    isPassing,
  };
}


