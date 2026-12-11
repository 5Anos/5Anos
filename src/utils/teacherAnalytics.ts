import { User, ActivityProgress, ThemeDefinition, ThemeVisibilityMap, QuizVisibilityMap } from '../types';
import { ALL_THEMES } from '../data/allThemesData';
import {
  getStudentThemeBreakdown,
  getThemeRegularChallenges,
  StudentThemeBreakdown,
} from './progressCalculator';
import { getQualitativeLevel } from './exportUtils';

export type ProgressStatusFilter = 'all' | 'completed' | 'in_progress' | 'not_started';

export type MentionBucketKey =
  | 'muito_bom'
  | 'bom'
  | 'suficiente'
  | 'insuficiente'
  | 'muito_fraco'
  | 'por_realizar';

export interface MentionDistributionItem {
  key: MentionBucketKey;
  label: string;
  count: number;
  percentage: number;
  barClass: string;
  textClass: string;
}

export interface ChallengeDifficultyStat {
  challengeId: string;
  challengeIndex: number;
  title: string;
  themeId: string;
  themeNumber: number;
  themeTitle: string;
  attemptedCount: number;
  completedCount: number;
  totalStudents: number;
  avgScore: number; // 0-100 across attempted (or 0 if none)
  completionRate: number; // 0-100 across totalStudents
  avgAttempts: number;
  isHardest?: boolean;
}

export interface ThemeQuizSummaryStat {
  attemptedCount: number;
  completedCount: number;
  totalStudents: number;
  avgOfficialScore: number;
  avgBestScore: number;
  improvedCount: number;
  completionRate: number;
}

export interface ThemeDifficultySummary {
  theme: ThemeDefinition;
  challenges: ChallengeDifficultyStat[];
  quiz: ThemeQuizSummaryStat;
  avgThemeCompletionPct: number;
}

export interface TurmaSummaryRow {
  turma: string;
  studentCount: number;
  activeCount: number;
  activePct: number;
  avgThemeCompletionPct: number;
  quizzesAttempted: number;
  quizzesPossible: number;
  avgQuizOfficialScore: number | null;
  avgPoints: number;
  supportCount: number;
}

export interface SupportAlertStudent {
  student: User;
  daysSinceLastActivity: number | null; // null => never recorded
  lastActivityDateIso: string | null;
  isInactive: boolean;
  missingVisibleQuizzes: { themeId: string; themeNumber: number; themeTitle: string }[];
  lowScoreQuizzes: { themeId: string; themeNumber: number; themeTitle: string; officialScore: number; bestScore: number; mention: string }[];
  reasonsCount: number;
}

export interface TeacherOverviewStats {
  totalStudents: number;
  activeStudents: number;
  activePct: number;
  avgCompletionPct: number;
  quizzesAttemptedCount: number;
  avgQuizOfficialScore: number | null;
  avgQuizMention: string | null;
  supportAlertStudents: SupportAlertStudent[];
  mentionDistribution: MentionDistributionItem[];
  turmaSummaries: TurmaSummaryRow[];
  themeSummaries: ThemeDifficultySummary[];
  hardestChallenges: ChallengeDifficultyStat[];
}

export function getStudentProgressList(
  student: User,
  progressMap: Record<string, ActivityProgress[]>
): ActivityProgress[] {
  return progressMap[student.id] || (student.email ? progressMap[student.email] : undefined) || [];
}

/**
 * Finds the most recent ISO timestamp for a student across user.lastActivity and progress records.
 */
export function getStudentLastActivityTimestamp(
  student: User,
  studentProgress: ActivityProgress[]
): string | null {
  const candidates: number[] = [];
  const pushDate = (val?: string | null) => {
    if (!val) return;
    const ms = Date.parse(val);
    if (!Number.isNaN(ms) && ms > 0) {
      candidates.push(ms);
    }
  };

  pushDate(student.lastActivity?.timestamp);
  studentProgress.forEach((p) => {
    pushDate(p.lastUpdated);
    pushDate(p.firstAttemptDate);
  });

  if (candidates.length === 0) return null;
  const maxMs = Math.max(...candidates);
  return new Date(maxMs).toISOString();
}

export function getDaysSinceTimestamp(iso: string | null, nowMs: number = Date.now()): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const diffDays = Math.floor((nowMs - ms) / (1000 * 60 * 60 * 24));
  return Math.max(0, diffDays);
}

