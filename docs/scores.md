# Daily scores: sleep, recovery, strain

The three dials on Today. Implemented in [`lib/health/scores.ts`](../lib/health/scores.ts); inputs come from the `health_daily` and `health_workouts` views.

These are **NutriBot's own estimates**, inspired by Whoop's public descriptions of its scores. Whoop's formulas are proprietary; nothing here reproduces them. The constants were chosen by judgment and calibrated by eye against about two weeks of real data (late September to early October 2026). None of it is clinically validated. Treat the scores as trend signals for one person, not measurements.

## Background

What Whoop publishes, which set the shape of these scores:

- **Strain** is 0-21, built from cardiovascular load (heart rate), on a non-linear scale where each point is harder to earn. Bands: light 0-9, moderate 10-13, strenuous 14-17, all out 18-21.
- **Recovery** is 0-100%, shown green (67-100), yellow (34-66) or red (0-33). Inputs are HRV (weighted most), resting heart rate, sleep and respiratory rate.
- Sources: [Whoop: the all-new home screen](https://www.whoop.com/us/en/thelocker/the-all-new-whoop-home-screen/), [Whoop community: how Recovery is calculated](https://www.community.whoop.com/t/what-is-the-recovery-score-and-how-is-it-calculated/107).

Strain's zone weighting follows the general TRIMP idea from sports science (training impulse: time in higher heart-rate zones counts more; Edwards' variant multiplies minutes by zone number). Recovery uses z-scores, the standard way to express "how unusual is today for this person".

## Sleep

```
need        = 8 h
            + 3 min per point of yesterday's day strain above 10   (up to 30 min)
            + a quarter of the sleep debt                          (up to 60 min)
            + 45 min on a sick day or the night after one
            (capped at 9 h 30 m)
debt        = running balance over the 7 nights before, against 8 h:
              a short night adds its shortfall, a long one pays it down, never below 0
duration %  = min(100, minutes asleep / need)
consistency = softened Sleep Regularity Index over the last 14 nights (at least 10 with bed and wake times):
              bed and wake shifts within 30 min of the night before forgiven
sleep score = 0.7 × duration % + 0.3 × consistency          (duration % alone without consistency)
```

