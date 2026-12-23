import type { Decision } from "./model.js";

const MAX_STEPS = 20;
const NO_ACTION = "(you chose no action: act now, or say done or stuck)";

export interface Action {
  cmd: string;
  ref: string;
  text: string;
}

export interface Screen {
  /** Where it is: a web address or a window title. */
  at: string;
  /** What the model reads. */
  text: string;
}

export interface Outcome {
  ok: boolean;
  text: string;
  note?: string;
}

/** What the loop needs from the browser or from a Mac app. */
export interface Hands<Seen extends Screen = Screen> {
  instructions: string;
  commands: readonly string[];
  look(): Promise<Seen>;
  perform(action: Action, screen: Seen): Promise<Outcome>;
  settle(): Promise<unknown>;
  describe(action: Action, screen: Seen): string;
  /** True when the person must say yes first. `flagged` is the model's own opinion. */
  sensitive(action: Action, screen: Seen, flagged: boolean): boolean;
}

export type Decide = (
  hands: Pick<Hands, "instructions" | "commands">,
  input: { goal: string; done: string[]; screen: string; signal?: AbortSignal },
) => Promise<Decision>;

export interface TaskResult {
  status: "done" | "stuck" | "stopped" | "needs_confirmation";
  answer: string;
}

export class Task<Seen extends Screen = Screen> {
  readonly done: string[] = [];
  steps = 0;
  at = "";
  private pending: { screen: Seen; actions: Action[] } | null = null;

  constructor(
    private readonly hands: Hands<Seen>,
    private readonly goal: string,
    private readonly decide: Decide,
  ) {}

  /** Runs until it is finished, stuck, or needs a yes. Calling it again after that is the yes. */
  async advance(signal?: AbortSignal): Promise<TaskResult> {
    if (this.pending) {
      const { screen, actions } = this.pending;
      this.pending = null;
      await this.performAll(screen, actions, { approved: true, flagged: false });
    }
    while (this.steps < MAX_STEPS) {
      if (signal?.aborted) return { status: "stopped", answer: "Stopped." };
      const screen = await this.hands.look();
      this.at = screen.at;
      const next = await this.decide(this.hands, {
        goal: this.goal,
        done: this.done,
        screen: screen.text,
        signal,
      });
      this.steps++;
      if (next.status !== "working") return { status: next.status, answer: next.answer };
      if (next.actions.length === 0) {
        if (this.done.at(-1) === NO_ACTION) {
          return { status: "stuck", answer: next.answer || "It could not find a next step." };
        }
        this.done.push(NO_ACTION);
        continue;
      }
      const held = await this.performAll(screen, next.actions, {
        approved: false,
        flagged: next.sensitive,
      });
      if (held) return { status: "needs_confirmation", answer: held };
    }
    return { status: "stuck", answer: `Not finished after ${MAX_STEPS} steps.` };
  }

  private async performAll(
    screen: Seen,
    actions: Action[],
    { approved, flagged }: { approved: boolean; flagged: boolean },
  ): Promise<string | null> {
    for (const [index, action] of actions.entries()) {
      if (!approved && this.hands.sensitive(action, screen, flagged)) {
        const rest = actions.slice(index);
        this.pending = { screen, actions: rest };
        return rest.map((entry) => this.hands.describe(entry, screen)).join(", then ");
      }
      const result = await this.hands.perform(action, screen);
      this.done.push(this.hands.describe(action, screen) + remark(result));
      if (!result.ok) break;
    }
    await this.hands.settle();
    return null;
  }
}

function remark(result: Outcome): string {
  if (!result.ok) return ` (FAILED: ${result.text.slice(0, 120)})`;
  return result.note ? ` (${result.note})` : "";
}