/**
 * Classifies a student's progress status for either a specific theme or all active themes.
 */
export function getStudentProgressStatusForTheme(
  breakdown: StudentThemeBreakdown
): Exclude<ProgressStatusFilter, 'all'> {
  if (breakdown.isFullyCompleted) return 'completed';
  const hasAnyAttempt =
    breakdown.challenges.some((c) => c.attempts > 0) ||
    breakdown.quiz.attempts > 0 ||
    breakdown.completedActivitiesCount > 0;
  return hasAnyAttempt ? 'in_progress' : 'not_started';
}

export function getStudentGlobalProgressStatus(
  student: User,
  studentProgress: ActivityProgress[],
  activeThemes: ThemeDefinition[]
): Exclude<ProgressStatusFilter, 'all'> {
  const themesToCheck = activeThemes.length > 0 ? activeThemes : ALL_THEMES;
  const breakdowns = themesToCheck.map((t) => getStudentThemeBreakdown(student, studentProgress, t));

  const allCompleted = breakdowns.length > 0 && breakdowns.every((b) => b.isFullyCompleted);
  if (allCompleted) return 'completed';

  const hasAnyActivity =
    breakdowns.some(
      (b) =>
        b.completedActivitiesCount > 0 ||
        b.challenges.some((c) => c.attempts > 0) ||
        b.quiz.attempts > 0
    ) ||
    (student.points || 0) > 0;

  return hasAnyActivity ? 'in_progress' : 'not_started';
}

/**
 * Computes difficulty metrics for every challenge + quiz inside a single theme.
 */
export function computeThemeDifficultySummary(
  students: User[],
  progressMap: Record<string, ActivityProgress[]>,
  theme: ThemeDefinition
): ThemeDifficultySummary {
  const regularChallenges = getThemeRegularChallenges(theme);
  const totalStudents = students.length;

  const chStats = regularChallenges.map((ch, idx) => ({
    challengeId: ch.id,
    challengeIndex: idx,
    title: ch.title.pt,
    themeId: theme.id,
    themeNumber: theme.number,
    themeTitle: theme.title.pt,
    scoreSum: 0,
    attemptsSum: 0,
    attemptedCount: 0,
    completedCount: 0,
  }));

  let quizAttemptedCount = 0;
  let quizCompletedCount = 0;
  let quizOfficialSum = 0;
  let quizBestSum = 0;
  let quizImprovedCount = 0;
  let themePctSum = 0;

  students.forEach((student) => {
    const sProg = getStudentProgressList(student, progressMap);
    const breakdown = getStudentThemeBreakdown(student, sProg, theme);
    themePctSum += breakdown.percentage;

    breakdown.challenges.forEach((ch, idx) => {
      const target = chStats[idx];
      if (!target) return;
      if (ch.attempts > 0) {
        target.attemptedCount += 1;
        target.scoreSum += ch.score;
        target.attemptsSum += ch.attempts;
      }
      if (ch.completed) {
        target.completedCount += 1;
      }
    });

    if (breakdown.quiz.attempts > 0) {
      quizAttemptedCount += 1;
      quizOfficialSum += breakdown.quiz.officialScore;
      quizBestSum += breakdown.quiz.bestScore;
      if (breakdown.quiz.bestScore > breakdown.quiz.officialScore) {
        quizImprovedCount += 1;
      }
    }
    if (breakdown.quiz.completed) {
      quizCompletedCount += 1;
    }
  });

  const challenges: ChallengeDifficultyStat[] = chStats.map((item) => ({
    challengeId: item.challengeId,
    challengeIndex: item.challengeIndex,
    title: item.title,
    themeId: item.themeId,
    themeNumber: item.themeNumber,
    themeTitle: item.themeTitle,
    attemptedCount: item.attemptedCount,
    completedCount: item.completedCount,
    totalStudents,
    avgScore: item.attemptedCount > 0 ? Math.round(item.scoreSum / item.attemptedCount) : 0,
    completionRate: totalStudents > 0 ? Math.round((item.completedCount / totalStudents) * 100) : 0,
    avgAttempts: item.attemptedCount > 0 ? Number((item.attemptsSum / item.attemptedCount).toFixed(1)) : 0,
  }));

  // Mark the hardest attempted challenge if average is below 85% or clearly lowest
  const attemptedChallenges = challenges.filter((c) => c.attemptedCount > 0);
  if (attemptedChallenges.length > 0) {
    let hardest = attemptedChallenges[0];
    for (const c of attemptedChallenges) {
      if (
        c.avgScore < hardest.avgScore ||
        (c.avgScore === hardest.avgScore && c.completionRate < hardest.completionRate)
      ) {
        hardest = c;
      }
    }
    if (hardest.avgScore < 90 || hardest.completionRate < 80) {
      hardest.isHardest = true;
    }
  }

  return {
    theme,
    challenges,
    quiz: {
      attemptedCount: quizAttemptedCount,
      completedCount: quizCompletedCount,
      totalStudents,
      avgOfficialScore: quizAttemptedCount > 0 ? Math.round(quizOfficialSum / quizAttemptedCount) : 0,
      avgBestScore: quizAttemptedCount > 0 ? Math.round(quizBestSum / quizAttemptedCount) : 0,
      improvedCount: quizImprovedCount,
      completionRate: totalStudents > 0 ? Math.round((quizAttemptedCount / totalStudents) * 100) : 0,
    },
    avgThemeCompletionPct: totalStudents > 0 ? Math.round(themePctSum / totalStudents) : 0,
  };
}

