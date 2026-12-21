import type { Cards } from "./cards";
import type { Ops } from "./ops";
import type { Runtime } from "./types";

const DAY = 24 * 3_600_000;

/** Jobs that run by the clock and need no model: expired cards, quiet projects and routines that are due. */
export function startKeeper(ops: Ops, cards: Cards, runtime: Runtime, jobs: ((now: Date) => void)[] = []): () => void {
  function parkQuietProjects(now: Date) {
    const { projects, bots, workspace } = ops.snap();
    for (const project of projects) {
      if (project.status !== "active" || project.pinned || project.paused) continue;
      if (now.getTime() - new Date(project.lastActivityAt).getTime() < workspace.parkAfterIdleDays * DAY) continue;
      if (bots.some((b) => b.projectId === project.id && !b.archivedAt && b.state !== "idle" && b.state !== "done")) continue;
      if (ops.snap().cards.some((c) => c.projectId === project.id && c.status === "pending")) continue;
      ops.emit({ type: "project_upsert", project: { ...project, status: "parked" } });
      ops.record("project", ops.directorName(), project.id, null, `Parked ${project.name} after ${workspace.parkAfterIdleDays} quiet days`);
    }
  }

  function runDueRoutines(now: Date) {
    for (const routine of ops.snap().routines) {
      if (routine.paused || !routine.nextRunAt || new Date(routine.nextRunAt) > now) continue;
      const agent = ops.botById(routine.agentId);
      const project = ops.projectById(routine.projectId);
      // While something is paused its routines are skipped, not saved up.
      const held = agent ? ops.holdReason(agent) : !project || project.paused || project.localOffline || project.status !== "active" || ops.snap().workspace.stopped;
      let nextRunAt: string | null = null;
      try {
        nextRunAt = ops.nextRunOf(routine.schedule);
      } catch {
        // Saved before schedules were checked. It stays in the list and does not run.
      }
      ops.emit({ type: "routine_upsert", routine: { ...routine, nextRunAt, lastRunAt: held ? routine.lastRunAt : now.toISOString() } });
      if (held) continue;
      const task = `Your routine is due: ${routine.name} (${routine.schedule}). Do it now and report briefly. If there is nothing worth telling the owner, say so in one line.`;
      if (agent) {
        ops.eventMessage(agent.id, `Routine: ${routine.name}`);
        runtime.deliver(agent.id, task);
      } else if (project) {
        const chat = ops.makeChat({ projectId: project.id, firstMessage: routine.name }, `Routine ${routine.name}`);
        ops.eventMessage(chat.id, `Started by the routine "${routine.name}", ${routine.schedule}`);
        runtime.deliver(chat.id, task);
      }
    }
  }

  const tick = () => {
    const now = new Date();
    for (const job of [cards.expire, parkQuietProjects, runDueRoutines, ...jobs]) {
      try {
        job(now);
      } catch (error) {
        console.error("A timed job failed:", error);
      }
    }
  };
  const timer = setInterval(tick, 20_000);
  tick();
  return () => clearInterval(timer);
}
