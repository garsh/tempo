import {
  ANNUAL_MONTH_SHORT,
  annualWindowsEqual,
  daysInAnnualMonth,
  getSeasonPresets,
  isYearWrapAnnualWindow,
} from '../../domain/annualWindow';
import { formatRecurrenceLabel } from '../../domain/recurrenceLabels';
import { usePrefs } from '../../prefs/prefs';

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export interface AnnualWindowState {
  startMonth: number;
  setStartMonth: (month: number) => void;
  startDay: number;
  setStartDay: (day: number) => void;
  endMonth: number;
  setEndMonth: (month: number) => void;
  endDay: number;
  setEndDay: (day: number) => void;
}

export function AnnualWindowFields({ annual }: { annual: AnnualWindowState }) {
  const [prefs] = usePrefs();
  const seasonPresets = getSeasonPresets(prefs.hemisphere);
  const currentAnnualWindow = {
    startMonth: annual.startMonth,
    startDay: annual.startDay,
    endMonth: annual.endMonth,
    endDay: annual.endDay,
  };
  const startMonthDays = daysInAnnualMonth(annual.startMonth);
  const endMonthDays = daysInAnnualMonth(annual.endMonth);

  return (
    <>
      <fieldset className="space-y-1.5">
        <legend className="block text-sm sm:text-base font-bold text-ink mb-1">
          Quick season
        </legend>
        <div className="grid grid-cols-4 gap-1.5">
          {seasonPresets.map((preset) => {
            const active = annualWindowsEqual(currentAnnualWindow, preset.window);
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  annual.setStartMonth(preset.window.startMonth);
                  annual.setStartDay(preset.window.startDay);
                  annual.setEndMonth(preset.window.endMonth);
                  annual.setEndDay(preset.window.endDay);
                }}
                className={`h-11 rounded-xl text-sm sm:text-base font-bold border transition-all flex items-center justify-center cursor-pointer ${
                  active
                    ? 'bg-accent text-white border-accent shadow-sm shadow-accent/25 ring-1 ring-accent'
                    : 'bg-elevated text-ink border-line hover:bg-hover active:scale-95'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            <div>
              <label
                htmlFor="annual-start-month"
                className="block text-sm sm:text-base font-bold text-ink mb-1"
              >
                From month
              </label>
              <select
                id="annual-start-month"
                value={annual.startMonth}
                onChange={(e) => {
                  const nextMonth = parseInt(e.target.value, 10) || 1;
                  const nextMax = daysInAnnualMonth(nextMonth);
                  const wasSingleFullMonth =
                    annual.startMonth === annual.endMonth &&
                    annual.startDay === 1 &&
                    annual.endDay >= daysInAnnualMonth(annual.endMonth);
                  annual.setStartMonth(nextMonth);
                  if (wasSingleFullMonth) {
                    annual.setStartDay(1);
                    annual.setEndMonth(nextMonth);
                    annual.setEndDay(nextMax);
                  } else {
                    annual.setStartDay(Math.min(annual.startDay, nextMax));
                  }
                }}
                className="w-full h-11 sm:h-12 px-3 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
              >
                {ALL_MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {ANNUAL_MONTH_SHORT[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="annual-start-day"
                className="block text-sm sm:text-base font-bold text-ink mb-1"
              >
                Day
              </label>
              <select
                id="annual-start-day"
                value={Math.min(annual.startDay, startMonthDays)}
                onChange={(e) => annual.setStartDay(parseInt(e.target.value, 10) || 1)}
                className="w-full h-11 sm:h-12 px-2.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer tabular-nums"
              >
                {Array.from({ length: startMonthDays }, (_, idx) => idx + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div>
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            <div>
              <label
                htmlFor="annual-end-month"
                className="block text-sm sm:text-base font-bold text-ink mb-1"
              >
                To month
              </label>
              <select
                id="annual-end-month"
                value={annual.endMonth}
                onChange={(e) => {
                  const nextMonth = parseInt(e.target.value, 10) || 1;
                  const nextMax = daysInAnnualMonth(nextMonth);
                  const wasEndOfMonth = annual.endDay >= daysInAnnualMonth(annual.endMonth);
                  annual.setEndMonth(nextMonth);
                  annual.setEndDay(wasEndOfMonth ? nextMax : Math.min(annual.endDay, nextMax));
                }}
                className="w-full h-11 sm:h-12 px-3 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer"
              >
                {ALL_MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {ANNUAL_MONTH_SHORT[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="annual-end-day"
                className="block text-sm sm:text-base font-bold text-ink mb-1"
              >
                Day
              </label>
              <select
                id="annual-end-day"
                value={Math.min(annual.endDay, endMonthDays)}
                onChange={(e) => annual.setEndDay(parseInt(e.target.value, 10) || 1)}
                className="w-full h-11 sm:h-12 px-2.5 bg-elevated border border-line rounded-xl text-ink text-base sm:text-lg font-bold outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors cursor-pointer tabular-nums"
              >
                {Array.from({ length: endMonthDays }, (_, idx) => idx + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      <p data-testid="annual-window-preview" className="text-xs sm:text-sm font-medium text-secondary">
        {formatRecurrenceLabel({
          type: 'annual_window',
          intervalValue: 1,
          intervalUnit: 'years',
          annualWindows: [currentAnnualWindow],
        })}
        {isYearWrapAnnualWindow(currentAnnualWindow) ? ' (spans New Year)' : ''}
      </p>
    </>
  );
}
