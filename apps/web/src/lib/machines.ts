import type { AiProvider, Snapshot } from "@agentic-ops/shared";

/** What bots use on one of the owner's computers: models, and the projects and agents with a folder there. */
export function machineUse(snap: Snapshot, id: string): { models: string[]; folders: string[] } {
  const agents = new Set(snap.agentFolders.filter(({ machine }) => machine.id === id).map(({ agentId }) => agentId));
  return {
    models: snap.aiProviders.filter(({ machine }) => machine?.id === id).flatMap(({ models }) => models),
    folders: [...snap.projects.filter(({ localMachine }) => localMachine?.id === id), ...snap.bots.filter((bot) => agents.has(bot.id))].map(({ name }) => name),
  };
}

/** Where a provider's models run, such as "llama.cpp on Workstation". */
export const placeOf = ({ label, machine }: AiProvider) => (machine ? `${label} on ${machine.name}${machine.away ? " (offline)" : ""}` : label);