/**
 * Computes mention distribution across selected theme(s) for a group of students.
 */
export function computeMentionDistribution(
  students: User[],
  progressMap: Record<string, ActivityProgress[]>,
  themes: ThemeDefinition[]
): MentionDistributionItem[] {
  const counts: Record<MentionBucketKey, number> = {
    muito_bom: 0,
    bom: 0,
    suficiente: 0,
    insuficiente: 0,
    muito_fraco: 0,
    por_realizar: 0,
  };

  students.forEach((student) => {
    const sProg = getStudentProgressList(student, progressMap);
    themes.forEach((theme) => {
      const breakdown = getStudentThemeBreakdown(student, sProg, theme);
      if (breakdown.quiz.attempts === 0) {
        counts.por_realizar += 1;
      } else {
        const s = breakdown.quiz.officialScore;
        if (s >= 90) counts.muito_bom += 1;
        else if (s >= 70) counts.bom += 1;
        else if (s >= 50) counts.suficiente += 1;
        else if (s >= 20) counts.insuficiente += 1;
        else counts.muito_fraco += 1;
      }
    });
  });

  const totalSlots = Math.max(1, students.length * themes.length);

  const specs: { key: MentionBucketKey; label: string; barClass: string; textClass: string }[] = [
    { key: 'muito_bom', label: 'Muito Bom (90–100%)', barClass: 'bg-emerald-500', textClass: 'text-emerald-700' },
    { key: 'bom', label: 'Bom (70–89%)', barClass: 'bg-sky-500', textClass: 'text-sky-700' },
    { key: 'suficiente', label: 'Suficiente (50–69%)', barClass: 'bg-amber-400', textClass: 'text-amber-700' },
    { key: 'insuficiente', label: 'Insuficiente (20–49%)', barClass: 'bg-orange-500', textClass: 'text-orange-700' },
    { key: 'muito_fraco', label: 'Muito Fraco (0–19%)', barClass: 'bg-rose-500', textClass: 'text-rose-700' },
    { key: 'por_realizar', label: 'Por realizar', barClass: 'bg-slate-200', textClass: 'text-slate-600' },
  ];

  return specs.map((spec) => ({
    key: spec.key,
    label: spec.label,
    count: counts[spec.key],
    percentage: Math.round((counts[spec.key] / totalSlots) * 100),
    barClass: spec.barClass,
    textClass: spec.textClass,
  }));
}

/**
 * Identifies students who need pedagogical support (inactivity, missing visible quizzes, or <50% quiz scores).
 */
