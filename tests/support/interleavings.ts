/**
 * Runs `scenario` once for every possible order of its parallel steps, and returns the number of orders.
 *
 * The scenario must await `step()` immediately before each atomic operation on shared state.
 * It must be deterministic apart from that order. An assertion error stops the search.
 */
export async function forEachInterleaving(
  scenario: (step: () => Promise<void>) => Promise<void>
): Promise<number> {
  let path: number[] = [];
  let orders = 0;

  for (;;) {
    const choices = await runOnce(scenario, path);
    orders += 1;

    // Depth-first search: advance the last choice that still has an untried alternative.
    let last = choices.length - 1;
    while (last >= 0 && isLastOption(choices[last])) {
      last -= 1;
    }

    const next = choices[last];
    if (next === undefined) {
      return orders;
    }

    path = [...choices.slice(0, last).map((choice) => choice.picked), next.picked + 1];
  }
}

interface Choice {
  options: number;
  picked: number;
}

function isLastOption(choice: Choice | undefined): boolean {
  return choice === undefined || choice.picked + 1 >= choice.options;
}

async function runOnce(
  scenario: (step: () => Promise<void>) => Promise<void>,
  path: readonly number[]
): Promise<Choice[]> {
  const waiting: Array<() => void> = [];
  const choices: Choice[] = [];
  const finished = scenario(() => new Promise((resolve) => waiting.push(resolve)));
  // The loop below can still be running when the scenario fails. `await finished` reports the error.
  finished.catch(() => undefined);

  await settle();
  while (waiting.length > 0) {
    const picked = path[choices.length] ?? 0;
    choices.push({ options: waiting.length, picked });
    const [resume] = waiting.splice(picked, 1);
    resume?.();
    await settle();
  }

  await finished;
  return choices;
}

/** Lets all callers run until each one waits for a step or is finished. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
