import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Clock,
  FileSpreadsheet,
  RefreshCw,
  Users,
} from 'lucide-react';
import { ActivityProgress, QuizVisibilityMap, ThemeVisibilityMap, User } from '../../types';
import { ALL_THEMES } from '../../data/allThemesData';
import {
  computeTeacherOverviewStats,
  SupportAlertStudent,
} from '../../utils/teacherAnalytics';
import { getQualitativeLevel, getStudentDisplayNumber } from '../../utils/exportUtils';

interface TeacherAnalyticsPanelProps {
  allStudents: User[];
  selectedTurma: string;
  turmasList: string[];
  progressMap: Record<string, ActivityProgress[]>;
  loadingProgress: boolean;
  themeVisibility: ThemeVisibilityMap;
  quizVisibility: QuizVisibilityMap;
  onSelectTurma: (turma: string) => void;
  onOpenThemeGradebook: (themeId: string) => void;
  onInspectStudent: (student: User) => void;
  onRefreshProgress: () => void;
}

type AlertCategoryFilter = 'all' | 'low_score' | 'missing_quiz' | 'inactive';

export const TeacherAnalyticsPanel: React.FC<TeacherAnalyticsPanelProps> = ({
  allStudents,
  selectedTurma,
  turmasList,
  progressMap,
  loadingProgress,
  themeVisibility,
  quizVisibility,
  onSelectTurma,
  onOpenThemeGradebook,
  onInspectStudent,
  onRefreshProgress,
}) => {
  const [mentionThemeFilter, setMentionThemeFilter] = useState<string>('all');
  const [inactivityDays, setInactivityDays] = useState<number>(14);
  const [alertCategory, setAlertCategory] = useState<AlertCategoryFilter>('all');
  const alertsSectionRef = useRef<HTMLDivElement>(null);

  const overview = useMemo(
    () =>
      computeTeacherOverviewStats(
        allStudents,
        selectedTurma,
        turmasList,
        progressMap,
        themeVisibility,
        quizVisibility,
        mentionThemeFilter,
        inactivityDays
      ),
    [
      allStudents,
      selectedTurma,
      turmasList,
      progressMap,
      themeVisibility,
      quizVisibility,
      mentionThemeFilter,
      inactivityDays,
    ]
  );

  const alertCounts = useMemo(() => {
    const list = overview.supportAlertStudents;
    return {
      all: list.length,
      low_score: list.filter((a) => a.lowScoreQuizzes.length > 0).length,
      missing_quiz: list.filter((a) => a.missingVisibleQuizzes.length > 0).length,
      inactive: list.filter((a) => a.isInactive).length,
    };
  }, [overview.supportAlertStudents]);

  const filteredAlerts: SupportAlertStudent[] = useMemo(() => {
    const list = overview.supportAlertStudents;
    if (alertCategory === 'low_score') return list.filter((a) => a.lowScoreQuizzes.length > 0);
    if (alertCategory === 'missing_quiz') return list.filter((a) => a.missingVisibleQuizzes.length > 0);
    if (alertCategory === 'inactive') return list.filter((a) => a.isInactive);
    return list;
  }, [overview.supportAlertStudents, alertCategory]);

  const scrollToAlerts = () => {
    alertsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (allStudents.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto p-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <h3 className="text-base font-bold text-slate-900">Sem alunos registados para analisar</h3>
          <p className="text-xs text-slate-500 mt-1">
            Importe as pautas das turmas para visualizar o painel de sucesso e alertas de apoio.
          </p>
        </div>
      </div>
    );
  }

  const totalMentionSlots = overview.mentionDistribution.reduce((acc, item) => acc + item.count, 0);

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      {/* Scope header & progress sync note */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Resumo Pedagógico — {selectedTurma === 'all' ? 'Todas as Turmas' : selectedTurma}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {overview.totalStudents} alunos analisados · Dados reais de desafios concluídos e 1.ª tentativa oficial dos quizzes
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshProgress}
          disabled={loadingProgress}
          className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingProgress ? 'animate-spin text-indigo-600' : 'text-slate-500'}`} />
          <span>{loadingProgress ? 'A carregar progresso...' : 'Atualizar indicadores'}</span>
        </button>
      </div>

      {/* Loading notice while initial batch loads */}
      {loadingProgress && Object.keys(progressMap).length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="bg-white rounded-2xl border border-slate-200 p-4 animate-pulse">
              <div className="h-3 w-28 bg-slate-200 rounded mb-3" />
              <div className="h-7 w-20 bg-slate-200 rounded mb-2" />
              <div className="h-3 w-36 bg-slate-100 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* 1. 4-COLUMN KPI SUMMARY STRIP */}
          <div className="bg-white rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
            <div className="p-4 sm:p-5">
              <div className="text-xs font-semibold text-slate-500">Alunos ativos</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {overview.activePct}%
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  {overview.activeStudents} / {overview.totalStudents}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-600 rounded-full"
                  style={{ width: `${overview.activePct}%` }}
                />
              </div>
            </div>

            <div className="p-4 sm:p-5">
              <div className="text-xs font-semibold text-slate-500">Conclusão (temas ativos)</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-2xl font-black text-emerald-700 tabular-nums">
                  {overview.avgCompletionPct}%
                </span>
                <span className="text-xs text-slate-500">média por aluno</span>
              </div>
              <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full"
                  style={{ width: `${overview.avgCompletionPct}%` }}
                />
              </div>
            </div>

            <div className="p-4 sm:p-5">
              <div className="text-xs font-semibold text-slate-500">Média quizzes oficiais (1.ª tent.)</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {overview.avgQuizOfficialScore !== null ? `${overview.avgQuizOfficialScore}%` : '—'}
                </span>
                <span className="text-xs font-semibold text-indigo-700">
                  {overview.avgQuizMention || 'Sem quizzes realizados'}
                </span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {overview.quizzesAttemptedCount} {overview.quizzesAttemptedCount === 1 ? 'quiz realizado' : 'quizzes realizados'}
              </div>
            </div>

            <button
              type="button"
              onClick={scrollToAlerts}
              className="p-4 sm:p-5 text-left hover:bg-slate-50 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Alunos que precisam de apoio</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-rose-600 transition-colors" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span
                  className={`text-2xl font-black tabular-nums ${
                    overview.supportAlertStudents.length > 0 ? 'text-rose-600' : 'text-emerald-700'
                  }`}
                >
                  {overview.supportAlertStudents.length}
                </span>
                <span className="text-xs text-slate-500">
                  {alertCounts.low_score > 0
                    ? `${alertCounts.low_score} c/ menção insuficiente`
                    : 'ver lista detalhada'}
                </span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {alertCounts.missing_quiz} c/ quiz em falta · {alertCounts.inactive} inativos ({inactivityDays}d)
              </div>
            </button>
          </div>

          {/* 2. MENTION DISTRIBUTION + THEME COMPLETION (2-COLUMN BALANCED GRID) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Distribuição de Menções dos Quizzes */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Distribuição de Menções dos Quizzes</h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Classificação qualitativa com base na 1.ª tentativa oficial
                  </p>
                </div>
                <select
                  value={mentionThemeFilter}
                  onChange={(e) => setMentionThemeFilter(e.target.value)}
                  aria-label="Filtrar menções por tema"
                  className="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                >
                  <option value="all">Todos os quizzes ativos</option>
                  {ALL_THEMES.map((t) => (
                    <option key={t.id} value={t.id}>
                      Tema {t.number}: {t.title.pt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Stacked horizontal bar */}
              <div className="mt-4">
                <div className="h-4 w-full bg-slate-100 rounded-lg overflow-hidden flex">
                  {overview.mentionDistribution.map((bucket) =>
                    bucket.count > 0 ? (
                      <div
                        key={bucket.key}
                        className={`${bucket.barClass} h-full transition-all`}
                        style={{ width: `${(bucket.count / Math.max(1, totalMentionSlots)) * 100}%` }}
                        title={`${bucket.label}: ${bucket.count} (${bucket.percentage}%)`}
                      />
                    ) : null
                  )}
                </div>

                {/* Clean tabular breakdown */}
                <div className="mt-4 divide-y divide-slate-100">
                  {overview.mentionDistribution.map((bucket) => (
                    <div
                      key={bucket.key}
                      className="py-2 flex items-center justify-between text-xs gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${bucket.barClass}`} />
                        <span className={`font-semibold truncate ${bucket.textClass}`}>
                          {bucket.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 shrink-0 tabular-nums">
                        <span className="font-bold text-slate-900 w-10 text-right">{bucket.count}</span>
                        <span className="text-slate-500 w-10 text-right">{bucket.percentage}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Progresso por Tema (7 Temas) */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col">
              <div className="pb-3 border-b border-slate-100">
                <h4 className="text-sm font-bold text-slate-900">Taxa de Conclusão por Tema</h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Clique num tema para abrir diretamente a pauta de desafios e quizzes
                </p>
              </div>

              <div className="mt-3 divide-y divide-slate-100 flex-1">
                {overview.themeSummaries.map((ts) => {
                  const isVisible = themeVisibility[ts.theme.id] !== false;
                  const isQuizVisible = quizVisibility[ts.theme.id] === true;
                  return (
                    <button
                      key={ts.theme.id}
                      type="button"
                      onClick={() => onOpenThemeGradebook(ts.theme.id)}
                      className="w-full py-2.5 text-left hover:bg-slate-50 -mx-2 px-2 rounded-lg transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="font-semibold text-slate-800 truncate group-hover:text-indigo-700">
                          Tema {ts.theme.number}: {ts.theme.title.pt}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 tabular-nums">
                          <span>{isVisible ? 'Visível' : 'Oculto'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-bold text-slate-900">{ts.avgThemeCompletionPct}%</span>
                        </div>
                      </div>
                      <div className="mt-1.5 flex items-center gap-3">
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${isVisible ? 'bg-emerald-600' : 'bg-slate-300'}`}
                            style={{ width: `${ts.avgThemeCompletionPct}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                          Quiz{isQuizVisible ? '' : ' (oculto)'}:{' '}
                          <strong className="text-slate-700">
                            {ts.quiz.attemptedCount}/{ts.quiz.totalStudents}
                          </strong>
                          {ts.quiz.attemptedCount > 0 ? ` (${ts.quiz.avgOfficialScore}%)` : ''}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          {/* 3. COMPARAÇÃO ENTRE TURMAS (5.º A – 5.º F) */}
          {overview.turmaSummaries.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-indigo-600" />
                    <span>Comparação por Turma</span>
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Clique numa turma para filtrar o painel e as pautas para essa turma
                  </p>
                </div>
                {selectedTurma !== 'all' && (
                  <button
                    type="button"
                    onClick={() => onSelectTurma('all')}
                    className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    Mostrar todas as turmas
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-5">Turma</th>
                      <th className="py-2.5 px-3 text-right">Alunos</th>
                      <th className="py-2.5 px-3 text-right">Ativos</th>
                      <th className="py-2.5 px-3 text-right">Conclusão Temas</th>
                      <th className="py-2.5 px-3 text-right">Quizzes Realizados</th>
                      <th className="py-2.5 px-3 text-right">Média Quiz (1.ª Tent.)</th>
                      <th className="py-2.5 px-3 text-right">Média XP</th>
                      <th className="py-2.5 px-5 text-right">Apoio</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {overview.turmaSummaries.map((row) => {
                      const isCurrent = selectedTurma === row.turma;
                      return (
                        <tr
                          key={row.turma}
                          onClick={() => onSelectTurma(isCurrent ? 'all' : row.turma)}
                          className={`cursor-pointer transition-colors ${
                            isCurrent ? 'bg-indigo-50/70 font-semibold' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 px-5 font-bold text-slate-900">
                            {row.turma}
                            {isCurrent && (
                              <span className="ml-2 text-[11px] font-medium text-indigo-700">(selecionada)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">{row.studentCount}</td>
                          <td className="py-2.5 px-3 text-right">
                            <span className="font-semibold text-slate-900">{row.activePct}%</span>
                            <span className="text-slate-400 ml-1">({row.activeCount})</span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-emerald-600 rounded-full"
                                  style={{ width: `${row.avgThemeCompletionPct}%` }}
                                />
                              </div>
                              <span className="font-semibold text-slate-900 w-9 text-right">
                                {row.avgThemeCompletionPct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium text-slate-700">
                            {row.quizzesAttempted}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {row.avgQuizOfficialScore !== null ? (
                              <span
                                className={`font-bold ${
                                  row.avgQuizOfficialScore >= 70
                                    ? 'text-emerald-700'
                                    : row.avgQuizOfficialScore >= 50
                                    ? 'text-amber-700'
                                    : 'text-rose-700'
                                }`}
                              >
                                {row.avgQuizOfficialScore}% · {getQualitativeLevel(row.avgQuizOfficialScore)}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-indigo-700">
                            {row.avgPoints} XP
                          </td>
                          <td className="py-2.5 px-5 text-right">
                            <span
                              className={`font-bold ${
                                row.supportCount > 0 ? 'text-rose-600' : 'text-emerald-700'
                              }`}
                            >
                              {row.supportCount}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 4. MAPA DE DIFICULDADES POR DESAFIO */}
          <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h4 className="text-sm font-bold text-slate-900">
                Mapa de Dificuldades por Desafio
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Desafios ordenados pela média mais baixa para identificar rapidamente conteúdos que precisam de revisão em aula
              </p>
            </div>

            {overview.hardestChallenges.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Ainda não existem tentativas registadas em desafios para calcular dificuldades nesta seleção.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-5">Desafio</th>
                      <th className="py-2.5 px-3">Tema</th>
                      <th className="py-2.5 px-3 text-right">Média Obtida</th>
                      <th className="py-2.5 px-3 text-right">Conclusão (≥50%)</th>
                      <th className="py-2.5 px-3 text-right">Tentativas / Aluno</th>
                      <th className="py-2.5 px-5 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {overview.hardestChallenges.map((ch) => {
                      const difficultyLabel =
                        ch.avgScore < 65
                          ? { text: 'Atenção elevada', cls: 'text-rose-700' }
                          : ch.avgScore < 85
                          ? { text: 'Dificuldade moderada', cls: 'text-amber-700' }
                          : { text: 'Bom domínio', cls: 'text-emerald-700' };
                      return (
                        <tr key={`${ch.themeId}-${ch.challengeId}`} className="hover:bg-slate-50">
                          <td className="py-2.5 px-5">
                            <div className="font-bold text-slate-900">{ch.title}</div>
                            <div className={`text-[11px] font-medium ${difficultyLabel.cls}`}>
                              {difficultyLabel.text}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            Tema {ch.themeNumber} · {ch.themeTitle}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                            {ch.avgScore}%
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span className="font-semibold text-slate-900">{ch.completionRate}%</span>
                            <span className="text-slate-400 ml-1">
                              ({ch.completedCount}/{ch.totalStudents})
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {ch.avgAttempts}×
                          </td>
                          <td className="py-2.5 px-5 text-right">
                            <button
                              type="button"
                              onClick={() => onOpenThemeGradebook(ch.themeId)}
                              className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer whitespace-nowrap"
                            >
                              Ver pauta
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 5. ALERTAS DE ALUNOS QUE PRECISAM DE APOIO */}
          <section
            ref={alertsSectionRef}
            className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Alertas de Alunos que Precisam de Apoio</span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Identificação automática de menções insuficientes, quizzes abertos por realizar ou períodos sem atividade
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Inactivity threshold selector */}
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Inatividade:</span>
                  <select
                    value={inactivityDays}
                    onChange={(e) => setInactivityDays(Number(e.target.value))}
                    className="text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                  >
                    <option value={7}>+7 dias</option>
                    <option value={14}>+14 dias</option>
                    <option value={30}>+30 dias</option>
                  </select>
                </label>

                {/* Alert category segmented buttons */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'all', label: `Todos (${alertCounts.all})` },
                      { id: 'low_score', label: `Insuficiente (${alertCounts.low_score})` },
                      { id: 'missing_quiz', label: `Quizzes em falta (${alertCounts.missing_quiz})` },
                      { id: 'inactive', label: `Inativos (${alertCounts.inactive})` },
                    ] as { id: AlertCategoryFilter; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAlertCategory(tab.id)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        alertCategory === tab.id
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredAlerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhum aluno sinalizado nesta categoria para a turma selecionada.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3 w-12 text-center">N.º</th>
                      <th className="py-2.5 px-4">Aluno</th>
                      <th className="py-2.5 px-3 w-20">Turma</th>
                      <th className="py-2.5 px-4">Motivos sinalizados</th>
                      <th className="py-2.5 px-3 text-right">Última Atividade</th>
                      <th className="py-2.5 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAlerts.map((item, idx) => (
                      <tr key={item.student.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-center font-mono text-slate-500 font-bold">
                          {getStudentDisplayNumber(item.student, idx)}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">
                          {item.student.fullName || item.student.name}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-indigo-700">
                          {item.student.turma || '—'}
                        </td>
                        <td className="py-2.5 px-4 space-y-0.5">
                          {item.lowScoreQuizzes.length > 0 && (
                            <div className="text-rose-700 font-semibold">
                              Quiz insuficiente:{' '}
                              {item.lowScoreQuizzes
                                .map((q) => `Tema ${q.themeNumber} (${q.officialScore}% · ${q.mention})`)
                                .join(', ')}
                            </div>
                          )}
                          {item.missingVisibleQuizzes.length > 0 && (
                            <div className="text-amber-700 font-medium">
                              Quizzes abertos por realizar:{' '}
                              {item.missingVisibleQuizzes.map((q) => `Tema ${q.themeNumber}`).join(', ')}
                            </div>
                          )}
                          {item.isInactive && (
                            <div className="text-slate-600">
                              {item.daysSinceLastActivity === null
                                ? 'Sem qualquer atividade registada'
                                : `Sem atividade há ${item.daysSinceLastActivity} dias`}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-500 tabular-nums whitespace-nowrap">
                          {item.lastActivityDateIso
                            ? new Date(item.lastActivityDateIso).toLocaleDateString('pt-PT')
                            : 'Nunca'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectStudent(item.student)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-600 hover:text-white text-slate-700 font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>Ver Ficha</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