- **Input:** `sleep_minutes`, `bedtime` and `wake_time` of the main sleep, dated by the morning you woke up; yesterday's day strain (below); sick days logged or tagged in the journal (`listSickDates`).
- **Shape:** Whoop's sleep need is a baseline plus extra for the day's strain and for recent sleep debt, less naps; its sleep score blends hours vs need with consistency (and efficiency and "sleep stress", unpublished weights). This keeps the two parts that are best supported and adds illness. Naps aren't synced.
- **Baseline 8 h, fixed.** Whoop learns a personal baseline; without a way to tell how rested the owner feels it can't be learned honestly. Later, perhaps from the morning check-in.
- **Strain from 10, 3 min a point, up to 30:** the evidence that exercise raises sleep need is weak (a controlled trial in young adults found it didn't; very long efforts, such as a 92 km race, did), so only harder days add, and modestly: strain 14 adds 12 min, 16 adds 18, the cap is reached at 20.
- **Debt, a quarter of it:** roughly 4 nights of good sleep repay an hour of debt (small studies, an approximation). Debt is measured against the 8 h baseline, not each night's raised need: the first version measured it against the raised need, which fed on itself and pushed typical needs to 9 h and sick weeks to the cap.
- **Sick, 45 min:** no study measures it; a judgment call. Early signs alone don't add (they showed on 15 of 59 nights in Sep-Oct 2026, too often).
- **Consistency:** the Sleep Regularity Index (Phillips et al. 2017): for each pair of nights a day apart, the share of the 24 hours spent in the same state, asleep or awake, scaled so identical nights score 100 and unrelated ones 0. Here "asleep" is the whole window from bedtime to wake time, so wake-ups in the night count as asleep and it runs a little high. Regularity predicted mortality better than duration in about 61,000 UK Biobank adults (Windred et al. 2023, observational). How it works on one pair: every minute of the 24 hours is asleep or awake on both nights or it isn't; the share that match is scaled so all matching is 100 and chance (half) is 0, so each 7 minutes of mismatch costs about a point. Bed at 11 and 11:30 is 30 minutes of mismatch, about 96 before the grace; both ends 2 hours later is 4 hours, about 67. Consistency is the average over the window's pairs.
- **Softened, 14 nights (Nov 20, 2026):** the 7-night published index felt harsh: one late night (2 am to 10:30 am) held consistency at 75 for the four regular nights after it, because it spoils two pairs out of six for a week. The owner's view: a night out shouldn't count against normal sleep. Two changes: 14 nights, so the same night is two pairs in thirteen, and bed and wake times within 30 minutes of the night before count as the same (everyday noise, not irregularity). Over Sep-Nov 2026 (81 nights) consistency went from median 86 (p10 79, low 75) to 93 (p10 89, low 86) and moves about 0.7 points a day instead of 1.6; the sleep score's median went from 95 to 98. The late night now costs about 6 points, for two weeks. Tried and not taken: weighting newer pairs more (recovered faster but hit harder the morning after, and the owner preferred the longer window); 21 nights (barely moves, so it says little); dropping the grace (median stays 86). The 4-night version tried first moved about 8 points a day.
- **70 / 30:** duration is the bigger lever night to night; 30% lets an irregular week cost something.
- **Calibration (Sep-Oct 2026, 58 nights, on the 7-night index):** need is 8 h 09 m typically, 8 h 36 m at the 90th percentile; duration is 100% on most nights (the owner sleeps about 8 h 38 m); consistency 80-90 (median 87); the score 90-97 (median 96). Most nights score high, so the score mostly moves with consistency and the occasional short night.
- Sources: [Whoop: how much sleep do I need](https://www.whoop.com/us/en/thelocker/how-much-sleep-do-i-need), [Phillips et al. 2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5468315), [Windred et al. 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10782489/), [exercise and sleep need, 2013](https://pubmed.ncbi.nlm.nih.gov/23075031/), [Fischer, Klerman & Phillips 2021](https://academic.oup.com/sleep/article/8273793).

## Recovery

For the latest day that has both HRV and resting heart rate:

```
baseline   = the 30 days before: median, and spread = 1.4826 × median absolute deviation
z_hrv = (ln today's HRV - median ln HRV) / spread of ln HRV        (spread at least 0.05)
z_rhr = (median RHR - today's RHR) / spread of RHR                 (lower RHR is good; spread at least 1 bpm)
         when z_hrv < 0, z_rhr can't be above 0
physiology = clamp(60 + 25 × (0.8 × z_hrv + 0.2 × z_rhr), 1, 99)
recovery = 0.8 × physiology + 0.2 × sleep score                     (physiology alone if no sleep)
band = green ≥ 67, yellow ≥ 34, else red
```

- **Baseline:** the 30 days before the scored day; it needs at least 7 days with data (`MIN_BASELINE_DAYS`), otherwise the dial says "Needs a week of data".
- **Robust baseline, HRV on a log scale, HRV 80%, no offset (November 28, 2026):** the morning after 7 beers (HRV 28 against a usual 63) scored 54, yellow. The owner's HRV swings widely (13 to 113 ms in a month), so mean and SD made a halving look like a modest dip (−1.6 SD), and resting HR, below its average every day for two weeks, added about 15 points that cancelled it. Median and median absolute deviation ignore the wild nights; log HRV is how HRV is usually analysed (it's skewed); a good resting HR no longer makes up for a bad HRV. That day is now 19, red. Over mid-Aug to Nov 2026: typical day 57 → 58, red days 10% → 16% (mostly heavy-drinking mornings), the best days unchanged (98 → 97). Tried and not taken: only reweighting HRV (0.8 / 0.2) and only removing the offset; neither got that morning out of yellow (45).
- **Before November 28, 2026:** mean and SD of raw HRV and RHR, weighted 0.65 / 0.35, with resting HR able to offset HRV.
- **Center at 60:** started at 50, but then an ordinary day landed mid-yellow. At 60, a typical day with full sleep scores about 68, right at the green line, and it takes a clearly worse-than-usual morning to drop into yellow.
- **25 points per unit:** a day one spread better than usual on both inputs moves physiology up 25 points.
- **Sleep at 20%:** keeps a short night visible without letting sleep swamp the physiological signal. Since October 31, 2026 it's the sleep score rather than asleep / 8 h.

Example (synthetic): baseline HRV median 80 ms (spread 0.12 in ln), RHR median 62 ± 2 bpm. Today HRV 90 ms (z +0.98), RHR 61 bpm (z +0.5), sleep score 94.
physiology = 60 + 25 × (0.8 × 0.98 + 0.2 × 0.5) = 82.1 → recovery = 0.8 × 82.1 + 0.2 × 94 = **84%, green**.

Not used yet: respiratory rate and SpO2 (both synced), which Whoop also considers.

## Strain (the Activity dial)

```
heart load   = light zone min × 0.5 + moderate × 1 + vigorous × 2 + peak × 3
effort load  = 0.2 × RPE × active minutes          (session RPE; only for workouts logged with an RPE)
workout load = 0.5 × heart load + 0.5 × effort load (heart load alone without an RPE)
day load     = sum of the day's workout loads
             + (fat-burn min - workouts' moderate min) × 1      (each difference floored at 0)
             + (cardio min - workouts' vigorous min) × 2
             + (peak min - workouts' peak min) × 3
             + (steps - workouts' steps) / 1000 × 2.5
strain       = 21 × (1 - e^(-load / 80))          (one decimal)
band         = all out ≥ 18, strenuous ≥ 14, moderate ≥ 10, else light
```

- **Heart rate plus perceived effort:** heart load alone runs about 1.2 × minutes for the owner's lifting, pilates and yoga whatever the RPE, so a hard session and an easy one of the same length scored the same. Session RPE (Foster's RPE × minutes, a standard training-load measure) adds the effort. The 0.2 scale makes an RPE 6 ("solid") session match its heart load on the owner's data (24 logged sessions, Sep–Oct 2026); harder sessions score above it, easier ones below. Watch workouts with nothing logged, or logged without an RPE, use heart load only. Muscle volume (light / medium / hard per muscle) is tracked on the Training tab, not in strain.
- **Day = sum of its parts:** the day's load is every watch workout's load plus what the rest of the day added, so a day never scores below a workout in it. Fitbit's daily zone totals have no light zone, so before October 17, 2026 the day was scored from those totals alone and long light-zone workouts (a 2-hour golf round: workout 11.3, day 7.9) mostly vanished from it.
- **Zone points, not minutes (fixed November 28, 2026):** Google Health's daily `sumInCardioHeartZone` and `sumInPeakHeartZone` are Fitbit Active Zone Minutes, which credit 2 per minute in those zones (fat burn credits 1). Every value was even and each was exactly twice the workouts' vigorous and peak minutes, so day strain counted cardio outside workouts that never happened (November 25: 17.1 with 12.9 from the workout; 13.8 once fixed). `health_daily` halves them, so the columns are minutes; the raw records keep what Google sent. Over July-November 2026 day strain fell 0.75 on average (at most 4.5), and strenuous days went from 61 to 47.
- **Day inputs:** the day's watch workouts (`health_workouts`, duplicates already merged), plus Fitbit's daily active-zone-minute totals (`zone_minutes_fat_burn`, `_cardio`, `_peak` in `health_daily`) and steps for the time outside them. Fat burn, cardio and peak are treated as the workouts' moderate, vigorous and peak zones.
- **Workouts without the watch (December 30, 2026):** a workout logged as not on the watch counts with its estimated zone minutes ([training-plan.md](training-plan.md#zone-minutes-for-untracked-workouts)), its RPE and its length, through the same formula. Before, a lift with the watch at home left the day near 0. Today marks it as estimated. A strain the owner set for it is used as is: its load is the curve read backwards, so the day still adds up. It counts even on a day with no watch data at all, and it raises the next night's sleep need like any workout.
- **Workout inputs:** that session's time in Fitbit's light / moderate / vigorous / peak heart-rate zones (`hr_*_minutes` in `health_workouts`). Each workout row on Today shows its own strain.
- **Curve:** `1 - e^(-load/80)` rises quickly at first, then flattens toward 21, mimicking Whoop's diminishing returns. 21 is effectively unreachable.

Calibration history:

| Change | Why |
| --- | --- |
| Curve constant 100 → **80** | A ~50-minute weights session averaging ~130 bpm scored 9 ("light"); it should read moderate. |
| Steps 1 → **2.5** per 1,000 | An 11,000-step day with no heart-zone minutes scored about 2. |
| Light-zone workout minutes added at **0.5×** | Walks rarely leave Fitbit's light zone and scored 0. |
| Day load built from its workouts plus the rest of the day | A golf day scored 7.9 with an 11.3 golf round in it. |
| Workout load blends heart load 50/50 with 0.2 × RPE × minutes | Heart load ignored effort: RPE 6 and RPE 8 sessions of equal length scored the same. RPE 8 weights sessions rose 1-2 points; a low-heart-rate RPE 6 session went 5.6 → 7.9. |

With these values, on the calibration data: weights sessions scored 7-11, walks 1-7, days with a weights session 12-15, easy walking days 3-6. After the sum-of-parts change (checked on late September to mid October 2026): days with a weights session moved by under 1.5 points, days with long walks or golf rose by 3-7 (a 2-hour golf round with 10k steps: 13.8).

Example (synthetic): a day with 30 fat-burn minutes, 20 cardio minutes, 0 peak, 6,000 steps.
load = 30 + 40 + 0 + 15 = 85 → strain = 21 × (1 - e^(-1.06)) = **13.7, moderate**.

## Known limitations

- **Zones are Fitbit's.** Heart-rate zone boundaries come from Fitbit's own ranges for you (the `daily-heart-rate-zones` thresholds). Lifting that doesn't raise heart rate much scores lower than it feels.
- **Day strain ignores light-zone time outside workouts**: the daily totals don't include a light zone, so steps stand in for it. Light-zone time inside a recorded workout does count.
- **Daily zone totals vs workout zones:** Fitbit reports them with different zone names (fat burn / cardio / peak for the day, light / moderate / vigorous / peak per workout); the weights map them roughly onto each other.
- **Steps are Fitbit-only**, so they're lower than the Google Health app's merged (Fitbit + iPhone) count.
- **Fixed sleep need** of 8 hours.
- **Calibrated on one person over about two weeks.** Revisit the constants after a few months of data.

## Tuning

All constants live at the top of the relevant function in `lib/health/scores.ts`:

| Constant | Effect |
| --- | --- |
| `SLEEP_NEED_MINUTES` | Sleep target |
| `MIN_BASELINE_DAYS` | Days of history before recovery is scored |
| Recovery center `60`, slope `25`, `HRV_WEIGHT` (0.8), `MIN_HRV_SPREAD` / `MIN_RHR_SPREAD`, sleep blend `0.8 / 0.2` | How generous recovery is, and what drives it |
| `STRAIN_SCALE` (80) | Lower = strain rises faster |
| `LOAD_PER_1000_STEPS` (2.5) | How much walking counts |
| Zone weights (0.5 / 1 / 2 / 3) | How much intensity is rewarded |
| `RPE_LOAD_SCALE` (0.2) | The RPE at which effort matches heart rate (0.2 ≈ RPE 6) |
| `RPE_WEIGHT` (0.5) | How much of a logged workout's load comes from RPE |

To check a change against real data before shipping it, compute scores for recent days with a short script (read-only) and compare against how those days felt.

## Building on this

- **Rolling stress signal** (see [mvp-plan.md](mvp-plan.md#ideas-for-later)): accumulate day strain over several days (for example a 7-day weighted sum against a 28-day baseline, the acute:chronic workload idea), combine with journal sentiment and recovery below baseline, and remind to ease off when all point the same way.
- **Personalized sleep need**: raise the 8-hour need after high-strain days or accumulated sleep debt.
- **Respiratory rate and SpO2** as recovery inputs: flag nights well outside the personal range.
- **Score history**: store daily scores (or compute them in a view) so trends and the stress signal don't recompute everything on each page load.