export function computeSupportAlerts(
  students: User[],
  progressMap: Record<string, ActivityProgress[]>,
  themeVisibility: ThemeVisibilityMap,
  quizVisibility: QuizVisibilityMap,
  inactivityThresholdDays: number = 14
): SupportAlertStudent[] {
  const visibleQuizThemes = ALL_THEMES.filter(
    (t) => themeVisibility[t.id] !== false && quizVisibility[t.id] === true
  );
  const nowMs = Date.now();
  const alerts: SupportAlertStudent[] = [];

  students.forEach((student) => {
    const sProg = getStudentProgressList(student, progressMap);
    const lastIso = getStudentLastActivityTimestamp(student, sProg);
    const daysSince = getDaysSinceTimestamp(lastIso, nowMs);
    const isInactive = daysSince === null || daysSince >= inactivityThresholdDays;

    const missingVisibleQuizzes: SupportAlertStudent['missingVisibleQuizzes'] = [];
    const lowScoreQuizzes: SupportAlertStudent['lowScoreQuizzes'] = [];

    ALL_THEMES.forEach((theme) => {
      const breakdown = getStudentThemeBreakdown(student, sProg, theme);
      const isQuizOpen = visibleQuizThemes.some((vt) => vt.id === theme.id);

      if (isQuizOpen && breakdown.quiz.attempts === 0) {
        missingVisibleQuizzes.push({
          themeId: theme.id,
          themeNumber: theme.number,
          themeTitle: theme.title.pt,
        });
      }

      if (breakdown.quiz.attempts > 0 && breakdown.quiz.officialScore < 50) {
        lowScoreQuizzes.push({
          themeId: theme.id,
          themeNumber: theme.number,
          themeTitle: theme.title.pt,
          officialScore: breakdown.quiz.officialScore,
          bestScore: breakdown.quiz.bestScore,
          mention: getQualitativeLevel(breakdown.quiz.officialScore),
        });
      }
    });

    const reasonsCount =
      (isInactive ? 1 : 0) +
      (missingVisibleQuizzes.length > 0 ? 1 : 0) +
      (lowScoreQuizzes.length > 0 ? 1 : 0);

    if (reasonsCount > 0) {
      alerts.push({
        student,
        daysSinceLastActivity: daysSince,
        lastActivityDateIso: lastIso,
        isInactive,
        missingVisibleQuizzes,
        lowScoreQuizzes,
        reasonsCount,
      });
    }
  });

  // Sort by severity: low scores first, then multiple flags, then longest inactivity
  return alerts.sort((a, b) => {
    if (b.lowScoreQuizzes.length !== a.lowScoreQuizzes.length) {
      return b.lowScoreQuizzes.length - a.lowScoreQuizzes.length;
    }
    if (b.reasonsCount !== a.reasonsCount) {
      return b.reasonsCount - a.reasonsCount;
    }
    const aDays = a.daysSinceLastActivity ?? 9999;
    const bDays = b.daysSinceLastActivity ?? 9999;
    return bDays - aDays;
  });
}

/**
 * Computes the complete Teacher Overview Dashboard dataset.
 */
