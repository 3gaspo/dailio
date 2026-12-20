import { appStorage } from '@3gaspo/app-ui/guestSession';
import { formatDate, formatPercent, formatNumber } from '@3gaspo/app-ui/formats';
import { useLocalDay } from '@3gaspo/app-ui/useLocalDay';
import { StateFeedback } from '../components/StateFeedback';
import React, { useEffect, useState, useMemo } from 'react';
import { useApp } from '../providers/AppProvider';
import { getDailyKey, getWeeklyKey } from '../utils/dateUtils';
import { computePeriodStats } from '../utils/habitLogic';
import { Habit, PeriodDoc, Periodicity } from '../types';
import { getAveragePeriodRate, getCategoryRates, getDailyRatesByWeek, UNCATEGORIZED } from '../utils/statistics';
import { CategoryDropdown } from '../components/CategoryDropdown';
import { getCategoryColor } from '../utils/categoryUtils';
import { motion } from 'motion/react';
import { startOfMonth, eachDayOfInterval, eachWeekOfInterval, startOfYear, startOfISOWeek } from 'date-fns';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  ResponsiveContainer, 
  Tooltip,
  PieChart,
  Pie,
  Cell
} from 'recharts';

export const StatisticsPage: React.FC = () => {
  const { user, data, categories, settings, reportLoadError } = useApp();

  const [view, setView] = useState<Periodicity>(() => {
    return appStorage.getItem('dailio_stats_view') === 'weekly' ? 'weekly' : 'daily';
  });
  const [range, setRange] = useState<'month' | 'year'>('month');
  const [dailyByWeek, setDailyByWeek] = useState(false);
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [categoryRateTimeframe, setCategoryRateTimeframe] = useState<'current' | 'year'>('current');
  const [loaded, setLoaded] = useState<{ key: string; habits: Habit[]; docs: Record<string, PeriodDoc> } | null>(null);
  const today = useLocalDay();
  const keyForDate = view === 'daily' ? getDailyKey : getWeeklyKey;
  const firstKey = keyForDate(startOfYear(today));
  const firstReadKey = keyForDate(startOfISOWeek(startOfYear(today)));
  const lastKey = keyForDate(today);
  const uid = user?.uid;
  const requestKey = [uid, view, firstReadKey, lastKey].join(':');

  useEffect(() => {
    appStorage.setItem('dailio_stats_view', view);
  }, [view]);

  useEffect(() => {
    if (!uid) return;
    let active = true;
    Promise.all([data.getHabits(uid), data.getPeriodDocs(uid, view, firstReadKey, lastKey)])
      .then(([habits, docs]) => {
        if (active) setLoaded({ key: requestKey, habits, docs });
      })
      .catch(error => {
        if (active) reportLoadError(error);
      });
    return () => { active = false; };
  }, [data, uid, view, firstReadKey, lastKey, requestKey, reportLoadError]);

  const periods = useMemo(() => {
    if (loaded?.key !== requestKey) return [];
    const interval = { start: startOfISOWeek(startOfYear(today)), end: today };
    const dates = view === 'daily' ? eachDayOfInterval(interval) : eachWeekOfInterval(interval, { weekStartsOn: 1 });
    return dates.map(date => {
      const key = keyForDate(date);
      const doc = loaded.docs[key] ?? null;
      const stats = computePeriodStats(key, view, loaded.habits, doc, undefined, settings.habitLists);
      const filtered = selectedCategoryId === 'all' ? stats
        : computePeriodStats(key, view, loaded.habits, doc, selectedCategoryId, settings.habitLists);
      return { date, key, stats, filtered };
    });
  }, [loaded, requestKey, view, today, keyForDate, selectedCategoryId, settings.habitLists]);

  if (user && loaded?.key !== requestKey) return <StateFeedback kind="loading" />;

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center pt-20 text-center">
        <h1 className="text-2xl font-bold mb-4 dark:text-white">Statistics</h1>
        <p className="text-ui-ink/40 mb-8">Please sign in to view your statistics.</p>
        <button 
          onClick={() => window.location.href = '/settings'}
          className="ui-button ui-button-primary px-8 py-4 bg-ui-primary text-ui-primary-text rounded-2xl font-bold shadow-lg"
        >
          Go to Settings
        </button>
      </div>
    );
  }


  const current = periods[periods.length - 1];
  const currentStats = current.filtered;
  const completedPeriods = periods.filter(period => period.key >= firstKey && period.key < lastKey);
  const yearRate = Math.round((getAveragePeriodRate(completedPeriods.map(period => period.filtered)) ?? 0) * 100);
  const rangeStart = range === 'year' ? startOfYear(today) : startOfMonth(today);
  const chartStart = keyForDate(dailyByWeek && view === 'daily' ? startOfISOWeek(rangeStart) : rangeStart);
  const chartPeriods = periods.filter(period => period.key >= chartStart);
  const chartData = view === 'daily' && dailyByWeek
    ? getDailyRatesByWeek(chartPeriods.map(({ date, filtered }) => ({ date, stats: filtered }))).map(week => ({
        name: week.key.slice(5),
        ratio: week.rate === null ? null : Math.round(week.rate * 100),
        isAbsent: week.isAbsent,
        hasTasks: week.rate !== null,
      }))
    : chartPeriods.map(({ date, key, filtered }) => ({
        name: view === 'weekly' ? key.slice(5) : range === 'month' ? date.getDate().toString() : formatDate(date, 'compact'),
        ratio: Math.round(filtered.ratio * 100),
        isAbsent: filtered.isAbsent,
        hasTasks: filtered.to_do > 0,
      }));
  const isDarkMode = settings.theme === 'dark';

  const categoryIds = new Set<string>(categories.map(category => category.id));
  const categoryInfo = [
    ...categories.map(category => ({ id: category.id, name: category.name, color: getCategoryColor(category) })),
    { id: UNCATEGORIZED, name: 'Uncategorized', color: '#6B7280' },
  ];
  const statsForCategories = categoryRateTimeframe === 'year'
    ? completedPeriods.map(period => period.stats)
    : [current.stats];
  const categoryRates = getCategoryRates(statsForCategories, view, categoryIds);
  const periodUnit = view === 'daily' ? 'day' : 'week';
  const categorySuccessRates = categoryInfo.flatMap(category => {
    const totals = categoryRates.get(category.id);
    if (!totals) return [];
    const periodAverage = totals.ratioSum / totals.periodCount;
    return [{ ...category, ...totals, rate: Math.round(periodAverage * 100) }];
  });

  const distribution = new Map<string, number>();
  for (const habit of current.stats.habits) {
    const id = habit.categoryId && categoryIds.has(habit.categoryId) ? habit.categoryId : UNCATEGORIZED;
    distribution.set(id, (distribution.get(id) ?? 0) + 1);
  }
  const distributionTotal = current.stats.habits.length;
  const distributionItems = categoryInfo.flatMap(category => {
    const value = distribution.get(category.id);
    return value ? [{ ...category, value, percentage: Math.round(value / distributionTotal * 100) }] : [];
  });

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="pb-16">
      <header className="mb-12">
        <h1 className="text-4xl font-bold tracking-tight mb-8 dark:text-white">Statistics</h1>
        
        <div className="ui-segments flex items-center justify-between bg-ui-section p-1 rounded-2xl mb-12">
          <button type="button" aria-pressed={view === 'daily'}
            onClick={() => setView('daily')}
            className="ui-option"
          >
            Daily
          </button>
          <button type="button" aria-pressed={view === 'weekly'}
            onClick={() => setView('weekly')}
            className="ui-option"
          >
            Weekly
          </button>
        </div>

        <div className="mb-8">
          <CategoryDropdown
            categories={categories}
            value={selectedCategoryId}
            onChange={(val) => setSelectedCategoryId(val)}
            label="Filter by category"
            allLabel="All categories"
          />
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 mb-12">
        <div className="ui-section-card bg-ui-section p-6 rounded-[32px]">
          <span className="ui-section-title text-[10px] font-bold uppercase tracking-widest text-ui-ink/30 block mb-2">Current rate</span>
          <div className="flex items-baseline gap-1">
            <span className="text-4xl font-bold dark:text-white">{formatNumber(Math.round(currentStats.ratio * 100))}</span>
            <span className="text-xl font-bold text-ui-ink/20">%</span>
          </div>
        </div>
        <div className="ui-section-card bg-ui-section p-6 rounded-[32px]">
          <span className="ui-section-title text-[10px] font-bold uppercase tracking-widest text-ui-ink/30 block mb-2">Year rate</span>
          <div className="flex items-baseline gap-1">
            <span className="text-4xl font-bold dark:text-white">{formatNumber(yearRate)}</span>
            <span className="text-xl font-bold text-ui-ink/20">%</span>
          </div>
        </div>
      </div>

      {/* Time Series Area Chart */}
      <section className="ui-section-card bg-ui-section p-6 rounded-[32px] mb-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-bold dark:text-white">Past success rate</h2>
          <div className="ui-segments flex gap-2 bg-ui-section p-1 rounded-xl">
            <button type="button" aria-pressed={range === 'month'}
              onClick={() => setRange('month')}
              className="ui-option"
            >
              Month
            </button>
            <button type="button" aria-pressed={range === 'year'}
              onClick={() => setRange('year')}
              className="ui-option"
            >
              Year
            </button>
          </div>
        </div>

        {view === 'daily' && (
          <div className="ui-segments mb-4" role="group" aria-label="Chart grouping">
            <button type="button" className="ui-option" aria-pressed={!dailyByWeek} onClick={() => setDailyByWeek(false)}>By day</button>
            <button type="button" className="ui-option" aria-pressed={dailyByWeek} onClick={() => setDailyByWeek(true)}>By week</button>
          </div>
        )}

        <div className="ui-chart h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <defs>
                <linearGradient id="colorRatio" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={isDarkMode ? "#fff" : "#000"} stopOpacity={0.1}/>
                  <stop offset="95%" stopColor={isDarkMode ? "#fff" : "#000"} stopOpacity={0}/>
                </linearGradient>
              </defs>
              <XAxis minTickGap={24}
                dataKey="name" 
                axisLine={false} 
                tickLine={false} 
                tick={{ fontSize: 10, fontWeight: 700, fill: isDarkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)' }}
                interval="preserveStartEnd"
              />
              <YAxis hide domain={[0, 100]} />
              <Tooltip 
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const data = payload[0].payload;
                    return (
                      <div className="ui-chart-tooltip bg-ui-primary text-ui-primary-text px-3 py-2 rounded-xl text-xs font-bold shadow-lg">
                        {data.isAbsent ? 'Absent' : data.hasTasks ? `${payload[0].value}%` : 'No tasks'}
                      </div>
                    );
                  }
                  return null;
                }}
              />
            <Area isAnimationActive={false}
                dot={view === 'daily' && dailyByWeek ? { r: 3 } : false}
                type="monotone" 
                dataKey="ratio" 
                stroke={isDarkMode ? "#fff" : "#000"} 
                strokeWidth={3} 
                fillOpacity={1} 
                fill="url(#colorRatio)" 
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Per-Category Horizontal Histogram */}
      <section className="ui-section-card bg-ui-section p-6 rounded-[32px] mb-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <h2 className="text-lg font-bold dark:text-white">Category rates</h2>
          <div className="ui-segments">
            <button aria-pressed={categoryRateTimeframe === 'current'}
              onClick={() => setCategoryRateTimeframe('current')}
              className="ui-option"
            >
              Current
            </button>
            <button aria-pressed={categoryRateTimeframe === 'year'}
              onClick={() => setCategoryRateTimeframe('year')}
              className="ui-option"
            >
              Year average
            </button>
          </div>
        </div>

        {categorySuccessRates.length === 0 ? (
          <StateFeedback title="No category tasks" />
        ) : (
          <div className="ui-chart ui-chart-legend">
            {categorySuccessRates.map(cat => (
              <div key={cat.id} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span 
                      className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs" 
                      style={{ backgroundColor: cat.color }} 
                    />
                    <span title={cat.name} className="font-bold text-ui-ink/90 truncate">
                      {cat.name}
                    </span>
                    <span className="ui-meta text-[10px] text-ui-ink/40 font-medium shrink-0">
                      {categoryRateTimeframe === 'year'
                        ? `${formatNumber(cat.periodCount)} ${periodUnit}${cat.periodCount === 1 ? '' : 's'}`
                        : `(${cat.done}/${cat.due})`}
                    </span>
                  </div>
                  <span className="font-bold text-sm text-ui-ink shrink-0 ml-2">
                    {formatPercent(cat.rate, 'percent')}
                  </span>
                </div>

                <div className="w-full h-3 bg-ui-section rounded-full overflow-hidden p-0.5">
                  <div 
                    className="h-full rounded-full transition-all duration-500 ease-out"
                    style={{ 
                      width: `${cat.rate}%`,
                      backgroundColor: cat.color 
                    }} 
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Category Task Repartition Pie Chart */}
      <section className="ui-section-card bg-ui-section p-6 rounded-[32px]">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-bold dark:text-white">Task distribution</h2>
        </div>

        {distributionItems.length === 0 ? (
          <StateFeedback title="No active tasks" />
        ) : (
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="ui-chart w-48 h-48 shrink-0 relative">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Tooltip 
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        const data = payload[0].payload;
                        return (
                          <div className="ui-chart-tooltip z-50">
                            <div className="flex items-center gap-1.5 mb-0.5">
                              <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: data.color }} />
                              <span className="font-semibold">{data.name}</span>
                            </div>
                            <div className="text-xs font-medium">
                              {data.value} {data.value === 1 ? 'task' : 'tasks'} ({data.percentage}%)
                            </div>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Pie isAnimationActive={false}
                    data={distributionItems}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={75}
                    paddingAngle={3}
                    stroke="transparent"
                  >
                    {distributionItems.map(entry => (
                      <Cell key={entry.id} fill={entry.color} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-bold text-ui-ink">{distributionTotal}</span>
                <span className="ui-section-title text-[9px] uppercase font-bold tracking-widest text-ui-ink/30">Total</span>
              </div>
            </div>

            <div className="ui-chart-legend flex-1 w-full">
              {distributionItems.map(item => (
                <div key={item.id} className="flex items-center justify-between text-xs py-1 border-b border-ui-border last:border-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span 
                      className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs" 
                      style={{ backgroundColor: item.color }} 
                    />
                    <span className="font-bold text-ui-ink/90 truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    <span className="font-bold text-ui-ink/60">
                      {item.value} {item.value === 1 ? 'task' : 'tasks'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </motion.div>
  );
};
