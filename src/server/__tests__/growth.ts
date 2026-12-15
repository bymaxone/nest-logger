/**
 * A check that the cost of some work grows linearly with its input, for specs.
 *
 * Layer: server, tests.
 */
/** The input grows by this factor between the two sizes a growth check compares. */
const SIZE_FACTOR = 40

/**
 * The most the time may grow when the input grows by {@link SIZE_FACTOR}. Linear work grows by that
 * factor and quadratic work by its square (1600); the limit is the geometric middle of the two, so a
 * linear function can be several times slower than ideal and a quadratic one cannot pass.
 */
export const GROWTH_LIMIT = 253

/**
 * The least time the runs of the smaller size take together: a run much faster than this is mostly
 * the clock's resolution and the machine's noise, and a ratio taken against it says nothing. The
 * smaller size is run again and again, by {@link REPEAT_STEP} more each time, until they take this
 * long. The input stays as large as the caller chose, as the work may not stand an input larger
 * than the one it is given in use.
 */
const MIN_MEASURABLE_MS = 1

/** How many times more the smaller size is run while its runs are too short to measure. */
const REPEAT_STEP = 4

/** The most the smaller size is run in one measurement. */
const MAX_REPEATS = 4096

/** Timed runs of a batch the search tries. */
const SEARCH_RUNS = 3

/** Runs discarded at each size so the code has been compiled before it is timed. */
const WARM_UP_RUNS = 2

/** Timed runs at the two sizes; the least of them is the run the machine disturbed least. */
const GROWTH_RUNS = 7

/**
 * A quadratic function would take 1600 times as long at the large size, which hangs the test instead
 * of failing it, so a probe at this factor ends the check first.
 */
const PROBE_FACTOR = 4

/** Timed runs of the probe. */
const PROBE_RUNS = 9

/** The most the probe may grow: linear work grows by the probe factor (4) and quadratic work by 16. */
const PROBE_LIMIT = 12

/**
 * The least CPU time of `runs` timed runs of `work`, in milliseconds, after the warm-up runs. It is
 * the user plus system time this process spent, so time the scheduler gave to other processes while
 * the run waited is not counted, as it is in a wall-clock reading.
 */
function leastCpuMs(work: () => void, runs: number): number {
  for (let run = 0; run < WARM_UP_RUNS; run += 1) work()
  let least = Number.POSITIVE_INFINITY
  for (let run = 0; run < runs; run += 1) {
    const started = process.cpuUsage()
    work()
    const spent = process.cpuUsage(started)
    least = Math.min(least, (spent.user + spent.system) / 1000)
  }
  return least
}

/**
 * How many times more CPU time `work` takes on an input `SIZE_FACTOR` times larger, by the least of
 * several runs at each size. A ratio does not depend on how fast the machine is, which an absolute
 * time bound does, and CPU time, unlike a wall-clock reading, does not count the time other
 * processes took while the run waited. A run of the smaller size too short to measure is repeated
 * and its time divided by the repeats, so the ratio is never taken against noise.
 *
 * @param work - Does the work for an input of the given size.
 * @param size - The smaller size.
 * @returns The time at the larger size over the time at the smaller one.
 * @throws When the probe at `PROBE_FACTOR` times the smaller size already grows like quadratic work.
 */
export function growth(work: (size: number) => void, size: number): number {
  const batch = (repeats: number) => (): void => {
    for (let repeat = 0; repeat < repeats; repeat += 1) work(size)
  }
  let repeats = 1
  while (repeats < MAX_REPEATS && leastCpuMs(batch(repeats), SEARCH_RUNS) < MIN_MEASURABLE_MS) {
    repeats *= REPEAT_STEP
  }
  const small = Math.max(leastCpuMs(batch(repeats), GROWTH_RUNS), MIN_MEASURABLE_MS) / repeats
  const probe = leastCpuMs(() => work(size * PROBE_FACTOR), PROBE_RUNS) / small
  if (probe > PROBE_LIMIT) {
    throw new Error(`The work grew ${probe.toFixed(1)} times for ${PROBE_FACTOR} times the input`)
  }
  return leastCpuMs(() => work(size * SIZE_FACTOR), GROWTH_RUNS) / small
}