export function computeTeacherOverviewStats(
  allStudents: User[],
  selectedTurma: string,
  turmasList: string[],
  progressMap: Record<string, ActivityProgress[]>,
  themeVisibility: ThemeVisibilityMap,
  quizVisibility: QuizVisibilityMap,
  mentionThemeId: string, // 'all' or specific themeId
  inactivityThresholdDays: number
): TeacherOverviewStats {
  const scopedStudents =
    selectedTurma === 'all'
      ? allStudents
      : allStudents.filter((s) => (s.turma || '').trim() === selectedTurma.trim());

  const activeThemes = ALL_THEMES.filter((t) => themeVisibility[t.id] !== false);
  const themesForCompletion = activeThemes.length > 0 ? activeThemes : ALL_THEMES;
  const openQuizThemes = ALL_THEMES.filter(
    (t) => themeVisibility[t.id] !== false && quizVisibility[t.id] === true
  );
  const mentionThemes =
    mentionThemeId === 'all'
      ? openQuizThemes.length > 0
        ? openQuizThemes
        : themesForCompletion
      : ALL_THEMES.filter((t) => t.id === mentionThemeId);

  let activeStudents = 0;
  let completionPctSum = 0;
  let quizzesAttemptedCount = 0;
  let quizOfficialSum = 0;

  scopedStudents.forEach((student) => {
    const sProg = getStudentProgressList(student, progressMap);
    const hasActivity = sProg.length > 0 || (student.points || 0) > 0;
    if (hasActivity) activeStudents += 1;

    let studentThemePctSum = 0;
    themesForCompletion.forEach((theme) => {
      const b = getStudentThemeBreakdown(student, sProg, theme);
      studentThemePctSum += b.percentage;
    });
    completionPctSum += themesForCompletion.length > 0 ? studentThemePctSum / themesForCompletion.length : 0;

    ALL_THEMES.forEach((theme) => {
      const b = getStudentThemeBreakdown(student, sProg, theme);
      if (b.quiz.attempts > 0) {
        quizzesAttemptedCount += 1;
        quizOfficialSum += b.quiz.officialScore;
      }
    });
  });

  const totalStudents = scopedStudents.length;
  const activePct = totalStudents > 0 ? Math.round((activeStudents / totalStudents) * 100) : 0;
  const avgCompletionPct = totalStudents > 0 ? Math.round(completionPctSum / totalStudents) : 0;
  const avgQuizOfficialScore =
    quizzesAttemptedCount > 0 ? Math.round(quizOfficialSum / quizzesAttemptedCount) : null;
  const avgQuizMention = avgQuizOfficialScore !== null ? getQualitativeLevel(avgQuizOfficialScore) : null;

  const supportAlertStudents = computeSupportAlerts(
    scopedStudents,
    progressMap,
    themeVisibility,
    quizVisibility,
    inactivityThresholdDays
  );

  const mentionDistribution = computeMentionDistribution(scopedStudents, progressMap, mentionThemes);

  const themeSummaries = ALL_THEMES.map((theme) =>
    computeThemeDifficultySummary(scopedStudents, progressMap, theme)
  );

  const hardestChallenges = themeSummaries
    .flatMap((ts) => ts.challenges)
    .filter((ch) => ch.attemptedCount > 0)
    .sort((a, b) => a.avgScore - b.avgScore || a.completionRate - b.completionRate)
    .slice(0, 6);

  // Per-turma comparison (always computed across all turmas that have students)
  const turmasWithStudents = turmasList.filter((t) =>
    allStudents.some((s) => (s.turma || '').trim() === t.trim())
  );

  const turmaSummaries: TurmaSummaryRow[] = turmasWithStudents.map((turma) => {
    const classStudents = allStudents.filter((s) => (s.turma || '').trim() === turma.trim());
    const count = classStudents.length;
    let cActive = 0;
    let cCompSum = 0;
    let cQuizzesAttempted = 0;
    let cQuizScoreSum = 0;
    let cPointsSum = 0;

    classStudents.forEach((student) => {
      const sProg = getStudentProgressList(student, progressMap);
      if (sProg.length > 0 || (student.points || 0) > 0) cActive += 1;
      cPointsSum += student.points || 0;

      let stSum = 0;
      themesForCompletion.forEach((theme) => {
        const b = getStudentThemeBreakdown(student, sProg, theme);
        stSum += b.percentage;
      });
      cCompSum += themesForCompletion.length > 0 ? stSum / themesForCompletion.length : 0;

      ALL_THEMES.forEach((theme) => {
        const b = getStudentThemeBreakdown(student, sProg, theme);
        if (b.quiz.attempts > 0) {
          cQuizzesAttempted += 1;
          cQuizScoreSum += b.quiz.officialScore;
        }
      });
    });

    const cAlerts = computeSupportAlerts(
      classStudents,
      progressMap,
      themeVisibility,
      quizVisibility,
      inactivityThresholdDays
    );

    return {
      turma,
      studentCount: count,
      activeCount: cActive,
      activePct: count > 0 ? Math.round((cActive / count) * 100) : 0,
      avgThemeCompletionPct: count > 0 ? Math.round(cCompSum / count) : 0,
      quizzesAttempted: cQuizzesAttempted,
      quizzesPossible: count * Math.max(1, openQuizThemes.length),
      avgQuizOfficialScore: cQuizzesAttempted > 0 ? Math.round(cQuizScoreSum / cQuizzesAttempted) : null,
      avgPoints: count > 0 ? Math.round(cPointsSum / count) : 0,
      supportCount: cAlerts.length,
    };
  });

  return {
    totalStudents,
    activeStudents,
    activePct,
    avgCompletionPct,
    quizzesAttemptedCount,
    avgQuizOfficialScore,
    avgQuizMention,
    supportAlertStudents,
    mentionDistribution,
    turmaSummaries,
    themeSummaries,
    hardestChallenges,
  };
}
